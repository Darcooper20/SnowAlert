import type { AlertRecord, Forecast, GunHours, Storm } from "./types";

const HOUR = 3600;
const GAP = 12 * HOUR;
const HORIZON = 5 * 24 * HOUR;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** `snow[i]` is the inches that fall in the hour ending at `times[i]`. */
export function findStorms(times: number[], snow: (number | null)[], now: number): Storm[] {
  const storms: Storm[] = [];
  let cur: Storm | null = null;
  for (let i = 0; i < times.length; i++) {
    const inches = snow[i] ?? 0;
    if (inches <= 0) continue;
    const end = times[i]!;
    const start = end - HOUR;
    if (!cur || start - cur.end >= GAP) storms.push((cur = { start, end, total: 0, remaining: 0 }));
    cur.end = end;
    cur.total += inches;
    if (end > now) cur.remaining += inches;
  }
  return storms
    .map((s) => ({ ...s, total: round1(s.total), remaining: round1(s.remaining) }))
    .filter((s) => s.end > now);
}

export function dailyTotals(times: number[], snow: (number | null)[], utcOffset: number, now: number): Forecast["days"] {
  const day = (t: number) => new Date((t + utcOffset) * 1000).toISOString().slice(0, 10);
  const today = day(now);
  const sums = new Map<string, number>();
  times.forEach((t, i) => {
    const d = day(t - HOUR); // the hour ending at midnight belongs to the day before
    if (d >= today) sums.set(d, (sums.get(d) ?? 0) + (snow[i] ?? 0));
  });
  return [...sums].slice(0, 7).map(([date, inches]) => ({ date, inches: round1(inches) }));
}

/**
 * Hours of snowmaking weather, from wet-bulb temperature in Celsius (air temperature and humidity combined).
 * The ranges are from https://opensnow.com/news/post/snowmaking-explained: 8 to 25 F good, 2 to 28 F marginal.
 */
export function snowmaking(times: number[], wetBulb: (number | null)[] | undefined, now: number): Forecast["making"] {
  const past: GunHours = { good: 0, marginal: 0 };
  const next: GunHours = { good: 0, marginal: 0 };
  let hours = 0;
  times.forEach((t, i) => {
    const c = wetBulb?.[i];
    if (t <= now - 48 * HOUR || t > now + 72 * HOUR || typeof c !== "number") return;
    hours++;
    const f = c * 1.8 + 32;
    const span = t <= now ? past : next;
    if (f >= 8 && f <= 25) span.good++;
    else if (f >= 2 && f <= 28) span.marginal++;
  });
  return hours === 120 ? { past, next } : undefined; // a gap would look like warm weather
}

/** The storm to put on the list: the next one worth driving for, else the next with any snow. */
export function headlineStorm(storms: Storm[]): Storm | null {
  return storms.find((s) => s.total >= 1) ?? storms[0] ?? null;
}

export interface AlertEvent {
  kind: "new" | "update" | "cancel";
  mountainId: string;
  storm: Storm | null;
  previousTotal: number | null;
}

/** Decides what to say, given what has already been said. Pure, so reruns are safe. */
export function evaluateAlerts(
  previous: AlertRecord[],
  forecasts: { mountainId: string; storms: Storm[]; until?: number }[],
  opts: { threshold: number; now: number },
): { events: AlertEvent[]; records: AlertRecord[] } {
  const { threshold, now } = opts;
  const events: AlertEvent[] = [];
  const checked = new Set(forecasts.map((f) => f.mountainId));
  const live = previous.filter((r) => r.end + 24 * HOUR > now);
  const records = live.filter((r) => !checked.has(r.mountainId));

  for (const { mountainId, storms, until } of forecasts) {
    const backup = until !== undefined;
    const used = new Set<Storm>();
    for (const old of live.filter((r) => r.mountainId === mountainId)) {
      const rec = { ...old };
      const matches = storms
        .filter((s) => !used.has(s) && s.start < rec.end + GAP && s.end > rec.start - GAP)
        .sort((a, b) => b.total - a.total);
      matches.forEach((s) => used.add(s));
      const m = matches[0] ?? null;
      const started = rec.start <= now;
      const say = (kind: AlertEvent["kind"]) => {
        events.push({ kind, mountainId, storm: m, previousTotal: old.saidTotal });
        if (m) Object.assign(rec, { saidStart: m.start, saidTotal: m.total });
        rec.backup = backup;
      };
      // Two sources rarely agree exactly. The backup may only change what it said itself, and only for days it covers.
      if (backup && rec.state === "active" && (!rec.backup || rec.end >= until)) {
        records.push(rec);
        continue;
      }

      if (rec.state === "cancelled") {
        if (m && m.start > now && m.total >= threshold + 1) {
          say("new");
          rec.state = "active";
        }
      } else if (started) {
        // Once it is snowing, a shrinking total is just the storm passing.
        if (m && round1(m.total - rec.saidTotal) >= 3) say("update");
      } else if (!m || m.total < threshold) {
        say("cancel");
        rec.state = "cancelled";
      } else if (Math.abs(round1(m.total - rec.saidTotal)) >= 3 || Math.abs(m.start - rec.saidStart) >= GAP) {
        say("update");
      }
      if (m) Object.assign(rec, { start: m.start, end: m.end });
      records.push(rec);
    }

    for (const s of storms) {
      if (used.has(s) || s.end <= now || s.start >= now + HORIZON || s.remaining < threshold) continue;
      events.push({ kind: "new", mountainId, storm: s, previousTotal: null });
      records.push({ mountainId, start: s.start, end: s.end, saidStart: s.start, saidTotal: s.total, state: "active", backup });
    }
  }
  return { events, records };
}
