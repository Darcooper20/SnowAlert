import type { Storm } from "./types";

export const inches = (n: number) => `${n >= 10 ? Math.round(n) : n}"`;

export function when(unix: number, tz: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric" }).formatToParts(unix * 1000).map((x) => [x.type, x.value]),
  );
  return `${p.weekday} ${p.hour} ${p.dayPeriod}`;
}
export const stormSpan = (s: Storm, tz: string) => `${when(s.start, tz)} to ${when(s.end, tz)}`;

export function shortDate(date: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));
}

export function drive(sec: number): string {
  const min = Math.round(sec / 60 / 5) * 5;
  return [Math.floor(min / 60) ? `${Math.floor(min / 60)} h` : "", min % 60 ? `${min % 60} m` : ""].filter(Boolean).join(" ") || "5 m";
}
