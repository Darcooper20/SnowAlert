import type { Balance } from "./types";

export interface BalanceUpdate {
  points?: number | null;
  status?: string | null;
  at: number;
  source: "email" | "manual";
}

export const emptyBalance = (program: string): Balance => ({
  program, points: null, pointsAt: null, pointsSource: null, status: null, statusAt: null, statusSource: null,
});

/** Newest information wins, field by field. A manual edit is dated when it is made. */
export function mergeBalance(cur: Balance, u: BalanceUpdate): Balance {
  const next = { ...cur };
  if (u.points !== undefined && u.at > (cur.pointsAt ?? 0)) {
    Object.assign(next, { points: u.points, pointsAt: u.at, pointsSource: u.source });
  }
  if (u.status !== undefined && u.at > (cur.statusAt ?? 0)) {
    Object.assign(next, { status: u.status, statusAt: u.at, statusSource: u.source });
  }
  return next;
}
