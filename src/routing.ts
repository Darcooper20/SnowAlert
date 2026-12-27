import { milesBetween } from "./geo";
import type { Env, Mountain } from "./types";

const WEEK = 7 * 86400;
type Point = { lat: number; lon: number };

export interface Nearby {
  mountain: Mountain;
  miles: number; // straight line
  driveSec: number | null; // null when no route is known; never guessed
}

async function ors<T>(env: Env, path: string, body: unknown): Promise<T> {
  const res = await fetch(`${env.ORS_BASE ?? "https://api.heigit.org/openrouteservice"}${path}`, {
    method: "POST",
    headers: { Authorization: env.ORS_KEY!, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Routing service returned ${res.status}`);
  return res.json();
}

/** Map points often sit up on the slopes, so find the nearest road once and remember it. */
async function accessPoints(env: Env, mountains: Mountain[]): Promise<Map<string, Point | null>> {
  const { results } = await env.DB.prepare("SELECT * FROM access_points WHERE id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(mountains.map((m) => m.id))).all<{ id: string; lat: number | null; lon: number | null }>();
  const known = new Map<string, Point | null>(results.map((r) => [r.id, r.lat === null ? null : { lat: r.lat, lon: r.lon! }]));
  const missing = mountains.filter((m) => !known.has(m.id));
  if (missing.length) {
    const out = await ors<{ locations: ({ location: [number, number] } | null)[] }>(env, "/v2/snap/driving-car/json", {
      locations: missing.map((m) => [m.lon, m.lat]),
      radius: 5000,
    });
    const rows = missing.map((m, i) => {
      const at = out.locations[i]?.location;
      known.set(m.id, at ? { lon: at[0], lat: at[1] } : null);
      return { id: m.id, lat: at?.[1] ?? null, lon: at?.[0] ?? null };
    });
    await env.DB.prepare(
      "INSERT OR REPLACE INTO access_points SELECT value ->> 'id', value ->> 'lat', value ->> 'lon' FROM json_each(?)",
    ).bind(JSON.stringify(rows)).run();
  }
  return known;
}

export async function findNearby(
  env: Env, from: Point, maxHours: number, all: Mountain[], now: number, mayFetch = true,
): Promise<{ inRange: Nearby[]; next: Nearby | null; routing: "ok" | "failed" | "no-key" }> {
  // Nobody averages 70 mph in a straight line, so nothing reachable is cut here.
  const radius = maxHours * 70;
  const byMiles = all.map((mountain) => ({ mountain, miles: milesBetween(from, mountain) })).sort((a, b) => a.miles - b.miles);
  const near = byMiles.filter((n) => n.miles <= radius);

  const start = { lat: Math.round(from.lat * 20) / 20, lon: Math.round(from.lon * 20) / 20 };
  const key = `${start.lat.toFixed(2)},${start.lon.toFixed(2)}`;
  const cached = await env.DB.prepare("SELECT at, miles, data FROM routes WHERE start = ?").bind(key)
    .first<{ at: number; miles: number; data: string }>();
  let times: Record<string, number | null> | null = cached ? JSON.parse(cached.data) : null;
  let routing: "ok" | "failed" | "no-key" = "ok";

  if (mayFetch && (!cached || cached.at < now - WEEK || cached.miles < radius)) {
    if (!env.ORS_KEY) routing = "no-key";
    else if (near.length) {
      try {
        const access = await accessPoints(env, near.map((n) => n.mountain));
        const targets = near.flatMap(({ mountain }) => {
          const p = access.get(mountain.id);
          return p ? [{ id: mountain.id, ...p }] : [];
        });
        const fresh: Record<string, number | null> = {};
        if (targets.length) {
          const out = await ors<{ durations: (number | null)[][] }>(env, "/v2/matrix/driving-car", {
            locations: [[from.lon, from.lat], ...targets.map((t) => [t.lon, t.lat])],
            sources: ["0"],
            destinations: targets.map((_, i) => String(i + 1)),
            metrics: ["duration"],
          });
          targets.forEach((t, i) => (fresh[t.id] = out.durations[0]?.[i] ?? null));
        }
        times = fresh;
        await env.DB.prepare("INSERT OR REPLACE INTO routes VALUES (?, ?, ?, ?)").bind(key, now, radius, JSON.stringify(fresh)).run();
      } catch (e) {
        console.error("routing", (e as Error).message);
        routing = "failed"; // any older cached times are still used below
      }
    }
  }

  const list: Nearby[] = near.map((n) => ({ ...n, driveSec: times?.[n.mountain.id] ?? null }));
  const inside = (n: Nearby) => (n.driveSec !== null ? n.driveSec <= maxHours * 3600 : n.miles <= maxHours * 50);
  const beyond = list.filter((n) => !inside(n)).sort((a, b) => (a.driveSec ?? Infinity) - (b.driveSec ?? Infinity) || a.miles - b.miles)[0];
  const farther = byMiles[near.length];
  return { inRange: list.filter(inside), next: beyond ?? (farther ? { ...farther, driveSec: null } : null), routing };
}
