import { kvGet, kvSet } from "./db";
import { dailyTotals, findStorms, snowmaking } from "./storms";
import { formatter } from "./text";
import type { Env, Forecast, Mountain } from "./types";

export const FRESH = 5.5 * 3600;
export const USABLE = 24 * 3600; // older than this is not shown as a forecast
export const BATCH = 25; // keeps each request inside the free plan's CPU limit
const BACKUP_BATCH = 10; // two calls each, and each reply is about 230 KB
const GRID_AGE = 30 * 86400;

export interface StoredForecast {
  at: number;
  forecast: Forecast;
}

interface MeteoResult {
  timezone: string;
  utc_offset_seconds: number;
  hourly: { time: number[]; snowfall: (number | null)[]; wet_bulb_temperature_2m?: (number | null)[] };
}

export async function readForecasts(env: Env, ids: string[], now: number): Promise<Map<string, StoredForecast>> {
  const { results } = await env.DB.prepare(
    "SELECT id, at, data FROM forecasts WHERE at > ?2 AND id IN (SELECT value FROM json_each(?1))",
  ).bind(JSON.stringify(ids), now - USABLE).all<{ id: string; at: number; data: string }>();
  return new Map(results.map((r) => [r.id, { at: r.at, forecast: JSON.parse(r.data) }]));
}

