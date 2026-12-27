// Compares freshly built data with the saved copy. Fails rather than let a bad download replace good data.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { PASSES } from "../data/passes.ts";

const load = (name) => {
  const file = `data/${name}.json`;
  return { now: JSON.parse(readFileSync(file, "utf8")), before: JSON.parse(execFileSync("git", ["show", `HEAD:${file}`], { maxBuffer: 1e8, encoding: "utf8" })) };
};
const problems = [];
const compare = (what, now, before, low = 0.9, high = 1.25) => {
  console.log(`${what}: ${before} before, ${now} now`);
  if (now < before * low || now > before * high) problems.push(`${what} went from ${before} to ${now}`);
};
const placed = (rows) => rows.every((r) => r.name && r.lat > 18 && r.lat < 75 && r.lon > -180 && r.lon < -50);

const mountains = load("mountains");
compare("Mountains", mountains.now.length, mountains.before.length);
const ids = new Set(mountains.now.map((m) => m.id));
compare("Mountains keeping their ID", mountains.before.filter((m) => ids.has(m.id)).length, mountains.before.length);
for (const r of PASSES.flatMap((p) => p.rules?.resorts ?? [])) {
  if (!mountains.now.some((m) => m.resort === r.key)) problems.push(`Pass resort missing: ${r.name}`);
}

const hotels = load("hotels");
compare("Hotels", hotels.now.length, hotels.before.length);
for (const program of new Set(hotels.before.map((h) => h.program))) {
  const count = (rows) => rows.filter((h) => h.program === program).length;
  compare(`Hotels, ${program}`, count(hotels.now), count(hotels.before), 0.8, 1.4);
}
if (hotels.now.some((h, i) => i && h.lat < hotels.now[i - 1].lat)) problems.push("Hotels are not sorted south to north");
if (!placed(mountains.now) || !placed(hotels.now)) problems.push("Some rows have no name or are outside North America");

if (problems.length) {
  console.error(`\nNot saving:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("\nLooks right.");
