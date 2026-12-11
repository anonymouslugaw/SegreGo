// The only place that talks to the SMS gateway's send API (RULES.md §5, ARCHITECTURE.md §9.1).

export interface GatewayConfig {
  baseUrl: string;
  username: string;
  password: string;
}

export interface OutgoingSms {
  id: string; // our sms_outbox id; a retry reuses it, so the gateway never sends the same row twice
  to: string;
  text: string;
}

// No message id comes back: the gateway uses ours, which claim_outbox already saved (0007).
export type SendResult = { ok: true } | { ok: false; error: string };

const TIMEOUT_MS = 15_000;
// A text still waiting for an offline phone after an hour fails instead of arriving late at night.
const TTL_SECONDS = 3600;

/** Hides phone numbers in text that ends up in last_error or the logs: +63 9** *** 1234. */
export function maskPhones(text: string): string {
  return text.replace(/(?:\+?63|0)[\s-]?9(?:[\s-]?\d){9}/g, (phone) => `+63 9** *** ${phone.replace(/\D/g, "").slice(-4)}`);
}

/** Hands one SMS to the gateway. Never throws: a failure comes back as text that is safe to store. */
export async function sendSms(config: GatewayConfig, sms: OutgoingSms): Promise<SendResult> {
  try {
    const res = await fetch(`${config.baseUrl}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${config.username}:${config.password}`)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ id: sms.id, textMessage: { text: sms.text }, phoneNumbers: [sms.to], ttl: TTL_SECONDS }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    // 409: an earlier try with this id got through even though we never saw the answer.
    if (res.ok || res.status === 409) return { ok: true };
    return { ok: false, error: `${res.status} ${maskPhones(body).slice(0, 200)}` };
  } catch (err) {
    const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return { ok: false, error: `network ${maskPhones(reason).slice(0, 200)}` };
  }
}
