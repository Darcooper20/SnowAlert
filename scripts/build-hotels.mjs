// Builds data/hotels.json: branded hotels within 50 miles of a mountain, from OpenStreetMap (ODbL).
import { readFileSync } from "node:fs";
import { PROGRAMS } from "../data/hotels.ts";
import { milesBetween } from "../src/geo.ts";
import { cached, saveRows } from "./lib.mjs";

const mountains = JSON.parse(readFileSync("data/mountains.json", "utf8"));
const CELL = 5;
const cells = new Set(mountains.flatMap(({ lat, lon }) => [-0.75, 0.75].flatMap((a) => [-1, 1].map((b) => `${Math.floor((lat + a) / CELL) * CELL},${Math.floor((lon + b) / CELL) * CELL}`))));

const brands = Object.entries(PROGRAMS).flatMap(([program, p]) => (p.brands ?? []).map((brand) => ({ program, brand })))
  .sort((a, b) => b.brand.length - a.brand.length)
  .map((b) => ({ ...b, test: new RegExp(`\\b${b.brand.replace(/[^\w\sé]/g, ".").replace(/\s+/g, "\\s+")}\\b`, "i") }));

const found = new Map();
for (const cell of cells) {
  const [s, w] = cell.split(",").map(Number);
  const query = `[out:json][timeout:120];nwr["tourism"~"^(hotel|motel)$"]["brand"](${s},${w},${s + CELL},${w + CELL});out tags center;`;
  const data = await cached(`hotels_${s}_${w}.json`, async () => {
    for (let wait = 15; ; wait *= 2) {
      const res = await fetch("https://overpass-api.de/api/interpreter", { method: "POST", headers: { "User-Agent": "ski-hotel-data-builder/1.0" }, body: new URLSearchParams({ data: query }) });
      if (res.ok || wait > 60 || ![429, 504].includes(res.status)) return res;
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  });
  if (data.remark?.includes("error")) throw new Error(`${cell}: ${data.remark}`);
  for (const e of data.elements) {
    const { name, brand } = e.tags;
    const match = name && brands.find((b) => b.test.test(brand));
    if (match) found.set(`${e.type}${e.id}`, { name, brand: match.brand, program: match.program, lat: +(e.lat ?? e.center.lat).toFixed(4), lon: +(e.lon ?? e.center.lon).toFixed(4) });
  }
}
const hotels = [...found.values()]
  .filter((h) => mountains.some((m) => Math.abs(m.lat - h.lat) < 0.75 && milesBetween(m, h) <= 50))
  .sort((a, b) => a.lat - b.lat || a.lon - b.lon) // src/hotels.ts needs south-to-north order
  .filter((h, i, all) => !all.slice(Math.max(0, i - 5), i).some((o) => o.name === h.name && milesBetween(o, h) < 0.2));
saveRows("data/hotels.json", hotels);

const count = {};
for (const h of hotels) count[h.program] = (count[h.program] ?? 0) + 1;
const none = mountains.filter((m) => !hotels.some((h) => Math.abs(h.lat - m.lat) < 0.45 && milesBetween(m, h) <= 30));
console.log(`${hotels.length} hotels`, count, `${none.length} of ${mountains.length} mountains have none within 30 miles`);
