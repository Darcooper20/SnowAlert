import hotelData from "../data/hotels.json";
import { CARDS, PROGRAMS } from "../data/hotels";
import mountainData from "../data/mountains.json";
import { PASSES } from "../data/passes";
import { checkSnow, type CheckStatus } from "./alerts";
import { sameText, sessionValid, sha256, signSession } from "./crypto";
import { getSettings, getWallet, kvDelete, kvGet, kvSet, nowSec, saveBalance } from "./db";
import { BATCH, FRESH, meteoUrl, readForecasts, refreshForecasts, saveMeteo } from "./forecast";
import { gmailCallback, gmailDisconnect, gmailReady, gmailStart, gmailStatus, scanNext, scanProgram } from "./gmail";
import { hotelsNear, programMatches } from "./hotels";
import { PARSERS } from "./parsers";
import { coverage, coverageOver, datesBetween, dayGroup, localDate } from "./pass";
import { parseSubscription, sendPush } from "./push";
import { findNearby, type Nearby } from "./routing";
import { cleanSettings } from "./settings";
import { headlineStorm } from "./storms";
import { drive, shortDate, stormSpan } from "./text";
import type { AlertRecord, Env, Hotel, Mountain, Place, Settings } from "./types";
import { emptyBalance, mergeBalance } from "./wallet";

