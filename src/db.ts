import { DEFAULT_SETTINGS } from "./settings";
import type { Balance, Env, Place, Settings } from "./types";

export const nowSec = () => Math.floor(Date.now() / 1000);

export async function kvGet<T>(env: Env, key: string): Promise<T | null> {
  const v = await env.DB.prepare("SELECT value FROM kv WHERE key = ?").bind(key).first<string>("value");
  return v === null ? null : (JSON.parse(v) as T);
}
export async function kvSet(env: Env, key: string, value: unknown): Promise<void> {
  await env.DB.prepare("INSERT INTO kv VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2").bind(key, JSON.stringify(value)).run();
}
export async function kvDelete(env: Env, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM kv WHERE key = ?").bind(key).run();
}

/** The alert place has its own record: opening the list saves it, and must not undo a settings change made meanwhile. */
export async function getSettings(env: Env): Promise<Settings> {
  const [saved, alertPlace] = await Promise.all([kvGet<Partial<Settings>>(env, "settings"), kvGet<Place>(env, "alertPlace")]);
  return { ...DEFAULT_SETTINGS, ...saved, alertPlace };
}

export async function getWallet(env: Env): Promise<Balance[]> {
  const { results } = await env.DB.prepare("SELECT data FROM wallet").all<{ data: string }>();
  return results.map((r) => JSON.parse(r.data));
}
export async function saveBalance(env: Env, b: Balance): Promise<void> {
  await env.DB.prepare("INSERT INTO wallet VALUES (?1, ?2) ON CONFLICT (program) DO UPDATE SET data = ?2").bind(b.program, JSON.stringify(b)).run();
}
