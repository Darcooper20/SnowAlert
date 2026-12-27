import { buildPushPayload, type PushSubscription } from "@block65/webcrypto-web-push";
import type { Env } from "./types";

// Only real push services, so a stored address cannot point the server somewhere else.
const HOSTS = /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

export function parseSubscription(v: unknown): PushSubscription | null {
  const s = v as PushSubscription | null;
  try {
    const url = new URL(s!.endpoint);
    if (url.protocol !== "https:" || !HOSTS.test(url.host)) return null;
    if (typeof s!.keys.p256dh !== "string" || typeof s!.keys.auth !== "string") return null;
    return { endpoint: url.href, expirationTime: null, keys: { p256dh: s!.keys.p256dh, auth: s!.keys.auth } };
  } catch {
    return null;
  }
}

/** Returns how many devices accepted the message. Forgets devices that have unsubscribed. */
export async function sendPush(env: Env, message: { title: string; body: string; url: string }): Promise<number> {
  const { results } = await env.DB.prepare("SELECT data FROM subscriptions").all<{ data: string }>();
  const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const sent = await Promise.all(
    results.map(async ({ data }) => {
      try {
        const sub = JSON.parse(data) as PushSubscription;
        const payload = await buildPushPayload({ data: JSON.stringify(message), options: { ttl: 12 * 3600, urgency: "high" } }, sub, vapid);
        const res = await fetch(sub.endpoint, payload as RequestInit);
        if (res.status === 404 || res.status === 410) {
          await env.DB.prepare("DELETE FROM subscriptions WHERE endpoint = ?").bind(sub.endpoint).run();
        } else if (!res.ok) console.error("push", res.status);
        return res.ok;
      } catch (e) {
        console.error("push", (e as Error).message);
        return false;
      }
    }),
  );
  return sent.filter(Boolean).length;
}
