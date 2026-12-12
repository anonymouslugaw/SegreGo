import type {
  Barangay,
  BarangaySettings,
  Crew,
  Household,
  Profile,
  Purok,
  ReasonCode,
  Route,
  RouteStopLink,
} from "../types";

// The fictional demo barangay from ARCHITECTURE.md §13, built the same way as scripts/seed.ts,
// shared by crewMock and adminMock. Deterministic: same ids and rows on every run.
// Phone numbers are already masked; there are no real numbers here (RULES.md §7).

export const MOCK_SEED = 20261220;

/** Seeded PRNG (mulberry32) returning floats in [0, 1); use it for any generated mock rows. */
export function createRng(seed: number = MOCK_SEED): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Stable v4-shaped UUID derived from a name, so ids don't depend on build order. */
export function mockUuid(name: string): string {
  let hash = 0x811c9dc5 ^ MOCK_SEED; // FNV-1a
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const rng = createRng(hash);
  const bytes = Array.from({ length: 16 }, () => Math.floor(rng() * 256));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40; // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const CREATED_AT = "2026-12-07T00:00:00+00:00";
const STREETS = ["Narra St.", "Molave St.", "Acacia St.", "Sampaguita St.", "Ilang-Ilang St.", "Kamagong St."];
const PUROK_NUMBERS = [1, 2, 3, 4, 5, 6];
const HOUSEHOLDS_PER_PUROK = 200;
const TRUCKS = [
  { code: "TRUCK1", name: "Truck 1", route: "Puroks 1-3", puroks: [1, 2, 3], days: [1, 4] }, // Mon, Thu
  { code: "TRUCK2", name: "Truck 2", route: "Puroks 4-6", puroks: [4, 5, 6], days: [2, 5] }, // Tue, Fri
];
// The demo residents, in the order seed.ts gives them DEMO_RESIDENT_PHONES
const DEMO_LABELS = ["P2-014", "P5-031", "P1-007"];

export const MOCK_LOGINS = {
  crewPin: "000000",
  crewCodes: TRUCKS.map((t) => t.code),
  coordinator: { email: "coordinator@example.com", password: "mock" },
} as const;

export const MOCK_BARANGAY: Barangay = {
  id: mockUuid("barangay:maliwanag"),
  name: "Barangay Maliwanag",
  slug: "maliwanag",
  sms_signature: "Brgy Maliwanag",
  created_at: CREATED_AT,
};

// Column defaults from ARCHITECTURE.md §4
export const MOCK_SETTINGS: BarangaySettings = {
  barangay_id: MOCK_BARANGAY.id,
  second_chances_per_month: 1,
  refusal_strike_points: 1,
  failed_recheck_strike_points: 2,
  dispute_hours: 48,
  dispute_timeout_action: "overturn",
  nudge_top_share: 0.1,
  nudge_min_score: 0.3,
  nudge_cooldown_days: 7,
  scoreboard_monthly_all: true,
  wet_bag_color: "black",
  dry_bag_color: "white",
  enabled_reasons: ["HALO", "KULAY", "BENTA", "PANGANIB", "MATULIS"],
  updated_at: CREATED_AT,
};

export const MOCK_PUROKS: Purok[] = PUROK_NUMBERS.map((n) => ({
  id: mockUuid(`purok:${n}`),
  barangay_id: MOCK_BARANGAY.id,
  name: String(n),
  leader_name: null,
  // seed.ts gives Purok 2 the leader phone when DEMO_LEADER_PHONE is set
  leader_phone: n === 2 ? "+63 9** *** 0004" : null,
  sort_order: n,
}));

export const MOCK_HOUSEHOLDS: Household[] = PUROK_NUMBERS.flatMap((n) =>
  Array.from({ length: HOUSEHOLDS_PER_PUROK }, (_, i): Household => {
    const label = `P${n}-${String(i + 1).padStart(3, "0")}`;
    const demoIndex = DEMO_LABELS.indexOf(label);
    const isDemo = demoIndex >= 0;
    return {
      id: mockUuid(`household:${label}`),
      barangay_id: MOCK_BARANGAY.id,
      purok_id: mockUuid(`purok:${n}`),
      label,
      address_hint: `${i + 1} ${STREETS[i % STREETS.length]}`,
      phone: isDemo ? `+63 9** *** ${String(demoIndex + 1).padStart(4, "0")}` : null,
      language: "fil",
      consent_at: isDemo ? CREATED_AT : null,
      consent_source: isDemo ? "demo team member" : null,
      sms_opt_out: false,
      scoreboard_opt_in: false,
      created_at: CREATED_AT,
    };
  }),
);

export const MOCK_CREWS: Crew[] = TRUCKS.map((t) => ({
  id: mockUuid(`crew:${t.code}`),
  barangay_id: MOCK_BARANGAY.id,
  code: t.code,
  name: t.name,
  created_at: CREATED_AT,
}));

export const MOCK_ROUTES: Route[] = TRUCKS.map((t) => ({
  id: mockUuid(`route:${t.code}`),
  barangay_id: MOCK_BARANGAY.id,
  crew_id: mockUuid(`crew:${t.code}`),
  name: t.route,
  collection_days: t.days,
}));

// Stops ordered by purok, then label, numbered from 1 per route (as in seed.ts)
export const MOCK_ROUTE_STOPS: RouteStopLink[] = TRUCKS.flatMap((t) =>
  MOCK_HOUSEHOLDS.filter((h) => t.puroks.some((n) => h.purok_id === mockUuid(`purok:${n}`))).map(
    (h, i) => ({ route_id: mockUuid(`route:${t.code}`), household_id: h.id, seq: i + 1 }),
  ),
);

export const MOCK_PROFILES: Profile[] = [
  ...MOCK_CREWS.map((c) => ({
    user_id: mockUuid(`user:${c.code}`),
    role: "crew" as const,
    barangay_id: MOCK_BARANGAY.id,
    crew_id: c.id,
    display_name: `${c.name} crew`,
  })),
  {
    user_id: mockUuid("user:coordinator"),
    role: "coordinator",
    barangay_id: MOCK_BARANGAY.id,
    crew_id: null,
    display_name: "Coordinator",
  },
];

/** The re-check that demo-scenario.ts sets up (ARCHITECTURE.md §13 step 3), due from today. */
export const MOCK_DEMO_RECHECK: { label: string; reason: ReasonCode } = { label: "P5-031", reason: "KULAY" };

export function mockHouseholdByLabel(label: string): Household | undefined {
  return MOCK_HOUSEHOLDS.find((h) => h.label === label);
}
