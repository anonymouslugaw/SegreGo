// Seeds the fictional demo barangay (ARCHITECTURE.md §13). Safe to run again: rows are matched by
// slug, name, label and code, so a second run leaves the same counts.
// Run from the repo root: npm --prefix scripts run seed
// Empty all activity (checks, tags, SMS, photos) but keep the places and users:
//   npm --prefix scripts run seed -- --reset-activity
import { createClient } from "@supabase/supabase-js";

const STREETS = ["Narra St.", "Molave St.", "Acacia St.", "Sampaguita St.", "Ilang-Ilang St.", "Kamagong St."];
const PUROKS = [1, 2, 3, 4, 5, 6];
const HOUSEHOLDS_PER_PUROK = 200;
const TRUCKS = [
  { code: "TRUCK1", name: "Truck 1", route: "Puroks 1-3", puroks: [1, 2, 3], days: [1, 4] }, // Mon, Thu
  { code: "TRUCK2", name: "Truck 2", route: "Puroks 4-6", puroks: [4, 5, 6], days: [2, 5] }, // Tue, Fri
];

const DEMO_LABELS = ["P2-014", "P5-031", "P1-007"]; // in the order of DEMO_RESIDENT_PHONES
const PHONE = /^\+639\d{9}$/;
// Children before parents, because of the foreign keys.
const ACTIVITY_TABLES = ["thanks", "strikes", "disputes", "oops", "sms_outbox", "sms_inbound", "checks"];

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

/** Reads and checks the private values up front, so a typo stops the run before anything is written. */
function readDemoValues() {
  const phones = env("DEMO_RESIDENT_PHONES").split(",").map((p) => p.trim());
  // Never put the values in these messages (RULES.md §4, §5).
  if (phones.length !== DEMO_LABELS.length || new Set(phones).size !== phones.length || !phones.every((p) => PHONE.test(p))) {
    throw new Error(`DEMO_RESIDENT_PHONES must be ${DEMO_LABELS.length} different numbers like +639XXXXXXXXX, comma-separated`);
  }
  const leaderPhone = process.env.DEMO_LEADER_PHONE?.trim();
  if (leaderPhone && !PHONE.test(leaderPhone)) throw new Error("DEMO_LEADER_PHONE must look like +639XXXXXXXXX");
  const crewLogins = TRUCKS.map((truck) => {
    const pin = env(`DEMO_CREW_PIN_${truck.code}`);
    if (!/^\d{6}$/.test(pin)) throw new Error(`DEMO_CREW_PIN_${truck.code} must be 6 digits`);
    return { code: truck.code, email: `${truck.code.toLowerCase()}@crew.example.com`, pin, displayName: `${truck.name} crew` };
  });
  const coordinator = { email: env("DEMO_COORDINATOR_EMAIL").toLowerCase(), password: env("DEMO_COORDINATOR_PASSWORD") };
  return { phones, leaderPhone, crewLogins, coordinator };
}

async function seedBarangay(): Promise<string> {
  const barangay = await must(
    "barangay",
    db
      .from("barangays")
      .upsert({ name: "Barangay Maliwanag", slug: "maliwanag", sms_signature: "Brgy Maliwanag" }, { onConflict: "slug" })
      .select("id")
      .single(),
  );
  // ignoreDuplicates keeps settings the team changed on the dashboard; the defaults live in 0001_schema.sql.
  await must(
    "settings",
    db.from("settings").upsert({ barangay_id: barangay.id }, { onConflict: "barangay_id", ignoreDuplicates: true }),
  );
  return barangay.id;
}

/** Returns household ids per purok number, in label order. */
async function seedHouseholds(barangayId: string): Promise<Map<number, string[]>> {
  const idsByPurok = new Map<number, string[]>();
  for (const purok of PUROKS) {
    const { id: purokId } = await must(
      `purok ${purok}`,
      db
        .from("puroks")
        .upsert({ barangay_id: barangayId, name: String(purok), sort_order: purok }, { onConflict: "barangay_id,name" })
        .select("id")
        .single(),
    );
    const rows = Array.from({ length: HOUSEHOLDS_PER_PUROK }, (_, i) => ({
      barangay_id: barangayId,
      purok_id: purokId,
      label: `P${purok}-${String(i + 1).padStart(3, "0")}`,
      address_hint: `${i + 1} ${STREETS[i % STREETS.length]}`,
    }));
    // One purok per request: the API returns at most 1,000 rows, so all 1,200 at once would be cut off.
    const saved = await must(
      `households of purok ${purok}`,
      db.from("households").upsert(rows, { onConflict: "barangay_id,label" }).select("id, label"),
    );
    const idByLabel = new Map(saved.map((h) => [h.label, h.id]));
    idsByPurok.set(purok, rows.map((r) => idByLabel.get(r.label)));
  }
  return idsByPurok;
}

