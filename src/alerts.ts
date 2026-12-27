import { getSettings, kvGet, kvSet } from "./db";
import { FRESH, readForecasts, refreshForecasts } from "./forecast";
import { coverage, coverageOver, datesBetween, watchForAlerts } from "./pass";
import { sendPush } from "./push";
import { findNearby, type Nearby } from "./routing";
import { evaluateAlerts, type AlertEvent } from "./storms";
import { drive, inches, stormSpan } from "./text";
import type { AlertRecord, Env, Mountain, Settings } from "./types";

export interface CheckStatus {
  failures: number; // in a row
  lastOk: number | null;
}

export function alertMessage(events: (AlertEvent & { near: Nearby; tz: string })[], s: Settings) {
  const order = { new: 0, update: 1, cancel: 2 };
  const sorted = [...events].sort((a, b) => order[a.kind] - order[b.kind] || (b.storm?.total ?? 0) - (a.storm?.total ?? 0));
  const lines = sorted.map(({ kind, storm, previousTotal, near, tz }) => {
    const { mountain, driveSec, miles } = near;
    if (kind === "cancel") {
      return `${mountain.name}: storm no longer expected${storm ? `. Now ${inches(storm.total)}, was ${inches(previousTotal!)}` : ""}`;
    }
    const c = coverageOver(mountain, datesBetween(storm!.start, storm!.end, tz), s);
    const amount = kind === "update" ? `now ${inches(storm!.total)}, was ${inches(previousTotal!)}` : inches(storm!.total);
    const far = driveSec !== null ? `${drive(driveSec)} drive` : `${Math.round(miles)} mi in a straight line`;
    return `${mountain.name}: ${amount}, ${stormSpan(storm!, tz)}. ${far}. ${c.label}`;
  });
  const first = sorted[0]!;
  const word = { new: "Snow", update: "Snow update", cancel: "Storm off" }[first.kind];
  const title =
    sorted.length > 1 ? `${word}: ${sorted.length} mountains`
    : first.kind === "cancel" ? `${word}: ${first.near.mountain.name}`
    : `${word}: ${inches(first.storm!.total)} at ${first.near.mountain.name}`;
  const more = lines.length > 8 ? [`and ${lines.length - 8} more`] : [];
  return { title, body: [...lines.slice(0, 8), ...more].join("\n"), url: sorted.length > 1 ? "/" : `/#m/${encodeURIComponent(first.mountainId)}` };
}

/** Runs hourly. Each forecast is refreshed about every 6 hours, a batch at a time. */
export async function checkSnow(env: Env, all: Mountain[], now: number): Promise<void> {
  const s = await getSettings(env);
  if (!s.alertsOn || !s.alertPlace) return;
  const { inRange } = await findNearby(env, s.alertPlace, s.maxHours, all, now);
  const today = new Date(now * 1000).toISOString().slice(0, 10);
  const watched = inRange.filter((n) => watchForAlerts(coverage(n.mountain, today, s)));
  const ids = watched.map((n) => n.mountain.id);

  let stored = await readForecasts(env, ids, now);
  const due = watched.map((n) => n.mountain).filter((m) => (stored.get(m.id)?.at ?? 0) < now - FRESH)
    .sort((a, b) => (stored.get(a.id)?.at ?? 0) - (stored.get(b.id)?.at ?? 0));
  if (due.length) {
    const status = (await kvGet<CheckStatus>(env, "forecastStatus")) ?? { failures: 0, lastOk: null };
    try {
      const left = await refreshForecasts(env, due, now);
      // US mountains left over get their turn next hour. Others have no backup, so that is a failure.
      const failed = left.some((m) => !m.region.startsWith("US-"));
      await kvSet(env, "forecastStatus", failed ? { ...status, failures: status.failures + 1 } : { failures: 0, lastOk: now });
      stored = await readForecasts(env, ids, now);
    } catch (e) {
      console.error("forecast", (e as Error).message);
      await kvSet(env, "forecastStatus", { ...status, failures: status.failures + 1 });
    }
  }

  const near = new Map(watched.map((n) => [n.mountain.id, n]));
  // Only fresh forecasts can start, change or cancel an alert.
  const forecasts = [...stored].filter(([, f]) => f.at >= now - FRESH).map(([mountainId, f]) => ({ mountainId, storms: f.forecast.storms, until: f.forecast.until }));
  const previous = (await kvGet<AlertRecord[]>(env, "alerts")) ?? [];
  const { events, records } = evaluateAlerts(previous, forecasts, { threshold: s.thresholdIn, now });
  if (events.length) {
    const detail = events.map((e) => ({ ...e, near: near.get(e.mountainId)!, tz: stored.get(e.mountainId)!.forecast.tz }));
    // Unsent means unsaid: leave the records alone so the next run tries again.
    if ((await sendPush(env, alertMessage(detail, s))) === 0) return;
  }
  if (JSON.stringify(records) !== JSON.stringify(previous)) await kvSet(env, "alerts", records);
}
