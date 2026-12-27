import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { Env, Hotel, Mountain } from "../src/types";

const H = 3600;
// Invented data: "Near" is on Ikon Base, "Off" is not, "Far" is out of range.
vi.mock("../data/mountains.json", () => ({
  default: [
    { id: "near", name: "Near Peak", region: "US-VT", lat: 43.1, lon: -72.9, base: 600, summit: 1200, url: null, resort: "stratton" },
    { id: "off", name: "Off Peak", region: "US-VT", lat: 43.2, lon: -72.8, base: null, summit: null, url: null },
    { id: "far", name: "Far Peak", region: "US-CO", lat: 39.5, lon: -106, base: 2800, summit: 3800, url: null, resort: "copper" },
  ] satisfies Mountain[],
}));
vi.mock("../data/hotels.json", () => ({
  default: [{ name: "Example Hyatt Place", program: "hyatt", lat: 43.0, lon: -72.9 }] satisfies Hotel[],
}));
const { default: worker } = await import("../src/index");

const platform = await getPlatformProxy<{ DB: D1Database }>({ persist: false });
let env: Env;
let cookie = "";
let snow: Record<string, number>; // latitude -> total inches, 24 to 34 hours out
let weatherService: Record<string, number>; // inches by latitude, from the backup source
let pushes: { url: string }[];
let down: Set<string>;
let mail: { id: string; from: string; at: number; text: string }[];
let gmailCalls: string[];
let clock = Date.UTC(2027, 0, 5, 12);

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const openMeteo = async (url: URL) => {
  const time = Array.from({ length: 156 }, (_, i) => Math.floor(clock / 1000) + (i - 59) * H); // from 59 hours ago
  const out = url.searchParams.get("latitude")!.split(",").map((lat) => ({
    timezone: "America/New_York", utc_offset_seconds: -5 * H,
    hourly: { time, snowfall: time.map((_, i) => (i >= 84 && i < 94 ? (snow[Number(lat)] ?? 0) / 10 : 0)), wet_bulb_temperature_2m: time.map((_, i) => (i < 60 ? -8 : -3)) },
  }));
  return Response.json(out.length === 1 ? out[0] : out);
};
const outside = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(String(input));
  if (down.has(url.host)) return new Response("down", { status: 503 });
  const now = Math.floor(clock / 1000);
  switch (url.host) {
    case "api.open-meteo.com": return openMeteo(url);
    case "api.weather.gov": {
      if (url.pathname.startsWith("/points/")) return Response.json({ properties: { gridId: "BTV", gridX: 1, gridY: url.pathname.includes("43.1") ? 1 : 2, timeZone: "America/New_York" } });
      const start = new Date((now + 24 * H) * 1000).toISOString().slice(0, 19) + "+00:00";
      const end = new Date((now + 36 * H) * 1000).toISOString().slice(0, 19) + "+00:00";
      return Response.json({ properties: { snowfallAmount: { uom: "wmoUnit:mm", values: [{ validTime: `${start}/PT6H`, value: (weatherService[url.pathname.endsWith("1,1") ? "43.1" : "43.2"] ?? 0) * 25.4 }, { validTime: `${end}/P1DT12H`, value: 0 }] }, windSpeed: { values: [] } } });
    }
    case "api.heigit.org": {
      const body = JSON.parse(String(init!.body));
      if (url.pathname.includes("/snap/")) return Response.json({ locations: body.locations.map((location: number[]) => ({ location })) });
      return Response.json({ durations: [body.destinations.map((_: string, i: number) => 6000 + i * 600)] });
    }
    case "fcm.googleapis.com": pushes.push({ url: url.href }); return new Response(null, { status: url.pathname.endsWith("gone") ? 410 : 201 });
    case "oauth2.googleapis.com":
      return Response.json(url.pathname === "/revoke" ? {} : { access_token: "a", refresh_token: "r", scope: "https://www.googleapis.com/auth/gmail.readonly" });
    case "gmail.googleapis.com": {
      gmailCalls.push(url.pathname);
      const id = url.pathname.split("/messages/")[1];
      if (!id) return Response.json({ messages: mail.filter((m) => m.from.includes(/from:(\S+)/.exec(url.searchParams.get("q")!)![1]!)).map(({ id }) => ({ id })) });
      const m = mail.find((x) => x.id === id)!;
      return Response.json({ id, internalDate: String(m.at * 1000), payload: { mimeType: "text/plain", headers: [{ name: "From", value: m.from }], body: { data: b64(m.text) } } });
    }
  }
  throw new Error(`Unexpected call to ${url.host}`);
};

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await worker.fetch(
    new Request(`https://snow.test/api${path}`, { method, headers: { Origin: "https://snow.test", Cookie: cookie, ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }) }) as never,
    env,
  );
  return { status: res.status, headers: res.headers, body: res.headers.get("Content-Type")?.includes("json") ? ((await res.json()) as any) : await res.text() };
}
const tick = (cron = "7 * * * *") => worker.scheduled({ cron } as never, env);
const later = (hours: number) => { clock += hours * H * 1000; vi.setSystemTime(clock); };
const HOME = "/near?lat=42.5&lon=-73&source=phone";

