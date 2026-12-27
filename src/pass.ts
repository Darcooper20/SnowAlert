import { PASSES, type Resort } from "../data/passes";
import { shortDate } from "./text";
import type { Mountain, Settings } from "./types";

export type Coverage = {
  state: "covered" | "blackout" | "off-pass" | "no-days" | "unverified" | "no-pass";
  label: string;
};

export function localDate(unix: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(unix * 1000);
}

export const dayGroup = (r: Resort) => r.group ?? r.key;

export function coverage(m: Pick<Mountain, "id" | "resort">, date: string, s: Settings): Coverage {
  if (s.passId === "none") return { state: "no-pass", label: "No pass selected" };
  if (s.passId === "single") {
    return m.id === s.singleMountainId
      ? { state: "covered", label: "On your pass. Blackout dates not checked" }
      : { state: "off-pass", label: "Not on your pass" };
  }
  const rules = PASSES.find((p) => p.id === s.passId)?.rules;
  if (!rules || date < rules.from || date > rules.through) return { state: "unverified", label: "Pass coverage not verified" };

  const resort = rules.resorts.find((r) => r.key === m.resort);
  if (!resort) return { state: "off-pass", label: "Not on your pass" };
  if (rules.blackouts.some(([from, to]) => date >= from && date <= to)) return { state: "blackout", label: "Blacked out on your pass" };

  const notes: string[] = [];
  if (resort.days !== null) {
    const left = resort.days - (s.daysUsed[dayGroup(resort)] ?? 0);
    if (left <= 0) return { state: "no-days", label: "No pass days left here" };
    notes.push(`${left} of ${resort.days} days left${resort.group ? ", shared" : ""}`);
  }
  if (resort.reservation) notes.push("reservation required");
  return { state: "covered", label: ["On your pass", ...notes].join(", ") };
}

/** Which mountains the alert check looks at. A blackout still counts: the alert says so. */
export const watchForAlerts = (c: Coverage) => c.state !== "off-pass" && c.state !== "no-days";

export function datesBetween(start: number, end: number, tz: string): string[] {
  const out: string[] = [];
  for (let t = start; t < end; t += 86400) out.push(localDate(t, tz));
  out.push(localDate(end - 1, tz));
  return [...new Set(out)];
}

/** One label for a storm that may cover both open and blacked-out days. */
export function coverageOver(m: Pick<Mountain, "id" | "resort">, dates: string[], s: Settings): Coverage {
  const each = dates.map((d) => ({ d, c: coverage(m, d, s) }));
  const open = each.find((x) => x.c.state === "covered");
  const black = each.filter((x) => x.c.state === "blackout").map((x) => shortDate(x.d));
  if (!black.length) return (open ?? each[0]!).c;
  if (!open) return { state: "blackout", label: `Blacked out ${black.join(", ")}` };
  return { state: "covered", label: `${open.c.label}. Blacked out ${black.join(", ")}` };
}
