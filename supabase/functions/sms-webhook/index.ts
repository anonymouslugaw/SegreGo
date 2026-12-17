// Receives signed events from the gateway phone (ARCHITECTURE.md §9.2). The phone retries for about two
// days unless it gets a 2xx, so only a bad signature (401) or a failed save (500) gets anything else.
import { z } from "npm:zod@4";
import { db, env } from "../_shared/db.ts";
import { maskPhones } from "../_shared/gateway.ts";
import { verifySignature } from "../_shared/hmac.ts";
import { normalizePhone } from "../_shared/phone.ts";

const MAX_AGE_SECONDS = 300;

const DeliveryEvent = z.object({
  event: z.enum(["sms:sent", "sms:delivered", "sms:failed"]),
  payload: z.object({ messageId: z.string(), reason: z.string().nullish() }),
});

const ReceivedEvent = z.object({
  event: z.literal("sms:received"),
  payload: z.object({
    messageId: z.string(),
    message: z.string(),
    sender: z.string(),
    receivedAt: z.string().nullish(),
  }),
});

const InboundRow = z.object({ id: z.string() });

async function isFromGateway(req: Request, raw: string): Promise<boolean> {
  const timestamp = req.headers.get("x-timestamp") ?? "";
  const signature = req.headers.get("x-signature") ?? "";
  if (!(await verifySignature(raw, timestamp, signature, env("SMSGATE_WEBHOOK_SIGNING_KEY")))) return false;
  // A good signature on an old timestamp is a replay of a captured request.
  return !(Date.now() / 1000 - Number(timestamp) > MAX_AGE_SECONDS);
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null; // signed but not JSON: ignored, like any event we don't handle
  }
}

/** Events can arrive out of order, so a late sms:sent must never undo 'delivered'. */
async function saveDelivery({ event, payload }: z.infer<typeof DeliveryEvent>): Promise<void> {
  const update = (changes: Record<string, string>) =>
    db.from("sms_outbox").update(changes).eq("gateway_message_id", payload.messageId);

  let query;
  if (event === "sms:sent") {
    query = update({ status: "sent" }).in("status", ["sending", "sent_to_gateway"]);
  } else if (event === "sms:delivered") {
    query = update({ status: "delivered", delivered_at: new Date().toISOString() }).neq("status", "failed");
  } else {
    query = update({ status: "failed", last_error: maskPhones(payload.reason || "no reason given").slice(0, 200) });
  }
  const { error } = await query;
  if (error) throw new Error(`${event}: ${error.message}`);
}

/** Stores the reply once however often the phone retries, then acts on it; handle_inbound is safe to repeat. */
async function saveReceived({ payload }: z.infer<typeof ReceivedEvent>): Promise<void> {
  // Every text the SIM gets is kept, even from a sender that isn't a PH mobile: handle_inbound marks it unknown_sender.
  const fromPhone = normalizePhone(payload.sender) ?? payload.sender.trim();
  const { error: insertError } = await db.from("sms_inbound").upsert({
    gateway_message_id: payload.messageId,
    from_phone: fromPhone,
    body: payload.message,
    received_at: payload.receivedAt ?? new Date().toISOString(),
  }, { onConflict: "gateway_message_id", ignoreDuplicates: true });
  if (insertError) throw new Error(`sms:received save: ${insertError.message}`);

  const { data, error: selectError } = await db.from("sms_inbound").select("id")
    .eq("gateway_message_id", payload.messageId).single();
  if (selectError) throw new Error(`sms:received lookup: ${selectError.message}`);

  const { error: rpcError } = await db.rpc("handle_inbound", { p_inbound_id: InboundRow.parse(data).id });
  if (rpcError) throw new Error(`handle_inbound: ${rpcError.message}`);
}

Deno.serve(async (req) => {
  try {
    const raw = await req.text(); // the signature covers the exact body, so check it before parsing
    if (!(await isFromGateway(req, raw))) return Response.json({ error: "bad signature" }, { status: 401 });

    const event = parseJson(raw);
    const delivery = DeliveryEvent.safeParse(event);
    if (delivery.success) await saveDelivery(delivery.data);
    const received = ReceivedEvent.safeParse(event);
    if (received.success) await saveReceived(received.data);
    return Response.json({ ok: true });
  } catch (err) {
    console.error(`sms-webhook: ${maskPhones(err instanceof Error ? err.message : String(err))}`);
    return Response.json({ error: "sms-webhook failed, see the function logs" }, { status: 500 });
  }
});
