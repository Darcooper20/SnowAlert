// Writes private keys to .dev.vars, which git ignores. Run once.
import { existsSync, writeFileSync } from "node:fs";
import { randomBytes, webcrypto } from "node:crypto";

const site = process.argv[2];
if (!/^https:\/\/[^/]+$/.test(site ?? "")) {
  console.error("Usage: npm run secrets -- https://snowalert.YOUR-NAME.workers.dev");
  process.exit(1);
}
if (existsSync(".dev.vars")) {
  console.error(".dev.vars already exists. Replacing it would sign you out and break alerts, so nothing was changed.");
  process.exit(1);
}
const b64 = (b) => Buffer.from(b).toString("base64url");
const letters = "abcdefghijkmnpqrstuvwxyz23456789"; // 32 symbols, 5 bits each: 140 bits in all
const passphrase = [...randomBytes(28)].map((b) => letters[b & 31]).join("").match(/.{4}/g).join("-");
const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);

const vars = {
  PASSPHRASE_HASH: b64(await webcrypto.subtle.digest("SHA-256", Buffer.from(passphrase))),
  SESSION_SECRET: b64(randomBytes(32)),
  TOKEN_KEY: b64(randomBytes(32)),
  VAPID_PUBLIC_KEY: b64(await webcrypto.subtle.exportKey("raw", pair.publicKey)),
  VAPID_PRIVATE_KEY: (await webcrypto.subtle.exportKey("jwk", pair.privateKey)).d,
  VAPID_SUBJECT: site,
  ORS_KEY: "",
  GOOGLE_CLIENT_ID: "",
  GOOGLE_CLIENT_SECRET: "",
};
writeFileSync(".dev.vars", Object.entries(vars).map(([k, v]) => `${k}="${v}"\n`).join(""), { mode: 0o600 });
console.log(`Your passphrase. Save it in your password manager now; it is not stored anywhere:\n\n  ${passphrase}\n`);
console.log("Next: open .dev.vars and paste in ORS_KEY and the Google values.");
