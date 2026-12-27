import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

/** Downloads once, then reuses the copy in .cache, to be polite to free services. Delete .cache to refresh. */
export async function cached(name, fetcher) {
  const file = `.cache/${name}`;
  if (!existsSync(file)) {
    mkdirSync(".cache", { recursive: true });
    const res = await fetcher();
    if (!res.ok) throw new Error(`${name}: server returned ${res.status}`);
    writeFileSync(file, await res.text());
  }
  return JSON.parse(readFileSync(file, "utf8"));
}
export const saveRows = (file, rows) => writeFileSync(file, `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
