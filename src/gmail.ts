import { b64url, fromB64url, seal, sha256, unseal } from "./crypto";
import { getWallet, kvDelete, kvGet, kvSet, nowSec, saveBalance } from "./db";
import { emailText, PARSERS } from "./parsers";
import type { Env } from "./types";
import { emptyBalance, mergeBalance } from "./wallet";

const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const API = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

interface GmailState {
  token: string; // encrypted refresh token
  connectedAt: number;
  needsReconnect?: boolean;
  scans: Record<string, { at: number; newest: string | null; found: boolean }>;
}
interface Part {
  mimeType?: string;
  body?: { data?: string };
  parts?: Part[];
}
interface Message {
  id: string;
  internalDate: string;
  payload: Part & { headers: { name: string; value: string }[] };
}

export const gmailReady = (env: Env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export async function gmailStatus(env: Env) {
  const g = await kvGet<GmailState>(env, "gmail");
  return {
    available: gmailReady(env),
    connected: Boolean(g),
    needsReconnect: Boolean(g?.needsReconnect),
    programs: Object.keys(PARSERS).map((program) => ({ program, ...g?.scans[program] })),
  };
}

export async function gmailStart(env: Env, origin: string): Promise<string> {
  const state = b64url(crypto.getRandomValues(new Uint8Array(32)));
  // The callback may open outside the Home Screen app, without its cookie, so the state itself is the proof.
  await kvSet(env, "gmailState", { hash: await sha256(state), expires: nowSec() + 600 });
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: `${origin}/api/gmail/callback`, response_type: "code",
    scope: SCOPE, access_type: "offline", prompt: "consent", state,
  })}`;
}

const tokenCall = (env: Env, params: Record<string, string>) =>
  fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...params }),
  });

export async function gmailCallback(env: Env, url: URL): Promise<{ ok: boolean; message: string }> {
  const saved = await kvGet<{ hash: string; expires: number }>(env, "gmailState");
  const state = url.searchParams.get("state") ?? "";
  if (!saved || saved.expires < nowSec() || saved.hash !== (await sha256(state))) {
    return { ok: false, message: "This link has expired. Start again from SnowAlert settings." };
  }
  await kvDelete(env, "gmailState");
  const code = url.searchParams.get("code");
  if (!code) return { ok: false, message: "Gmail was not connected. Google did not give permission." };
  const res = await tokenCall(env, { grant_type: "authorization_code", code, redirect_uri: `${url.origin}/api/gmail/callback` });
  const body = (await res.json()) as { refresh_token?: string; scope?: string };
  if (!res.ok || !body.refresh_token) return { ok: false, message: "Google did not finish the connection. Try again." };
  if (!body.scope?.split(" ").includes(SCOPE)) return { ok: false, message: "Gmail reading was not allowed, so nothing was connected." };
  await kvSet(env, "gmail", { token: await seal(env.TOKEN_KEY, body.refresh_token), connectedAt: nowSec(), scans: {} } satisfies GmailState);
  return { ok: true, message: "Gmail is connected. You can close this page and go back to SnowAlert." };
}

export async function gmailDisconnect(env: Env): Promise<void> {
  const g = await kvGet<GmailState>(env, "gmail");
  await kvDelete(env, "gmail");
  if (!g) return;
  const token = await unseal(env.TOKEN_KEY, g.token);
  const res = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token }) });
  if (!res.ok) console.error("gmail revoke", res.status);
}

function bodyText(m: Message): string {
  const parts: Part[] = [];
  const walk = (p: Part) => {
    parts.push(p);
    p.parts?.forEach(walk);
  };
  walk(m.payload);
  for (const type of ["text/plain", "text/html"]) {
    const data = parts.find((p) => p.mimeType === type && p.body?.data)?.body?.data;
    const text = data && emailText(new TextDecoder().decode(fromB64url(data)), type === "text/html");
    if (text) return text;
  }
  return "";
}

/** Checks one program, newest mail first. Never logs or stores what a message says. */
export async function scanProgram(env: Env, program: string): Promise<void> {
  const g = await kvGet<GmailState>(env, "gmail");
  const parser = PARSERS[program];
  if (!g || g.needsReconnect || !parser) return;

  const res = await tokenCall(env, { grant_type: "refresh_token", refresh_token: await unseal(env.TOKEN_KEY, g.token) });
  const auth = (await res.json()) as { access_token?: string; error?: string };
  if (auth.error === "invalid_grant") return kvSet(env, "gmail", { ...g, needsReconnect: true });
  if (!auth.access_token) throw new Error(`Google sign-in returned ${res.status}`);
  const get = async <T>(url: string): Promise<T> => {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${auth.access_token}` } });
    if (!r.ok) throw new Error(`Gmail returned ${r.status}`);
    return r.json();
  };

  const list = await get<{ messages?: { id: string }[] }>(`${API}?${new URLSearchParams({ q: `from:${parser.from} newer_than:400d`, maxResults: "3" })}`);
  const ids = (list.messages ?? []).map((m) => m.id);
  const last = g.scans[program];
  let found = last?.found ?? false;
  if (ids[0] && ids[0] !== last?.newest) {
    const before = (await getWallet(env)).find((b) => b.program === program) ?? emptyBalance(program);
    let balance = before;
    found = false;
    for (const id of ids) {
      const m = await get<Message>(`${API}/${encodeURIComponent(id)}?format=full`);
      const from = m.payload.headers.find((h) => h.name.toLowerCase() === "from")?.value ?? "";
      const address = (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase();
      if (address !== parser.from.toLowerCase()) continue;
      const seen = parser.parse(bodyText(m));
      found ||= seen.points !== undefined || seen.status !== undefined;
      balance = mergeBalance(balance, { ...seen, at: Math.floor(Number(m.internalDate) / 1000), source: "email" });
    }
    if (JSON.stringify(balance) !== JSON.stringify(before)) await saveBalance(env, balance);
  }
  g.scans[program] = { at: nowSec(), newest: ids[0] ?? null, found };
  await kvSet(env, "gmail", g);
}

/** One program per run keeps each run inside the free plan's CPU limit. */
export async function scanNext(env: Env): Promise<void> {
  const g = await kvGet<GmailState>(env, "gmail");
  if (!g) return;
  const [next] = Object.keys(PARSERS).sort((a, b) => (g.scans[a]?.at ?? 0) - (g.scans[b]?.at ?? 0));
  if ((g.scans[next!]?.at ?? 0) < nowSec() - 20 * 3600) await scanProgram(env, next!);
}
