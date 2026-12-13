// Checks that a request really comes from our gateway phone or our own cron (ARCHITECTURE.md §9.4).

export async function verifySignature(raw: string, ts: string, sig: string, key: string): Promise<boolean> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(raw + ts)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(hex, sig.trim().toLowerCase());
}

/** Compares in constant time, so response times don't reveal how much of a secret was right. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
