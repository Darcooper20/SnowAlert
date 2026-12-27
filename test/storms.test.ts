import { describe, expect, it } from "vitest";
import { readGrid } from "../src/forecast";
import { dailyTotals, evaluateAlerts, findStorms, headlineStorm, snowmaking } from "../src/storms";
import type { AlertRecord, Storm } from "../src/types";

const H = 3600;
const now = Date.UTC(2027, 0, 10, 12) / 1000;
const storm = (startH: number, hours: number, total: number): Storm => ({
  start: now + startH * H, end: now + (startH + hours) * H, total, remaining: total,
});
const run = (prev: AlertRecord[], storms: Storm[], at = now) =>
  evaluateAlerts(prev, [{ mountainId: "m", storms }], { threshold: 6, now: at });

describe("findStorms", () => {
  const times = Array.from({ length: 60 }, (_, i) => now + (i + 1) * H);
  const snowAt = (hours: Record<number, number>) => times.map((_, i) => hours[i] ?? 0);

  it("joins snow split by under 12 dry hours and splits at 12", () => {
    // Snow in hours 0 and 12: 11 dry hours between. Hours 0 and 13: 12 dry hours.
    expect(findStorms(times, snowAt({ 0: 2, 12: 3 }), now)).toHaveLength(1);
    expect(findStorms(times, snowAt({ 0: 2, 13: 3 }), now)).toHaveLength(2);
  });
  it("starts a storm at the beginning of its first snowy hour", () => {
    const [s] = findStorms(times, snowAt({ 5: 1.5, 6: 1.5 }), now);
    expect(s).toEqual({ start: now + 5 * H, end: now + 7 * H, total: 3, remaining: 3 });
  });
  it("counts only snow still to come as remaining, and drops finished storms", () => {
    const later = now + 2 * H;
    expect(findStorms(times, snowAt({ 0: 4, 1: 1, 2: 2 }), later)[0]).toMatchObject({ total: 7, remaining: 2 });
    expect(findStorms(times, snowAt({ 0: 4 }), later)).toEqual([]);
  });
  it("treats missing hours as no snow", () => {
    expect(findStorms([now + H, now + 2 * H], [null, 1], now)[0]?.total).toBe(1);
  });
});

describe("snowmaking", () => {
  const times = Array.from({ length: 240 }, (_, i) => now + (i - 60) * H);
  const at = (f: (hour: number) => number) => times.map((_, i) => (f(i - 60) - 32) / 1.8);

  it("counts good and marginal hours in the last 2 and next 3 days only", () => {
    expect(snowmaking(times, at(() => 20), now)).toEqual({ past: { good: 48, marginal: 0 }, next: { good: 72, marginal: 0 } });
    expect(snowmaking(times, at((h) => (h <= 0 ? 27 : h <= 10 ? 15 : 35)), now)).toEqual({ past: { good: 0, marginal: 48 }, next: { good: 10, marginal: 0 } });
  });
  it("treats very cold air as marginal, then unsuitable", () => {
    expect(snowmaking(times, at((h) => (h <= 0 ? 5 : -5)), now)).toEqual({ past: { good: 0, marginal: 48 }, next: { good: 0, marginal: 0 } });
  });
  it("gives nothing when an hour is missing, rather than counting it as warm", () => {
    const gap = at(() => 20).map((c, i) => (i === 70 ? null : c));
    expect(snowmaking(times, gap, now)).toBeUndefined();
    expect(snowmaking(times, undefined, now)).toBeUndefined();
  });
});

it("dailyTotals gives the hour ending at midnight to the day before, in local time", () => {
  const midnightLocal = Date.UTC(2027, 0, 11, 5) / 1000; // 00:00 at UTC-5
  const days = dailyTotals([midnightLocal, midnightLocal + H], [2, 3], -5 * H, now);
  expect(days).toEqual([{ date: "2027-01-10", inches: 2 }, { date: "2027-01-11", inches: 3 }]);
});

it("headlineStorm skips a dusting when a real storm follows", () => {
  expect(headlineStorm([storm(2, 2, 0.2), storm(40, 8, 9)])?.total).toBe(9);
  expect(headlineStorm([storm(2, 2, 0.2)])?.total).toBe(0.2);
  expect(headlineStorm([])).toBeNull();
});

