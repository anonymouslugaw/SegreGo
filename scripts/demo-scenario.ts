// Sets up the "next collection day" demo scene (ARCHITECTURE.md §13) without sending any SMS.
// It first EMPTIES ALL ACTIVITY (checks, tags, strikes, disputes, SMS, photos) on the project in .env.local.
// Run from the repo root: npm --prefix scripts run demo:scenario
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

// Copied from seed.ts, because importing seed.ts would run the whole seed. Children before parents.
const ACTIVITY_TABLES = ["thanks", "strikes", "disputes", "oops", "sms_outbox", "sms_inbound", "checks"];
const DAY_MS = 86_400_000;

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing in .env.local`);
  return value;
}

// The service-role key bypasses RLS, so it stays in scripts/ (RULES.md §4).
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Returns the data of a Supabase call, or throws saying which step failed. */
async function must<R extends { data: unknown; error: { message: string } | null }>(step: string, call: PromiseLike<R>) {
  const { data, error } = await call;
  if (error) throw new Error(`${step}: ${error.message}`);
  return data as NonNullable<Extract<R, { error: null }>["data"]>;
}

async function resetActivity(): Promise<void> {
  for (const table of ACTIVITY_TABLES) {
    // The API refuses a delete without a filter; every row has an id, so this matches them all.
    await must(`empty ${table}`, db.from(table).delete().not("id", "is", null));
  }
  await must("empty check-photos", db.storage.emptyBucket("check-photos"));
}

const ago = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

type Truck = { crew_id: string; route_id: string };
type Household = { id: string; label: string; consent_at: string | null };

async function household(barangayId: string, label: string): Promise<Household> {
  // No phone column: the script never needs the number (RULES.md §5.8).
  const row = await must(
    label,
    db.from("households").select("id, consent_at").eq("barangay_id", barangayId).eq("label", label).single(),
  );
  return { id: row.id, label, consent_at: row.consent_at };
}

async function truck(code: string): Promise<Truck> {
  const crew = await must(code, db.from("crews").select("id").eq("code", code).single());
  const route = await must(`route of ${code}`, db.from("routes").select("id").eq("crew_id", crew.id).single());
  return { crew_id: crew.id, route_id: route.id };
}

/** Inserts a first-pass refusal the way the crew app syncs one; the triggers make the tag and strike. */
async function refuse(h: Household, t: Truck, reason: "KULAY" | "HALO", daysAgo: number): Promise<string> {
  const id = randomUUID();
  await must(
    `refusal of ${h.label}`,
    db.from("checks").insert({
      id, household_id: h.id, ...t, checked_at: ago(daysAgo), result: "refused", reason, device_id: "demo-scenario",
    }),
  );
  return id;
}

async function setConsent(h: Household, consentAt: string | null, step: string): Promise<void> {
  await must(`${step} of ${h.label}`, db.from("households").update({ consent_at: consentAt }).eq("id", h.id).select("id").single());
}

// Read everything first, so a missing row stops the run before anything is deleted.
const barangay = await must("barangay", db.from("barangays").select("id").eq("slug", "maliwanag").single());
const p5 = await household(barangay.id, "P5-031");
const p1 = await household(barangay.id, "P1-007");
const truck1 = await truck("TRUCK1");
const truck2 = await truck("TRUCK2");
const today: string = await must("manila_today", db.rpc("manila_today"));

await resetActivity();
console.log(`1. Emptied ${ACTIVITY_TABLES.join(", ")} and the check-photos bucket.`);

// Printed before the change, so a human can put the values back by hand if this run is cut off.
for (const h of [p5, p1]) {
  console.log(`2. ${h.label} consent_at was ${h.consent_at ?? "empty: this household has no consent and gets no texts"}.`);
}
let failure: unknown = null;
let expired = 0;
try {
  for (const h of [p5, p1]) await setConsent(h, null, "turn off consent");

  const recheck = await refuse(p5, truck2, "KULAY", 3);
  await must(
    "re-check tag of P5-031",
    db.from("oops").update({ status: "recheck_due", ayos_at: ago(2), next_pass_date: today })
      .eq("check_id", recheck).select("id").single(),
  );

  // Oldest first: the second refusal closes the first tag, as a real next pass would.
  await refuse(p1, truck1, "HALO", 16);
  await refuse(p1, truck1, "HALO", 9);
  const closed = await must(
    "expire tags of P1-007",
    db.from("oops").update({ status: "expired", resolved_at: new Date().toISOString() })
      .eq("household_id", p1.id).in("status", ["awaiting_reply", "recheck_due"]).select("id"),
  );
  expired = closed.length;
} catch (error) {
  failure = error;
}
// Runs even when a step above failed, so the team phones keep getting texts.
for (const h of [p5, p1]) await setConsent(h, h.consent_at, "put back consent (value printed in step 2)");
const stray = await must("delete stray SMS", db.from("sms_outbox").delete().in("household_id", [p5.id, p1.id]).select("id"));
if (failure) throw failure;

const tag = await must("tag of P5-031", db.from("oops").select("status, next_pass_date").eq("household_id", p5.id).single());
const risk = await must("risk of P1-007", db.from("risk_scores").select("score").eq("household_id", p1.id).single());
const nextTruck1: string = await must("next TRUCK1 day", db.rpc("next_pass_date", { p_route_id: truck1.route_id, p_after: today }));
const nextTruck2: string = await must("next TRUCK2 day", db.rpc("next_pass_date", { p_route_id: truck2.route_id, p_after: today }));
const { count: queued, error } = await db.from("sms_outbox").select("*", { count: "exact", head: true });
if (error) throw new Error(`count sms_outbox: ${error.message || "request failed"}`);

console.log(`3. P5-031: KULAY refusal 3 days ago; tag ${tag.status}, next pass ${tag.next_pass_date} (today is ${today}).`);
console.log("   Today's TRUCK2 list shows it as RE-CHECK (use the force-route toggle on other days).");
console.log(`4. P1-007: HALO refusals 16 and 9 days ago; ${expired} open tag set to expired; risk score ${risk.score} (about 0.61 expected).`);
console.log(`   It gets a nudge at 7:00 PM the evening before the next TRUCK1 day (${nextTruck1}), then every 7 days while its score stays up.`);
console.log(`   P5-031 also gets a nudge at 7:00 PM the evening before the next TRUCK2 day (${nextTruck2}).`);
console.log(`5. Consent put back for P5-031 and P1-007. Stray SMS rows deleted: ${stray.length}. SMS rows in the outbox: ${queued}.`);
console.log("6. P2-014 is clean for the live refusal.");
