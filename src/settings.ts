import { CARDS } from "../data/hotels";
import { PASSES } from "../data/passes";
import type { Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  passId: "none", singleMountainId: null, maxHours: 3, thresholdIn: 6, alertsOn: true, hotelMiles: 30,
  showOffPass: true, alertPlace: null, cards: [], daysUsed: {},
};

const clamp = (v: unknown, lo: number, hi: number, old: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : old;

export function cleanSettings(old: Settings, input: unknown): Settings {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const bool = (k: "alertsOn" | "showOffPass") => (typeof i[k] === "boolean" ? (i[k] as boolean) : old[k]);
  return {
    passId: PASSES.some((p) => p.id === i.passId) ? (i.passId as string) : old.passId,
    singleMountainId: typeof i.singleMountainId === "string" ? i.singleMountainId.slice(0, 100) : old.singleMountainId,
    maxHours: clamp(i.maxHours, 0.5, 8, old.maxHours),
    thresholdIn: clamp(i.thresholdIn, 1, 36, old.thresholdIn),
    alertsOn: bool("alertsOn"),
    hotelMiles: clamp(i.hotelMiles, 5, 50, old.hotelMiles),
    showOffPass: bool("showOffPass"),
    alertPlace: old.alertPlace,
    cards: Array.isArray(i.cards) ? CARDS.map((c) => c.id).filter((id) => (i.cards as unknown[]).includes(id)) : old.cards,
    daysUsed:
      i.daysUsed && typeof i.daysUsed === "object"
        ? Object.fromEntries(
            Object.entries(i.daysUsed).slice(0, 100).filter(([k]) => /^[a-z0-9-]+$/.test(k)).map(([k, v]) => [k, Math.round(clamp(v, 0, 200, 0))]),
          )
        : old.daysUsed,
  };
}