const MOUNTAINS = mountainData as Mountain[];
const HOTELS = hotelData as Hotel[];
const byId = new Map(MOUNTAINS.map((m) => [m.id, m]));
const COOKIE = "__Host-session";
const YEAR = 365 * 86400;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
class Problem extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function login(req: Request, env: Env): Promise<Response> {
  const now = nowSec();
  const ip = await sha256(`${env.SESSION_SECRET}:${req.headers.get("CF-Connecting-IP") ?? "local"}`);
  const fails = await env.DB.prepare("SELECT count(*) AS n FROM login_failures WHERE ip = ? AND at > ?").bind(ip, now - 900).first<number>("n");
  if ((fails ?? 0) >= 10) throw new Problem(429, "Too many tries. Wait 15 minutes.");
  const { passphrase } = (await req.json()) as { passphrase?: unknown };
  if (typeof passphrase !== "string" || !sameText(await sha256(passphrase.trim()), env.PASSPHRASE_HASH)) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO login_failures VALUES (?, ?)").bind(ip, now),
      env.DB.prepare("DELETE FROM login_failures WHERE at < ?").bind(now - 900),
    ]);
    throw new Problem(401, "That passphrase did not match.");
  }
  const token = await signSession(env.SESSION_SECRET, now + YEAR);
  return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=${token}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Lax` });
}

function point(lat: unknown, lon: unknown): { lat: number; lon: number } {
  const p = { lat: Number(lat), lon: Number(lon) };
  if (lat === null || lon === null || !(Math.abs(p.lat) <= 90) || !(Math.abs(p.lon) <= 180)) throw new Problem(400, "That location is not valid.");
  return p;
}

/** The part of a mountain's details shared by the list and its own page. */
function summary(n: Nearby, s: Settings, stored: Awaited<ReturnType<typeof readForecasts>>, now: number) {
  const f = stored.get(n.mountain.id);
  const storm = f ? headlineStorm(f.forecast.storms.filter((x) => x.end > now)) : null;
  const tz = f?.forecast.tz ?? "America/New_York";
  const cover = coverageOver(n.mountain, storm ? datesBetween(storm.start, storm.end, tz) : [localDate(now, tz)], s);
  return {
    id: n.mountain.id, name: n.mountain.name, region: n.mountain.region,
    miles: Math.round(n.miles), driveSec: n.driveSec, drive: n.driveSec === null ? null : drive(n.driveSec),
    snow: f ? (storm?.total ?? 0) : null, span: storm && stormSpan(storm, tz),
    forecastAt: f?.at ?? null, cover, making: f?.forecast.making ?? null,
    through: f?.forecast.until ? shortDate(f.forecast.days.at(-1)?.date ?? localDate(now, tz)) : null, // set when the backup source, with its shorter reach, was used
  };
}

async function state(env: Env) {
  const [settings, wallet, gmail, check, devices] = await Promise.all([
    getSettings(env), getWallet(env), gmailStatus(env), kvGet<CheckStatus>(env, "forecastStatus"),
    env.DB.prepare("SELECT count(*) AS n FROM subscriptions").first<number>("n"),
  ]);
  const rules = PASSES.find((p) => p.id === settings.passId)?.rules;
  const limits = new Map<string, { key: string; name: string; days: number }>();
  for (const r of rules?.resorts ?? []) {
    if (r.days === null) continue;
    const old = limits.get(dayGroup(r));
    limits.set(dayGroup(r), { key: dayGroup(r), name: old ? `${old.name}, ${r.name}` : r.name, days: r.days });
  }
  return {
    settings, wallet, gmail, devices,
    version: { id: env.VERSION.id, at: env.VERSION.timestamp },
    singleMountain: settings.singleMountainId ? (byId.get(settings.singleMountainId)?.name ?? null) : null,
    forecastWarning: (check?.failures ?? 0) >= 2 ? { lastOk: check!.lastOk } : null,
    vapidPublicKey: env.VAPID_PUBLIC_KEY,
    routingReady: Boolean(env.ORS_KEY),
    passes: PASSES.map((p) => ({ id: p.id, name: p.name, checked: p.rules?.checked ?? null, season: p.rules?.season ?? null, sources: p.rules?.sources ?? [] })),
    dayLimits: [...limits.values()],
    programs: Object.entries(PROGRAMS).map(([id, p]) => ({ id, name: p.name, kind: p.kind })),
    cards: CARDS.map((c) => ({ id: c.id, name: c.name, benefits: c.benefits.map(({ text, source }) => ({ text, source })) })),
  };
}

async function near(env: Env, q: URLSearchParams) {
  const now = nowSec();
  const from = point(q.get("lat"), q.get("lon"));
  const s = await getSettings(env);
  // A place chosen for alerts stays until the owner changes it; otherwise alerts follow the phone.
  if (q.get("source") === "phone" && s.alertPlace?.source !== "place") {
    await kvSet(env, "alertPlace", { ...from, label: "Phone location", source: "phone", at: now } satisfies Place);
  }
  const { inRange, next, routing } = await findNearby(env, from, s.maxHours, MOUNTAINS, now);
  const ids = inRange.map((n) => n.mountain.id);
  const [stored, wallet] = await Promise.all([readForecasts(env, ids, now), getWallet(env)]);
  const matches = programMatches(wallet, s.cards, localDate(now, "America/New_York"));
  const due = inRange.map((n) => n.mountain).filter((m) => (stored.get(m.id)?.at ?? 0) < now - FRESH);
  const stale = Array.from({ length: Math.ceil(due.length / BATCH) }, (_, i) => due.slice(i * BATCH, (i + 1) * BATCH))
    .map((list) => ({ ids: list.map((m) => m.id), url: meteoUrl(env, list) }));
  const mountains = inRange
    .map((n) => ({ ...summary(n, s, stored, now), hotels: hotelsNear(n.mountain, s.hotelMiles, HOTELS, matches).length }))
    .sort((a, b) => (b.snow ?? -1) - (a.snow ?? -1) || (a.driveSec ?? Infinity) - (b.driveSec ?? Infinity) || a.miles - b.miles);
  return {
    mountains, routing, stale,
    next: next && { name: next.mountain.name, drive: next.driveSec === null ? null : drive(next.driveSec), driveSec: next.driveSec, miles: Math.round(next.miles) },
  };
}

async function mountainPage(env: Env, id: string, q: URLSearchParams) {
  const now = nowSec();
  const m = byId.get(id);
  if (!m) throw new Problem(404, "That mountain is not in the list.");
  const s = await getSettings(env);
  let stored = await readForecasts(env, [id], now);
  if ((stored.get(id)?.at ?? 0) < now - FRESH) {
    try {
      await refreshForecasts(env, [m], now);
      stored = await readForecasts(env, [id], now);
    } catch (e) {
      console.error("forecast", (e as Error).message);
    }
  }
  const from = q.has("lat") ? point(q.get("lat"), q.get("lon")) : s.alertPlace;
  const nearby = from && (await findNearby(env, from, 8, [m], now, false));
  const n: Nearby = [...(nearby?.inRange ?? []), nearby?.next].find((x) => x) ?? { mountain: m, miles: 0, driveSec: null };
  const f = stored.get(id)?.forecast;
  const matches = programMatches(await getWallet(env), s.cards, localDate(now, f?.tz ?? "America/New_York"));
  return {
    ...summary(n, s, stored, now),
    miles: from ? Math.round(n.miles) : null,
    base: m.base, summit: m.summit, url: m.url, lat: m.lat, lon: m.lon,
    storms: (f?.storms ?? []).filter((x) => x.end > now && x.total >= 0.5).map((x) => ({ total: x.total, span: stormSpan(x, f!.tz) })),
    days: (f?.days ?? []).map((d) => ({ ...d, label: shortDate(d.date), cover: coverage(m, d.date, s) })),
    hotelMiles: s.hotelMiles,
    hotels: hotelsNear(m, s.hotelMiles, HOTELS, matches).slice(0, 25).map(({ name, program, miles, lat, lon }) => ({ name, program, miles, lat, lon })),
    programs: [...matches.values()].sort((a, b) => b.rank - a.rank)
      .map((x) => ({ id: x.program, name: PROGRAMS[x.program]!.name, search: PROGRAMS[x.program]!.search, reasons: x.reasons })),
    portals: CARDS.filter((c) => s.cards.includes(c.id)).flatMap((c) => c.benefits.flatMap((b) => (b.portal ? [{ card: c.name, text: b.text, ...b.portal }] : []))),
  };
}

async function saveSettings(env: Env, body: unknown): Promise<void> {
  const old = await getSettings(env);
  const next = cleanSettings(old, body);
  const raw = (body as { alertPlace?: unknown }).alertPlace;
  if (raw === null) await kvDelete(env, "alertPlace");
  else if (raw && typeof raw === "object") {
    const p = raw as Partial<Place>;
    const place: Place = { ...point(p.lat, p.lon), label: String(p.label ?? "").slice(0, 80), source: p.source === "place" ? "place" : "phone", at: nowSec() };
    await kvSet(env, "alertPlace", place);
  }
  await kvSet(env, "settings", next);
  if (next.thresholdIn > old.thresholdIn) {
    // Raising the bar is not the storm fading, so do not announce it as one.
    const alerts = (await kvGet<AlertRecord[]>(env, "alerts")) ?? [];
    await kvSet(env, "alerts", alerts.filter((a) => a.saidTotal >= next.thresholdIn));
  }
}

async function saveWallet(env: Env, body: { program?: unknown; points?: unknown; status?: unknown; remove?: unknown }): Promise<void> {
  const program = String(body.program);
  if (!Object.hasOwn(PROGRAMS, program)) throw new Problem(400, "Unknown program.");
  if (body.remove === true) {
    await env.DB.prepare("DELETE FROM wallet WHERE program = ?").bind(program).run();
    return;
  }
  const { points, status } = body;
  if (points !== undefined && points !== null && !(Number.isInteger(points) && (points as number) >= 0 && (points as number) < 1e9)) {
    throw new Problem(400, "Enter points as a whole number.");
  }
  const cur = (await getWallet(env)).find((b) => b.program === program) ?? emptyBalance(program);
  await saveBalance(env, mergeBalance(cur, {
    ...(points !== undefined && { points: points as number | null }),
    ...(status !== undefined && { status: String(status ?? "").trim().slice(0, 40) || null }),
    at: nowSec(), source: "manual",
  }));
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const route = `${req.method} ${url.pathname.slice(4)}`;
  if (req.method !== "GET" && req.headers.get("Origin") !== url.origin) throw new Problem(403, "Request blocked.");
  if (route === "POST /login") return login(req, env);
  if (route === "GET /gmail/callback") {
    const { ok, message } = await gmailCallback(env, url);
    return new Response(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>SnowAlert</title><p>${message}</p><p><a href="/#settings">Open SnowAlert</a></p>`,
      { status: ok ? 200 : 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'", "Referrer-Policy": "no-referrer" } },
    );
  }
  const token = new RegExp(`(?:^|; )${COOKIE}=([^;]+)`).exec(req.headers.get("Cookie") ?? "")?.[1];
  if (!(await sessionValid(env.SESSION_SECRET, token, nowSec()))) throw new Problem(401, "Sign in first.");

  const body = req.method === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : {};
  if (route.startsWith("GET /mountain/")) return json(await mountainPage(env, decodeURIComponent(url.pathname.slice(14)), url.searchParams));
  switch (route) {
    case "GET /version": return json({ id: env.VERSION.id });
    case "GET /state": return json(await state(env));
    case "GET /near": return json(await near(env, url.searchParams));
    case "POST /forecasts": {
      const ids = Array.isArray(body.ids) ? body.ids.slice(0, BATCH) : [];
      try {
        const list = ids.flatMap((id) => byId.get(String(id)) ?? []);
        // The phone normally fetches the forecast itself and sends it here to be saved.
        if (body.results) await saveMeteo(env, list, body.results, nowSec());
        else return json({ partial: (await refreshForecasts(env, list, nowSec())).length > 0 });
      } catch (e) {
        console.error("forecast", (e as Error).message);
        throw new Problem(502, "The forecast service did not answer.");
      }
      return json({ ok: true });
    }
    case "GET /search": {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      return json(q.length < 2 ? [] : MOUNTAINS.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 12).map(({ id, name, region }) => ({ id, name, region })));
    }
    case "GET /places": {
      const name = (url.searchParams.get("q") ?? "").trim().slice(0, 80);
      if (name.length < 2) return json([]);
      const res = await fetch(`${env.GEOCODE_BASE ?? "https://geocoding-api.open-meteo.com"}/v1/search?${new URLSearchParams({ name, count: "6", language: "en", format: "json" })}`);
      if (!res.ok) throw new Problem(502, "Place search did not answer.");
      const { results = [] } = (await res.json()) as { results?: { name: string; admin1?: string; country_code?: string; latitude: number; longitude: number }[] };
      return json(results.map((r) => ({ label: [r.name, r.admin1, r.country_code].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude })));
    }
    case "POST /settings": await saveSettings(env, body); return json(await state(env));
    case "POST /wallet": await saveWallet(env, body); return json(await state(env));
    case "POST /push": {
      const sub = parseSubscription(body.subscription);
      if (!sub) throw new Problem(400, "This browser's alert address is not supported.");
      await env.DB.prepare("INSERT OR REPLACE INTO subscriptions VALUES (?, ?)").bind(sub.endpoint, JSON.stringify(sub)).run();
      return json({ ok: true });
    }
    case "POST /push/test": {
      const sent = await sendPush(env, { title: "SnowAlert test", body: "Alerts work on this phone.", url: "/" });
      if (!sent) throw new Problem(502, "No device accepted the test. Turn alerts on again on your phone.");
      return json({ sent });
    }
    case "POST /gmail/start":
      if (!gmailReady(env)) throw new Problem(400, "Gmail is not set up on the server yet. See the README.");
      return json({ url: await gmailStart(env, url.origin) });
    case "POST /gmail/scan":
      if (!Object.hasOwn(PARSERS, String(body.program))) throw new Problem(400, "Unknown program.");
      try {
        await scanProgram(env, String(body.program));
      } catch (e) {
        console.error("gmail", (e as Error).message);
        throw new Problem(502, (e as Error).message === "Gmail returned 403"
          ? "Google refused. Check that the Gmail API is turned on in Google Cloud."
          : "Gmail did not answer. Try again later.");
      }
      return json(await state(env));
    case "POST /gmail/disconnect": await gmailDisconnect(env); return json(await state(env));
    case "POST /logout": return json({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` });
  }
  throw new Problem(404, "Not found.");
}

export default {
  async fetch(req, env) {
    try {
      return await api(req, env, new URL(req.url));
    } catch (e) {
      if (e instanceof Problem) return json({ error: e.message }, e.status);
      console.error("unexpected", (e as Error).message);
      return json({ error: "Something went wrong. Try again." }, 500);
    }
  },
  async scheduled(event, env) {
    if (event.cron.startsWith("37")) await scanNext(env);
    else await checkSnow(env, MOUNTAINS, nowSec());
  },
} satisfies ExportedHandler<Env>;