describe("evaluateAlerts", () => {
  it("alerts at the threshold, not below it", () => {
    expect(run([], [storm(24, 10, 6)]).events.map((e) => e.kind)).toEqual(["new"]);
    expect(run([], [storm(24, 10, 5.9)]).events).toEqual([]);
  });
  it("ignores storms starting 5 or more days out", () => {
    expect(run([], [storm(120, 10, 12)]).events).toEqual([]);
    expect(run([], [storm(119, 10, 12)]).events).toHaveLength(1);
  });
  it("says nothing on a rerun or a small change", () => {
    const { records } = run([], [storm(24, 10, 8)]);
    expect(run(records, [storm(24, 10, 8)]).events).toEqual([]);
    expect(run(records, [storm(30, 10, 10.9)]).events).toEqual([]);
  });
  it("updates on a 3 inch change or a 12 hour move", () => {
    const { records } = run([], [storm(24, 10, 8)]);
    expect(run(records, [storm(24, 10, 11)]).events).toMatchObject([{ kind: "update", previousTotal: 8 }]);
    expect(run(records, [storm(36, 10, 8)]).events).toMatchObject([{ kind: "update" }]);
  });
  it("measures change from the last message, so slow drift is still reported once", () => {
    let recs = run([], [storm(24, 10, 8)]).records;
    recs = run(recs, [storm(24, 10, 10)]).records;
    const third = run(recs, [storm(24, 10, 11.5)]);
    expect(third.events).toMatchObject([{ kind: "update", previousTotal: 8 }]);
    expect(run(third.records, [storm(24, 10, 11.5)]).events).toEqual([]);
  });
  it("cancels once, then needs threshold plus 1 to alert again", () => {
    const first = run([], [storm(24, 10, 8)]);
    const gone = run(first.records, []);
    expect(gone.events.map((e) => e.kind)).toEqual(["cancel"]);
    expect(run(gone.records, []).events).toEqual([]);
    expect(run(gone.records, [storm(24, 10, 6.5)]).events).toEqual([]);
    expect(run(gone.records, [storm(24, 10, 7)]).events.map((e) => e.kind)).toEqual(["new"]);
  });
  it("does not cancel a storm that has begun and is tapering off", () => {
    const { records } = run([], [storm(1, 10, 8)]);
    const at = now + 9 * H;
    expect(run(records, [{ ...storm(1, 10, 5), remaining: 0.5 }], at).events).toEqual([]);
    expect(run(records, [], at).events).toEqual([]);
  });
  it("does not newly alert for a storm that is nearly over", () => {
    expect(run([], [{ ...storm(-10, 12, 9), remaining: 1 }]).events).toEqual([]);
  });
  it("treats two separate storms separately", () => {
    expect(run([], [storm(10, 10, 7), storm(60, 10, 9)]).events).toHaveLength(2);
  });
  it("keeps records for mountains not checked this time, and drops old ones", () => {
    const rec = (mountainId: string, endH: number): AlertRecord => ({
      mountainId, start: now, end: now + endH * H, saidStart: now, saidTotal: 8, state: "active",
    });
    expect(run([rec("other", 5), rec("old", -25)], []).records.map((r) => r.mountainId)).toEqual(["other"]);
  });
});

describe("National Weather Service backup", () => {
  // Shape copied from a real reply for Killington, VT.
  const reply = (values: [string, number | null][]) => JSON.stringify({ properties: { windSpeed: { values: [{ validTime: "x", value: 1 }] }, snowfallAmount: { uom: "wmoUnit:mm", values: values.map(([validTime, value]) => ({ validTime, value })) }, iceAccumulation: { uom: "wmoUnit:mm", values: [] } } }, null, 4);
  const at = Date.UTC(2026, 11, 27, 18) / 1000;

  it("reads inches, whole days and how far it reaches", () => {
    const f = readGrid(reply([["2026-12-27T18:00:00+00:00/PT6H", 0], ["2026-12-28T00:00:00+00:00/PT6H", 50.8], ["2026-12-28T06:00:00+00:00/P1DT6H", 101.6]]), "America/New_York", at);
    expect(f.storms).toEqual([{ start: at + 6 * 3600, end: at + 42 * 3600, total: 6, remaining: 6 }]);
    expect(f.until).toBe(at + 42 * 3600);
    expect(f.days.map((d) => d.date)).toEqual(["2026-12-27", "2026-12-28"]); // the 29th is only partly known
  });
  it("refuses a reply with no snowfall or an old one", () => {
    expect(() => readGrid("{}", "America/New_York", at)).toThrow();
    expect(() => readGrid(reply([["2026-12-20T18:00:00+00:00/PT6H", 5]]), "America/New_York", at)).toThrow();
  });
  it("does not cancel a storm it cannot see the end of", () => {
    const rec = { mountainId: "m", start: at + 60 * 3600, end: at + 80 * 3600, saidStart: at + 60 * 3600, saidTotal: 8, state: "active" as const, backup: true };
    const r = evaluateAlerts([rec], [{ mountainId: "m", storms: [], until: at + 66 * 3600 }], { threshold: 6, now: at });
    expect(r.events).toEqual([]);
    expect(evaluateAlerts([rec], [{ mountainId: "m", storms: [] }], { threshold: 6, now: at }).events[0]!.kind).toBe("cancel");
  });
});
