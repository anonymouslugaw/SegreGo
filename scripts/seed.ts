// Seeds the fictional demo barangay (ARCHITECTURE.md §13). Safe to run again: rows are matched by
// slug, name, label and code, so a second run leaves the same counts.
// Run from the repo root: npm --prefix scripts run seed
import { createClient } from "@supabase/supabase-js";

const STREETS = ["Narra St.", "Molave St.", "Acacia St.", "Sampaguita St.", "Ilang-Ilang St.", "Kamagong St."];
const PUROKS = [1, 2, 3, 4, 5, 6];
const HOUSEHOLDS_PER_PUROK = 200;
const TRUCKS = [
  { code: "TRUCK1", name: "Truck 1", route: "Puroks 1-3", puroks: [1, 2, 3], days: [1, 4] }, // Mon, Thu
  { code: "TRUCK2", name: "Truck 2", route: "Puroks 4-6", puroks: [4, 5, 6], days: [2, 5] }, // Tue, Fri
];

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
async function must<T>(step: string, call: PromiseLike<{ data: T; error: { message: string } | null }>) {
  const { data, error } = await call;
  if (error) throw new Error(`${step}: ${error.message}`);
  return data as NonNullable<T>;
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

async function printCounts(): Promise<void> {
  const counts: Record<string, number | null> = {};
  for (const table of ["barangays", "settings", "puroks", "households", "crews", "routes", "route_stops"]) {
    const { count, error } = await db.from(table).select("*", { count: "exact", head: true });
    if (error) throw new Error(`count ${table}: ${error.message || "request failed"}`);
    counts[table] = count;
  }
  console.table(counts);
}

const barangayId = await seedBarangay();
await seedRoutes(barangayId, await seedHouseholds(barangayId));
await printCounts();
