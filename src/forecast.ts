import { dailyTotals, findStorms } from "./storms";
import type { Env, Forecast, Mountain } from "./types";

export const FRESH = 5.5 * 3600;
export const USABLE = 24 * 3600; // older than this is not shown as a forecast
export const BATCH = 40;

export interface StoredForecast {
  at: number;
  forecast: Forecast;
}

interface MeteoResult {
  timezone: string;
  utc_offset_seconds: number;
  hourly: { time: number[]; snowfall: (number | null)[] };
}

export async function readForecasts(env: Env, ids: string[], now: number): Promise<Map<string, StoredForecast>> {
  const { results } = await env.DB.prepare(
    "SELECT id, at, data FROM forecasts WHERE at > ?2 AND id IN (SELECT value FROM json_each(?1))",
  ).bind(JSON.stringify(ids), now - USABLE).all<{ id: string; at: number; data: string }>();
  return new Map(results.map((r) => [r.id, { at: r.at, forecast: JSON.parse(r.data) }]));
}

/** Fetches at most BATCH mountains, to stay inside the free plan's CPU limit. */
export async function refreshForecasts(env: Env, mountains: Mountain[], now: number): Promise<void> {
  const list = mountains.slice(0, BATCH);
  if (!list.length) return;
  const mid = (m: Mountain) => (m.base !== null && m.summit !== null ? String(Math.round((m.base + m.summit) / 2)) : "nan");
  const q = new URLSearchParams({
    latitude: list.map((m) => m.lat.toFixed(4)).join(),
    longitude: list.map((m) => m.lon.toFixed(4)).join(),
    elevation: list.map(mid).join(), // "nan" lets Open-Meteo use its own terrain height
    hourly: "snowfall",
    precipitation_unit: "inch",
    past_days: "2",
    forecast_days: "8",
    timeformat: "unixtime",
    timezone: "auto",
  });
  const res = await fetch(`${env.METEO_BASE ?? "https://api.open-meteo.com"}/v1/forecast?${q}`);
  if (!res.ok) throw new Error(`Forecast service returned ${res.status}`);
  const body = (await res.json()) as MeteoResult | MeteoResult[];
  const results = Array.isArray(body) ? body : [body];
  if (results.length !== list.length) throw new Error("Forecast service returned the wrong number of places");

  const rows = results.map((r, i) => {
    const forecast: Forecast = {
      tz: r.timezone,
      days: dailyTotals(r.hourly.time, r.hourly.snowfall, r.utc_offset_seconds, now),
      storms: findStorms(r.hourly.time, r.hourly.snowfall, now),
    };
    return { id: list[i]!.id, data: JSON.stringify(forecast) };
  });
  await env.DB.prepare(
    `INSERT INTO forecasts SELECT value ->> 'id', ?2, value ->> 'data' FROM json_each(?1) WHERE true
     ON CONFLICT (id) DO UPDATE SET at = excluded.at, data = excluded.data`,
  ).bind(JSON.stringify(rows), now).run();
}
