// Builds data/mountains.json: operating downhill areas in the US and Canada, from OpenSkiData (ODbL).
import { PASSES } from "../data/passes.ts";
import { milesBetween } from "../src/geo.ts";
import { cached, saveRows } from "./lib.mjs";

const { features } = await cached("ski_areas.geojson", () => fetch("https://tiles.openskimap.org/geojson/ski_areas.geojson"));
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\bmt\b\.?/g, "mount").replace(/[^a-z0-9]+/g, " ").trim();

function center(g) {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c) => {
    if (typeof c[0] !== "number") return c.forEach(walk);
    w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]);
  };
  g.type === "GeometryCollection" ? g.geometries.forEach((x) => walk(x.coordinates)) : walk(g.coordinates);
  return { lat: +((s + n) / 2).toFixed(4), lon: +((w + e) / 2).toFixed(4) };
}

const resorts = PASSES.find((p) => p.id === "ikon-base").rules.resorts;
const all = features.flatMap(({ geometry, properties: p }) => {
  const place = p.places?.find((x) => ["US", "CA"].includes(x.iso3166_1Alpha2));
  if (!place || !p.name || p.status !== "operating" || !p.activities.includes("downhill")) return [];
  if (!Object.keys(p.statistics?.lifts?.byType ?? {}).length) return []; // backcountry zones
  const source = [...p.sources].sort((a, b) => (b.type === "openstreetmap") - (a.type === "openstreetmap") || a.id.localeCompare(b.id))[0];
  const region = place.iso3166_2 ?? place.iso3166_1Alpha2;
  const resort = resorts.find((r) => r.region === region && r.match.some((m) => norm(m) === norm(p.name)));
  const m = {
    id: `${source.type === "openstreetmap" ? "osm" : source.type}-${source.id.replace(/\W+/g, "-")}`,
    name: p.name, region, ...center(geometry),
    base: p.statistics?.minElevation ? Math.round(p.statistics.minElevation) : null,
    summit: p.statistics?.maxElevation ? Math.round(p.statistics.maxElevation) : null,
    url: p.websites?.find((u) => /^https?:\/\//.test(u)) ?? null,
    ...(resort && { resort: resort.key }),
  };
  return [m];
}).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

// The map sometimes draws one resort twice. Keep the copy with elevations.
const twin = (a, b) => a !== b && a.name === b.name && a.region === b.region && milesBetween(a, b) < 2;
const better = (a, b) => (b.base !== null) - (a.base !== null) || a.id.localeCompare(b.id);
const mountains = all.filter((m) => !all.some((o) => twin(m, o) && better(m, o) > 0));

if (new Set(mountains.map((m) => m.id)).size !== mountains.length) throw new Error("Duplicate mountain ids");
saveRows("data/mountains.json", mountains);

console.log(`${mountains.length} mountains, ${mountains.filter((m) => m.resort).length} matched to Ikon Base`);
const missing = resorts.filter((r) => !mountains.some((m) => m.resort === r.key));
if (missing.length) console.log("Ikon Base resorts with no mountain:", missing.map((r) => `${r.name} (${r.region})`).join(", "));