async function saveForecasts(env: Env, rows: { id: string; forecast: Forecast }[], now: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO forecasts SELECT value ->> 'id', ?2, value ->> 'data' FROM json_each(?1) WHERE true
     ON CONFLICT (id) DO UPDATE SET at = excluded.at, data = excluded.data`,
  ).bind(JSON.stringify(rows.map((r) => ({ id: r.id, data: JSON.stringify(r.forecast) }))), now).run();
}

/** Both the phone and the server call this address. */
export function meteoUrl(env: Env, list: Mountain[]): string {
  const mid = (m: Mountain) => (m.base !== null && m.summit !== null ? String(Math.round((m.base + m.summit) / 2)) : "nan");
  const q = new URLSearchParams({
    latitude: list.map((m) => m.lat.toFixed(4)).join(),
    longitude: list.map((m) => m.lon.toFixed(4)).join(),
    elevation: list.map(mid).join(), // "nan" lets Open-Meteo use its own terrain height
    hourly: "snowfall,wet_bulb_temperature_2m",
    precipitation_unit: "inch",
    past_days: "2",
    forecast_days: "8",
    timeformat: "unixtime",
    timezone: "auto",
  });
  return `${env.METEO_BASE ?? "https://api.open-meteo.com"}/v1/forecast?${q}`;
}

export async function saveMeteo(env: Env, list: Mountain[], body: unknown, now: number): Promise<void> {
  const results = (Array.isArray(body) ? body : [body]) as MeteoResult[];
  if (results.length !== list.length) throw new Error("Forecast service returned the wrong number of places");
  const numbers = (a: unknown): a is number[] => Array.isArray(a) && a.length > 0 && a.length <= 400 && a.every((n) => n === null || Number.isFinite(n));
  const rows = results.map((r, i) => {
    const wetBulb = r?.hourly?.wet_bulb_temperature_2m;
    if (!numbers(r?.hourly?.time) || !numbers(r.hourly.snowfall) || !Number.isFinite(r.utc_offset_seconds)) throw new Error("Forecast service returned an unexpected reply");
    formatter("en-US", { timeZone: r.timezone }); // throws on an unknown time zone
    const forecast: Forecast = {
      tz: r.timezone,
      days: dailyTotals(r.hourly.time, r.hourly.snowfall, r.utc_offset_seconds, now),
      storms: findStorms(r.hourly.time, r.hourly.snowfall, now),
      making: numbers(wetBulb) ? snowmaking(r.hourly.time, wetBulb, now) : undefined,
    };
    return { id: list[i]!.id, forecast };
  });
  await saveForecasts(env, rows, now);
}

function utcOffset(tz: string, at: number): number {
  const name = formatter("en-US", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(at * 1000).find((p) => p.type === "timeZoneName")!.value;
  const [, sign, h, m] = /GMT([+-])(\d\d):(\d\d)/.exec(name) ?? [];
  return h ? (sign === "-" ? -1 : 1) * (Number(h) * 3600 + Number(m) * 60) : 0;
}

/** Reads only the snowfall part of a National Weather Service grid reply; parsing all of it is slow. */
export function readGrid(text: string, tz: string, now: number): Forecast {
  const from = text.indexOf("[", text.indexOf('"values"', text.indexOf('"snowfallAmount"')));
  const part = text.slice(text.indexOf('"snowfallAmount"'), from);
  if (!part.includes("wmoUnit:mm")) throw new Error("No snowfall in the National Weather Service reply");
  const values = JSON.parse(text.slice(from, text.indexOf("]", from) + 1)) as { validTime: string; value: number | null }[];
  const times: number[] = [];
  const snow: number[] = [];
  for (const { validTime, value } of values) {
    const [start, span] = validTime.split("/") as [string, string];
    const [, d, h] = /^P(?:(\d+)D)?(?:T(\d+)H)?$/.exec(span) ?? [];
    const hours = Number(d ?? 0) * 24 + Number(h ?? 0);
    for (let i = 1; i <= hours; i++) {
      times.push(Date.parse(start) / 1000 + i * 3600);
      snow.push((value ?? 0) / 25.4 / hours);
    }
  }
  const until = times.at(-1) ?? 0;
  if (until <= now) throw new Error("The National Weather Service reply is out of date");
  const offset = utcOffset(tz, now);
  const days = dailyTotals(times, snow, offset, now).filter((d) => Date.parse(d.date) / 1000 + 86400 - offset <= until); // whole days only
  return { tz, days, storms: findStorms(times, snow, now), until };
}

/** United States only. Snow amounts reach about 3 days ahead, not 7. */
async function backup(env: Env, list: Mountain[], now: number): Promise<void> {
  const grids = (await kvGet<Record<string, { url: string; tz: string; at: number }>>(env, "grids")) ?? {};
  let looked = false;
  const get = async (url: string) => {
    const res = await fetch(url, { headers: { "User-Agent": "personal-ski-forecast-app/1.0", Accept: "application/geo+json" } });
    if (!res.ok) throw new Error(`National Weather Service returned ${res.status}`);
    return res;
  };
  const done = await Promise.allSettled(list.map(async (m) => {
    let g = grids[m.id];
    if (!g || g.at < now - GRID_AGE) {
      const { properties: p } = (await (await get(`https://api.weather.gov/points/${m.lat},${m.lon}`)).json()) as { properties: { gridId: string; gridX: number; gridY: number; timeZone: string } };
      g = grids[m.id] = { url: `https://api.weather.gov/gridpoints/${p.gridId}/${p.gridX},${p.gridY}`, tz: p.timeZone, at: now };
      looked = true;
    }
    return { id: m.id, forecast: readGrid(await (await get(g.url)).text(), g.tz, now) };
  }));
  if (looked) await kvSet(env, "grids", grids);
  const rows = done.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
  for (const d of done) if (d.status === "rejected") console.error("backup forecast", (d.reason as Error).message);
  if (!rows.length) throw new Error("Both forecast services failed");
  await saveForecasts(env, rows, now);
}

/**
 * Open-Meteo counts its free limit by IP address, and Cloudflare apps share addresses, so it can refuse
 * the server through no fault of ours. The National Weather Service then covers mountains in the US.
 * Returns the mountains that were asked for but not covered.
 */
export async function refreshForecasts(env: Env, mountains: Mountain[], now: number): Promise<Mountain[]> {
  const list = mountains.slice(0, BATCH);
  if (!list.length) return [];
  try {
    const res = await fetch(meteoUrl(env, list));
    if (!res.ok) throw new Error(`Open-Meteo returned ${res.status}`);
    await saveMeteo(env, list, await res.json(), now);
    return [];
  } catch (e) {
    console.error("forecast", (e as Error).message);
  }
  const us = mountains.filter((m) => m.region.startsWith("US-"));
  if (!us.length) throw new Error("No backup forecast outside the US");
  const tried = us.slice(0, BACKUP_BATCH);
  await backup(env, tried, now);
  return mountains.filter((m) => !tried.includes(m));
}