async function seedRoutes(barangayId: string, idsByPurok: Map<number, string[]>): Promise<void> {
  for (const truck of TRUCKS) {
    const crew = await must(
      truck.code,
      db
        .from("crews")
        .upsert({ barangay_id: barangayId, code: truck.code, name: truck.name }, { onConflict: "code" })
        .select("id")
        .single(),
    );
    // routes has no unique key to upsert on, so look the crew's route up first.
    const { data: existing, error } = await db.from("routes").select("id").eq("crew_id", crew.id).maybeSingle();
    if (error) throw new Error(`route of ${truck.code}: ${error.message}`);
    const route =
      existing ??
      (await must(
        `route of ${truck.code}`,
        db
          .from("routes")
          .insert({ barangay_id: barangayId, crew_id: crew.id, name: truck.route, collection_days: truck.days })
          .select("id")
          .single(),
      ));
    const stops = truck.puroks
      .flatMap((purok) => idsByPurok.get(purok) ?? [])
      .map((householdId, i) => ({ route_id: route.id, household_id: householdId, seq: i + 1 }));
    await must(`stops of ${truck.code}`, db.from("route_stops").upsert(stops, { onConflict: "route_id,household_id" }));
  }
}

async function seedPhones(barangayId: string, phones: string[], leaderPhone: string | undefined): Promise<void> {
  for (const [i, label] of DEMO_LABELS.entries()) {
    await must(
      `demo phone of ${label}`,
      db
        .from("households")
        .update({ phone: phones[i], consent_at: new Date().toISOString(), consent_source: "demo team member" })
        .eq("barangay_id", barangayId)
        .eq("label", label)
        .select("id")
        .single(),
    );
  }
  if (leaderPhone) {
    await must(
      "leader phone",
      db.from("puroks").update({ leader_phone: leaderPhone }).eq("barangay_id", barangayId).eq("name", "2").select("id").single(),
    );
  }
}

async function seedUsers(barangayId: string, { crewLogins, coordinator }: ReturnType<typeof readDemoValues>): Promise<void> {
  // ponytail: reads only the first 1,000 users, page through them if the project ever has more.
  const { users } = await must("list users", db.auth.admin.listUsers({ perPage: 1000 }));

  async function saveUser(email: string, password: string, profile: { role: string; crew_id: string | null; display_name: string }) {
    const existing = users.find((u) => u.email === email);
    // Setting the password again means a PIN changed in .env.local takes effect on the next run.
    const { user } = await must(
      `login ${email}`,
      existing
        ? db.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
        : db.auth.admin.createUser({ email, password, email_confirm: true }),
    );
    await must(
      `profile of ${email}`,
      db.from("profiles").upsert({ user_id: user.id, barangay_id: barangayId, ...profile }, { onConflict: "user_id" }),
    );
  }

  for (const login of crewLogins) {
    const crew = await must(login.code, db.from("crews").select("id").eq("code", login.code).single());
    await saveUser(login.email, login.pin, { role: "crew", crew_id: crew.id, display_name: login.displayName });
  }
  await saveUser(coordinator.email, coordinator.password, { role: "coordinator", crew_id: null, display_name: "Coordinator" });
}

async function resetActivity(): Promise<void> {
  for (const table of ACTIVITY_TABLES) {
    // The API refuses a delete without a filter; every row has an id, so this matches them all.
    await must(`empty ${table}`, db.from(table).delete().not("id", "is", null));
  }
  await must("empty check-photos", db.storage.emptyBucket("check-photos"));
}

async function printCounts(tables: string[]): Promise<void> {
  const counts: Record<string, number | null> = {};
  for (const table of tables) {
    const { count, error } = await db.from(table).select("*", { count: "exact", head: true });
    if (error) throw new Error(`count ${table}: ${error.message || "request failed"}`);
    counts[table] = count;
  }
  console.table(counts);
}

if (process.argv.includes("--reset-activity")) {
  await resetActivity();
  await printCounts(ACTIVITY_TABLES);
} else {
  const demo = readDemoValues();
  const barangayId = await seedBarangay();
  await seedRoutes(barangayId, await seedHouseholds(barangayId));
  await seedPhones(barangayId, demo.phones, demo.leaderPhone);
  await seedUsers(barangayId, demo);
  await printCounts(["barangays", "settings", "puroks", "households", "crews", "routes", "route_stops", "profiles"]);
}
