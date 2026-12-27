const enc = new TextEncoder();

export const b64url = (b: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export const sha256 = async (s: string) => b64url(await crypto.subtle.digest("SHA-256", enc.encode(s)));

export function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

const hmacKey = (secret: string) =>
  crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);

export async function signSession(secret: string, expires: number): Promise<string> {
  return `${expires}.${b64url(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`session:${expires}`)))}`;
}

export async function sessionValid(secret: string, token: string | undefined, now: number): Promise<boolean> {
  const expires = Number(token?.split(".")[0]);
  if (!token || !Number.isInteger(expires) || expires <= now) return false;
  return sameText(token, await signSession(secret, expires));
}

const aesKey = (key: string) => crypto.subtle.importKey("raw", fromB64url(key), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function seal(key: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return `${b64url(iv)}.${b64url(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(key), enc.encode(text)))}`;
}

export async function unseal(key: string, sealed: string): Promise<string> {
  const [iv, data] = sealed.split(".");
  return new TextDecoder().decode(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv!) }, await aesKey(key), fromB64url(data!)),
  );
}
