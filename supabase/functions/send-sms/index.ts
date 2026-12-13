// Sends queued SMS through the gateway phone (ARCHITECTURE.md §9.1). Called by pg_cron every minute,
// and by kick_send_sms as soon as rows are queued. Quiet hours are applied inside claim_outbox.
import { z } from "npm:zod@4";
import { db, env } from "../_shared/db.ts";
import { type GatewayConfig, maskPhones, sendSms } from "../_shared/gateway.ts";
import { timingSafeEqual } from "../_shared/hmac.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };

// The free plan stops a function after 150 s. Worst case here: 8 × (15 s timeout + 1.5 s pause) = 132 s.
const BATCH_SIZE = 8;
const PAUSE_MS = 1500; // paces the phone
const MAX_ATTEMPTS = 5;

const ClaimedRows = z.array(z.object({
  id: z.string(),
  to_phone: z.string(),
  body: z.string(),
  attempts: z.number(),
}));
type ClaimedRow = z.infer<typeof ClaimedRows>[number];

/** The only numbers that may get a text, or null in live mode. */
function readAllowlist(): Set<string> | null {
  if (Deno.env.get("SMS_LIVE_MODE") === "true") return null;
  const phones = env("SMS_ALLOWLIST").split(",").map((phone) => phone.trim());
  // blocked_allowlist is final, so a typo here must stop the run instead of blocking every row.
  if (!phones.every((phone) => /^\+639\d{9}$/.test(phone))) {
    throw new Error("SMS_ALLOWLIST must be +639xxxxxxxxx numbers separated by commas");
  }
  return new Set(phones);
}

async function claimRows(): Promise<ClaimedRow[]> {
  const requeued = await db.rpc("requeue_stuck_outbox");
  if (requeued.error) throw new Error(`requeue_stuck_outbox: ${requeued.error.message}`);
  const claimed = await db.rpc("claim_outbox", {
    p_limit: BATCH_SIZE,
    p_ignore_quiet: Deno.env.get("SMS_QUIET_HOURS") === "off",
  });
  if (claimed.error) throw new Error(`claim_outbox: ${claimed.error.message}`);
  return ClaimedRows.parse(claimed.data);
}

async function saveResult(id: string, changes: Record<string, string>): Promise<void> {
  // Only from 'sending': the webhook may already have moved the row to sent or delivered.
  const { error } = await db.from("sms_outbox").update(changes).eq("id", id).eq("status", "sending");
  // Not fatal: requeue_stuck_outbox retries the row, and the gateway ignores an id it already has.
  if (error) console.error(`send-sms: row ${id} not saved: ${maskPhones(error.message)}`);
}

async function sendBatch(rows: ClaimedRow[], gateway: GatewayConfig, allowlist: Set<string> | null): Promise<void> {
  const totals = { processed: rows.length, sent: 0, failed: 0, blocked: 0 };
  for (const row of rows) {
    if (allowlist && !allowlist.has(row.to_phone)) {
      await saveResult(row.id, { status: "blocked_allowlist" });
      totals.blocked++;
      continue;
    }
    if (totals.sent + totals.failed > 0) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    const result = await sendSms(gateway, { id: row.id, to: row.to_phone, text: row.body });
    if (result.ok) {
      await saveResult(row.id, { status: "sent_to_gateway", sent_at: new Date().toISOString() });
      totals.sent++;
    } else {
      const status = row.attempts >= MAX_ATTEMPTS ? "failed" : "queued";
      await saveResult(row.id, { status, last_error: result.error });
      totals.failed++;
    }
  }
  console.log(`send-sms: ${JSON.stringify(totals)}`);
}

Deno.serve(async (req) => {
  try {
    if (!timingSafeEqual(req.headers.get("x-cron-secret") ?? "", env("CRON_SECRET"))) {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    // Read every secret before claiming, so a missing one leaves the rows queued.
    const allowlist = readAllowlist();
    const gateway = {
      baseUrl: env("SMSGATE_BASE_URL"),
      username: env("SMSGATE_USERNAME"),
      password: env("SMSGATE_PASSWORD"),
    };
    const rows = await claimRows();
    // pg_net hangs up after about 5 s, so answer now and send in the background.
    if (rows.length > 0) EdgeRuntime.waitUntil(sendBatch(rows, gateway, allowlist));
    return Response.json({ processed: rows.length });
  } catch (err) {
    console.error(`send-sms: ${maskPhones(err instanceof Error ? err.message : String(err))}`);
    return Response.json({ error: "send-sms failed, see the function logs" }, { status: 500 });
  }
});
