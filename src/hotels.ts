import { CARDS, PROGRAMS, TRANSFERS } from "../data/hotels";
import { milesBetween } from "./geo";
import type { Balance, Hotel } from "./types";

export interface ProgramMatch {
  program: string;
  rank: number;
  reasons: string[];
}

/** Why each hotel program is worth showing. Higher rank first; programs with no reason are left out. */
export function programMatches(wallet: Balance[], cardIds: string[], today: string): Map<string, ProgramMatch> {
  const out = new Map<string, ProgramMatch>();
  const held = new Map(wallet.map((b) => [b.program, b]));
  const cards = CARDS.filter((c) => cardIds.includes(c.id));

  for (const [id, p] of Object.entries(PROGRAMS)) {
    if (p.kind !== "hotel") continue;
    const b = held.get(id);
    const status = b?.status && !p.baseTiers?.includes(b.status.toLowerCase()) ? b.status : null;
    const points = b?.points ?? 0;
    const transfers = TRANSFERS.filter(
      (t) => t.to === id && (held.get(t.from)?.points ?? 0) > 0 && (!t.since || today >= t.since) && (!t.until || today <= t.until),
    );
    const perks = cards.flatMap((c) => c.benefits.filter((x) => x.program === id).map((x) => `${c.name}: ${x.text}`));

    const reasons = [
      ...(status ? [`${status} status`] : []),
      ...(points > 0 ? [`${points.toLocaleString("en-US")} points`] : []),
      ...transfers.map((t) => `Can transfer from ${PROGRAMS[t.from]!.name} (${t.ratio})`),
      ...perks,
    ];
    if (!reasons.length) continue;
    const rank = status && points > 0 ? 5 : status ? 4 : points > 0 ? 3 : transfers.length ? 2 : 1;
    out.set(id, { program: id, rank, reasons });
  }
  return out;
}

export function hotelsNear(at: { lat: number; lon: number }, miles: number, hotels: Hotel[], matches: Map<string, ProgramMatch>) {
  if (!matches.size) return [];
  // Hotels are stored south to north, so only the band around the mountain is looked at.
  const dLat = miles / 68.5;
  const dLon = dLat / Math.cos((at.lat * Math.PI) / 180) * 1.02;
  const firstFrom = (lat: number) => {
    let lo = 0, hi = hotels.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (hotels[mid]!.lat < lat) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return hotels
    .slice(firstFrom(at.lat - dLat), firstFrom(at.lat + dLat))
    .filter((h) => Math.abs(h.lon - at.lon) <= dLon && matches.has(h.program))
    .map((h) => ({ ...h, miles: Math.round(milesBetween(at, h) * 10) / 10, rank: matches.get(h.program)!.rank }))
    .filter((h) => h.miles <= miles)
    .sort((a, b) => b.rank - a.rank || a.miles - b.miles);
}
