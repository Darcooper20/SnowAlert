import type { Storm } from "./types";

// Building a formatter is slow and the free plan allows 10 ms per request, so each one is made once.
const formatters = new Map<string, Intl.DateTimeFormat>();
export function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) formatters.set(key, (f = new Intl.DateTimeFormat(locale, options)));
  return f;
}

export const inches = (n: number) => `${n >= 10 ? Math.round(n) : n}"`;

export function when(unix: number, tz: string): string {
  const p = Object.fromEntries(
    formatter("en-US", { timeZone: tz, weekday: "short", hour: "numeric" }).formatToParts(unix * 1000).map((x) => [x.type, x.value]),
  );
  return `${p.weekday} ${p.hour} ${p.dayPeriod}`;
}
export const stormSpan = (s: Storm, tz: string) => `${when(s.start, tz)} to ${when(s.end, tz)}`;

export function shortDate(date: string): string {
  return formatter("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));
}

export function drive(sec: number): string {
  const min = Math.round(sec / 60 / 5) * 5;
  return [Math.floor(min / 60) ? `${Math.floor(min / 60)} h` : "", min % 60 ? `${min % 60} m` : ""].filter(Boolean).join(" ") || "5 m";
}