beforeAll(async () => {
  const { webcrypto } = await import("node:crypto");
  const key = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await webcrypto.subtle.exportKey("jwk", key.privateKey);
  const raw = Buffer.from(await webcrypto.subtle.exportKey("raw", key.publicKey)).toString("base64url");
  const hash = Buffer.from(await webcrypto.subtle.digest("SHA-256", Buffer.from("open sesame"))).toString("base64url");
  env = {
    DB: platform.env.DB, VERSION: { id: "v1", tag: "", timestamp: "2027-01-01T00:00:00Z" },
    PASSPHRASE_HASH: hash, SESSION_SECRET: "test", TOKEN_KEY: "A".repeat(43), ORS_KEY: "k", GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s",
    VAPID_PUBLIC_KEY: raw, VAPID_PRIVATE_KEY: jwk.d!, VAPID_SUBJECT: "https://snow.test",
  };
  for (const sql of readFileSync("migrations/0001_init.sql", "utf8").split(";").map((s) => s.trim()).filter(Boolean)) await env.DB.prepare(sql).run();
});
afterAll(() => platform.dispose());

beforeEach(async () => {
  await env.DB.batch(["kv", "wallet", "forecasts", "routes", "access_points", "subscriptions", "login_failures"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  snow = {}; weatherService = {}; pushes = []; down = new Set(); mail = []; gmailCalls = [];
  clock = Date.UTC(2027, 0, 5, 12);
  vi.useFakeTimers({ toFake: ["Date"], now: clock });
  vi.stubGlobal("fetch", outside);
  vi.spyOn(console, "error").mockImplementation(() => {});
  cookie = "";
  cookie = (await call("POST", "/login", { passphrase: "open sesame" })).headers.get("Set-Cookie")!.split(";")[0]!;
});

async function phone(path = "ok") {
  const { webcrypto } = await import("node:crypto");
  const k = await webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const p256dh = Buffer.from(await webcrypto.subtle.exportKey("raw", k.publicKey)).toString("base64url");
  return call("POST", "/push", { subscription: { endpoint: `https://fcm.googleapis.com/${path}`, keys: { p256dh, auth: b64("0123456789abcdef") } } });
}

describe("access", () => {
  it("gives no data without a valid session", async () => {
    for (const bad of ["", "__Host-session=9999999999.forged"]) {
      cookie = bad;
      for (const [m, p] of [["GET", "/state"], ["GET", "/version"], ["GET", HOME], ["GET", "/mountain/near"], ["GET", "/search?q=near"], ["POST", "/wallet"], ["POST", "/push/test"], ["POST", "/gmail/start"]] as const) {
        expect((await call(m, p, m === "POST" ? {} : undefined)).status, `${m} ${p}`).toBe(401);
      }
    }
  });
  it("blocks other sites and repeated guesses", async () => {
    expect((await call("POST", "/wallet", {}, { Origin: "https://evil.test" })).status).toBe(403);
    for (let i = 0; i < 10; i++) expect((await call("POST", "/login", { passphrase: "no" })).status).toBe(401);
    expect((await call("POST", "/login", { passphrase: "open sesame" })).status).toBe(429);
    later(0.3);
    expect((await call("POST", "/login", { passphrase: "open sesame" })).status).toBe(200);
  });
  it("only stores real push service addresses", async () => {
    expect((await call("POST", "/push", { subscription: { endpoint: "https://internal.test/x", keys: { p256dh: "a", auth: "b" } } })).status).toBe(400);
  });
});

describe("mountain list", () => {
  it("uses the drive limit, defaulting to 3 hours", async () => {
    const first = await call("GET", HOME);
    expect(first.body.mountains.map((m: any) => [m.id, m.drive])).toEqual([["near", "1 h 40 m"], ["off", "1 h 50 m"]]);
    await call("POST", "/settings", { maxHours: 1.7 });
    expect((await call("GET", HOME)).body.mountains.map((m: any) => m.id)).toEqual(["near"]);
    await call("POST", "/settings", { maxHours: 1 });
    expect((await call("GET", HOME)).body).toMatchObject({ mountains: [], next: { name: "Near Peak", drive: "1 h 40 m" } });
  });
  it("shows forecast, pass and hotel details once loaded", async () => {
    snow[43.1] = 9;
    await call("POST", "/settings", { passId: "ikon-base" });
    await call("POST", "/wallet", { program: "hyatt", points: 5000 });
    const { stale } = (await call("GET", HOME)).body;
    expect(stale.map((s: any) => s.ids)).toEqual([["near", "off"]]);
    down.add("api.open-meteo.com"); // the server is refused, but the phone is not
    const results = await (await openMeteo(new URL(stale[0].url))).json();
    expect((await call("POST", "/forecasts", { ids: stale[0].ids, results })).status).toBe(200);
    const after = (await call("GET", HOME)).body;
    expect(after.stale).toEqual([]);
    expect(after.mountains).toMatchObject([
      { id: "near", snow: 9, span: "Wed 7 AM to Wed 5 PM", hotels: 1, cover: { state: "covered" }, making: { past: { good: 48, marginal: 0 }, next: { good: 0, marginal: 72 } } },
      { id: "off", snow: 0, span: null, cover: { state: "off-pass" } },
    ]);
    const page = (await call("GET", "/mountain/near?lat=42.5&lon=-73")).body;
    expect(page).toMatchObject({ drive: "1 h 40 m", hotels: [{ name: "Example Hyatt Place" }], programs: [{ id: "hyatt", reasons: ["5,000 points"] }] });
    expect(page.days.map((d: any) => d.inches)).toContain(9);
  });
  it("shows miles, never an invented drive time, when routing is down", async () => {
    down.add("api.heigit.org");
    const { body } = await call("GET", HOME);
    expect(body.routing).toBe("failed");
    expect(body.mountains[0]).toMatchObject({ id: "near", drive: null, miles: 42 });
  });
  it("does not lose a pass picked while the list is loading", async () => {
    await Promise.all([call("GET", HOME), call("POST", "/settings", { passId: "ikon-base" }), call("GET", HOME)]);
    expect((await call("GET", "/state")).body.settings).toMatchObject({ passId: "ikon-base", alertPlace: { source: "phone" } });
  });
  it("rejects a bad location", async () => {
    for (const q of ["", "?lat=99&lon=0", "?lat=x&lon=0"]) expect((await call("GET", `/near${q}`)).status).toBe(400);
  });
});

describe("alerts", () => {
  const alertText = async () => ((await env.DB.prepare("SELECT value FROM kv WHERE key='alerts'").first<string>("value")) ?? "[]");
  beforeEach(async () => {
    await call("POST", "/settings", { passId: "ikon-base" });
    await call("GET", HOME);
  });

  it("sends one alert, none on a rerun, one update at 3 inches, one cancellation", async () => {
    await phone();
    snow[43.1] = 6; snow[43.2] = 20; // the bigger storm is off the pass
    await tick(); expect(pushes).toHaveLength(1);
    await tick(); expect(pushes).toHaveLength(1);
    later(6); snow[43.1] = 9; await tick(); expect(pushes).toHaveLength(2);
    later(6); await tick(); expect(pushes).toHaveLength(2);
    later(6); snow[43.1] = 2; await tick(); expect(pushes).toHaveLength(3);
    later(6); await tick(); expect(pushes).toHaveLength(3);
  });
  it("sends at any hour", async () => {
    await phone();
    snow[43.1] = 8;
    later(20); // 3 AM Eastern
    await tick();
    expect(pushes).toHaveLength(1);
  });
  it("tries again when no device got the message", async () => {
    snow[43.1] = 8;
    await tick();
    expect(await alertText()).toBe("[]");
    await phone(); down.add("fcm.googleapis.com");
    await tick(); expect(await alertText()).toBe("[]");
    down.clear();
    await tick(); expect(pushes).toHaveLength(1);
  });
  it("does not cancel anything because both forecast services are down, and warns after two failures", async () => {
    await phone();
    snow[43.1] = 8; await tick();
    down.add("api.open-meteo.com").add("api.weather.gov");
    later(6); await tick();
    expect((await call("GET", "/state")).body.forecastWarning).toBeNull();
    later(1); await tick();
    expect((await call("GET", "/state")).body.forecastWarning).not.toBeNull();
    expect(pushes).toHaveLength(1);
  });
  it("falls back to the National Weather Service, without letting it cancel the first source's alert", async () => {
    await phone();
    down.add("api.open-meteo.com");
    weatherService[43.1] = 8;
    await tick(); expect(pushes).toHaveLength(1); // the backup can start an alert
    expect((await call("GET", "/state")).body.forecastWarning).toBeNull();
    const page = (await call("GET", "/mountain/near")).body;
    expect(page.making).toBeNull(); // the backup source does not say
    expect(page).toMatchObject({ snow: 8, through: expect.stringContaining("Jan 7") });
    later(6); down.clear(); snow[43.1] = 12;
    await tick(); expect(pushes).toHaveLength(2); // the first source may correct it
    later(6); down.add("api.open-meteo.com"); weatherService[43.1] = 0;
    await tick(); expect(pushes).toHaveLength(2); // the backup may not
  });
  it("rejects a malformed forecast from the phone", async () => {
    for (const results of [{}, [], [{ timezone: "Nowhere/Land", utc_offset_seconds: 0, hourly: { time: [1], snowfall: [1] } }], [{ timezone: "UTC", utc_offset_seconds: 0, hourly: { time: ["x"], snowfall: [1] } }]]) {
      expect((await call("POST", "/forecasts", { ids: ["near"], results })).status).toBe(502);
    }
  });
  it("stays quiet when alerts are off, and when the threshold is raised", async () => {
    await phone();
    snow[43.1] = 8; await tick();
    await call("POST", "/settings", { thresholdIn: 12 });
    await tick(); expect(pushes).toHaveLength(1);
    await call("POST", "/settings", { thresholdIn: 6, alertsOn: false });
    await tick(); expect(pushes).toHaveLength(1);
  });
  it("forgets a phone that has unsubscribed", async () => {
    await phone("gone");
    snow[43.1] = 8; await tick();
    expect((await call("GET", "/state")).body.devices).toBe(0);
  });
  it("keeps a typed alert place when the phone moves", async () => {
    await call("POST", "/settings", { alertPlace: { lat: 40, lon: -74, label: "Example City", source: "place" } });
    await call("GET", HOME);
    expect((await call("GET", "/state")).body.settings.alertPlace).toMatchObject({ lat: 40, label: "Example City" });
    await call("POST", "/settings", { alertPlace: null });
    await call("GET", HOME);
    expect((await call("GET", "/state")).body.settings.alertPlace).toMatchObject({ lat: 42.5, source: "phone" });
  });
});

describe("Gmail", () => {
  const FROM = "World of Hyatt <worldofhyatt@loyalty.hyatt.com>";
  const now = () => Math.floor(clock / 1000);
  const connect = async () => {
    const { body } = await call("POST", "/gmail/start", {});
    return new URL(body.url).searchParams.get("state")!;
  };
  const hyatt = async () => (await call("GET", "/state")).body.wallet.find((b: any) => b.program === "hyatt");

  it("accepts its sign-in link once, without needing the app's cookie", async () => {
    const state = await connect();
    const signedIn = cookie;
    cookie = "";
    expect((await call("GET", "/gmail/callback?state=wrong&code=x")).status).toBe(400);
    expect((await call("GET", `/gmail/callback?state=${state}&code=x`)).status).toBe(200);
    expect((await call("GET", `/gmail/callback?state=${state}&code=x`)).status).toBe(400);
    cookie = signedIn;
    expect((await call("GET", "/state")).body.gmail.connected).toBe(true);
    const saved = await env.DB.prepare("SELECT value FROM kv WHERE key='gmail'").first<string>("value");
    expect(JSON.parse(saved!).token).toMatch(/^[\w-]{16}\.[\w-]+$/);
    await call("POST", "/gmail/disconnect", {});
    expect((await call("GET", "/state")).body.gmail.connected).toBe(false);
  });
  it("lets a newer email replace a manual balance, but not an older one", async () => {
    await call("GET", `/gmail/callback?state=${await connect()}&code=x`);
    await call("POST", "/wallet", { program: "hyatt", points: 500 });
    mail = [{ id: "old", from: FROM, at: now() - 99, text: "Explorist | 111 Current Points" }];
    await call("POST", "/gmail/scan", { program: "hyatt" });
    expect(await hyatt()).toMatchObject({ points: 500, pointsSource: "manual", status: "Explorist" });
    mail.unshift({ id: "new", from: FROM, at: now() + 99, text: "Globalist | 2,222 Current Points" });
    await call("POST", "/gmail/scan", { program: "hyatt" });
    expect(await hyatt()).toMatchObject({ points: 2222, pointsSource: "email", status: "Globalist" });
  });
  it("ignores points earned and lookalike senders, and skips mail already read", async () => {
    await call("GET", `/gmail/callback?state=${await connect()}&code=x`);
    mail = [
      { id: "a", from: FROM, at: now(), text: "You earned 9,000 points" },
      { id: "b", from: `"worldofhyatt@loyalty.hyatt.com" <x@evil.test>`, at: now(), text: "Globalist | 1 Current Points" },
    ];
    await call("POST", "/gmail/scan", { program: "hyatt" });
    expect(await hyatt()).toBeUndefined();
    const reads = gmailCalls.length;
    await call("POST", "/gmail/scan", { program: "hyatt" });
    expect(gmailCalls.length).toBe(reads + 1); // just the list
  });
});
