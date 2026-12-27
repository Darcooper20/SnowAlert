// Builds data/hotels.json from .cache/lodging.json (run scripts/fetch-hotels.py first).
import { existsSync, readFileSync } from "node:fs";
import { PROGRAMS } from "../data/hotels.ts";
import { milesBetween } from "../src/geo.ts";
import { saveRows } from "./lib.mjs";

if (!existsSync(".cache/lodging.json")) throw new Error("Run python3 scripts/fetch-hotels.py first");
const mountains = JSON.parse(readFileSync("data/mountains.json", "utf8"));
const lodging = JSON.parse(readFileSync(".cache/lodging.json", "utf8"));

const brands = Object.entries(PROGRAMS).flatMap(([program, p]) => (p.brands ?? []).map((brand) => ({ program, brand })))
  .sort((a, b) => b.brand.length - a.brand.length)
  .map((b) => ({ ...b, test: new RegExp(`\\b${b.brand.replace(/[^\w\sé]/g, ".").replace(/\s+/g, "\\s+")}(?!\\w)`, "i") }));
// Everyday words: trust these only in the brand field, never in a bare hotel name.
const VAGUE = new Set(["Alila", "Atwell Suites", "Cambria", "Canopy", "Clarion", "Conrad", "Dolce", "Dream Hotels", "Element", "Garner", "Motto", "Regent", "Renaissance", "The Standard", "avid", "voco", "Ascend", "Marriott", "Hilton", "Hyatt", "Wyndham", "Hampton", "Signia"]);
const TIMESHARE = /worldmark|club wyndham|vacation(s| club)|timeshare|residence club/i; // not booked with hotel points

const plain = (name) => name.toLowerCase().replace(/\bby (hilton|marriott|ihg|wyndham|hyatt|radisson|choice)\b|\b(the|hotel|hotels|inn|and|suites|resort|spa)\b/g, "").replace(/[^a-z0-9]+/g, "");
const hotels = [];
for (const h of lodging.sort((a, b) => b.confidence - a.confidence)) {
  if (!/^(hotel|lodging|resort|inn) (hotel|motel|lodging|lodge|resort|inn|service_apartment)$/.test(h.kind) || h.confidence < 0.6) continue;
  if (h.status?.endsWith("closed") || TIMESHARE.test(`${h.name} ${h.brand}`)) continue;
  const match = h.brand
    ? brands.find((b) => b.test.test(h.brand)) ?? (/^choice hotels/i.test(h.brand) ? { program: "choice", brand: "Choice Hotels" } : null)
    : brands.find((b) => !VAGUE.has(b.brand) && h.name.search(b.test) === 0);
  if (!match) continue;
  // The same hotel is often listed twice: at one address, or under nearly the same name a little way off.
  const key = plain(h.name);
  if (hotels.some((o) => {
    if (o.program !== match.program || Math.abs(o.lat - h.lat) > 0.03) return false;
    const miles = milesBetween(o, h);
    return miles < 0.12 || (miles < 2 && (o.key.startsWith(key) || key.startsWith(o.key)));
  })) continue;
  if (!mountains.some((m) => Math.abs(m.lat - h.lat) < 0.75 && milesBetween(m, h) <= 50)) continue;
  hotels.push({ key, name: h.name, program: match.program, lat: h.lat, lon: h.lon });
}
hotels.sort((a, b) => a.lat - b.lat || a.lon - b.lon); // src/hotels.ts needs south-to-north order
saveRows("data/hotels.json", hotels.map(({ key, ...h }) => h));

const count = {};
for (const h of hotels) count[h.program] = (count[h.program] ?? 0) + 1;
const none = mountains.filter((m) => !hotels.some((h) => Math.abs(h.lat - m.lat) < 0.45 && milesBetween(m, h) <= 30));
console.log(`${hotels.length} hotels`, count, `${none.length} of ${mountains.length} mountains have none within 30 miles`);
