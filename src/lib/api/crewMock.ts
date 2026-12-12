import { z } from "zod";
import { isoWeekday, manilaToday } from "../dates";
import {
  CheckInsertSchema,
  type BarangaySettings,
  type CheckInsert,
  type CheckResult,
  type ReasonCode,
  type RouteStopRow,
  type SmsStatus,
  type SyncReceipt,
} from "../types";
import { photoPath, parseOrThrow, type CrewApi } from "./crew";
import { ApiError } from "./errors";
import {
  MOCK_CREWS,
  MOCK_DEMO_RECHECK,
  MOCK_HOUSEHOLDS,
  MOCK_LOGINS,
  MOCK_PUROKS,
  MOCK_ROUTES,
  MOCK_ROUTE_STOPS,
  MOCK_SETTINGS,
  mockHouseholdByLabel,
  mockUuid,
} from "./mockData";

// In-memory CrewApi (ARCHITECTURE.md §11.3). It imitates what the server does for the crew
// app, just enough to build screens and test sync; the real rules live in SQL.

export interface CrewMockControls {
  /** The next n calls reject with a network error, to exercise sync retries. */
  failNext(n: number): void;
  /** What getCrewThanks returns (E8: set it to 2 to see the banner). */
  setThanks(count: number): void;
  /** Checks the mock "server" has stored, in insert order. */
  storedChecks(): readonly StoredCheck[];
  /** Back to a fresh, signed-out mock. */
  reset(): void;
}

export type CrewMock = CrewApi & CrewMockControls;

interface StoredCheck extends CheckInsert {
  local_date: string;
  is_recheck: boolean;
}

interface MockOops {
  id: string;
  householdId: string;
  reason: ReasonCode;
  status: "awaiting_reply" | "recheck_due" | "resolved" | "recheck_failed";
  nextPassDate: string;
  checkId: string | null; // null for the demo re-check, whose first check isn't in this mock
}

// Survives reloads like the real Supabase session does, so offline reloads behave the same
const SESSION_KEY = "mock-crew-session";
const PHOTO_SIZE_LIMIT = 307_200; // bucket file_size_limit (§7)

const householdsById = new Map(MOCK_HOUSEHOLDS.map((h) => [h.id, h]));
const purokNameById = new Map(MOCK_PUROKS.map((p) => [p.id, p.name]));

function readSession(): string | null {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(SESSION_KEY);
}

function writeSession(code: string | null): void {
  if (typeof localStorage === "undefined") return;
  if (code) localStorage.setItem(SESSION_KEY, code);
  else localStorage.removeItem(SESSION_KEY);
}

export function createCrewMock(): CrewMock {
  let failures = 0;
  let thanks = 0;
  let checks = new Map<string, StoredCheck>();
  let photos = new Map<string, Blob>();
  let oops: MockOops[] = [];

  function seedOops(): MockOops[] {
    const household = mockHouseholdByLabel(MOCK_DEMO_RECHECK.label);
    if (!household) throw new Error(`mockData has no household ${MOCK_DEMO_RECHECK.label}`);
    return [{
      id: mockUuid(`oops:demo:${MOCK_DEMO_RECHECK.label}`),
      householdId: household.id,
      reason: MOCK_DEMO_RECHECK.reason,
      status: "recheck_due",
      nextPassDate: manilaToday(),
      checkId: null,
    }];
  }
  oops = seedOops();

  // Every call starts here, so failNext counts every kind of call
  async function begin(context: string): Promise<void> {
    if (failures > 0) {
      failures -= 1;
      throw new ApiError("network", `${context}: mock failNext`);
    }
  }

  async function session(context: string) {
    await begin(context);
    const code = readSession();
    const crew = MOCK_CREWS.find((c) => c.code === code);
    if (!crew) throw new ApiError("session_expired", `${context}: no mock session`);
    const route = MOCK_ROUTES.find((r) => r.crew_id === crew.id);
    if (!route) throw new Error(`mockData has no route for ${crew.code}`);
    return { crew, route };
  }

  function dueRecheck(householdId: string, date: string): MockOops | undefined {
    return oops.find((o) => o.householdId === householdId && o.status === "recheck_due" && o.nextPassDate <= date);
  }

  function lastResult(householdId: string, date: string): CheckResult | null {
    let latest: StoredCheck | null = null;
    for (const c of checks.values()) {
      if (c.household_id === householdId && c.local_date === date && (!latest || c.checked_at > latest.checked_at)) {
        latest = c;
      }
    }
    return latest?.result ?? null;
  }

  return {
    async signIn(code, pin) {
      await begin("signIn");
      const crewCode = code.trim().toUpperCase();
      const crew = MOCK_CREWS.find((c) => c.code === crewCode);
      if (!crew || pin !== MOCK_LOGINS.crewPin) {
        throw new ApiError("bad_credentials", "signIn: mock accepts TRUCK1 or TRUCK2 with PIN 000000");
      }
      writeSession(crew.code);
      return { crewId: crew.id, crewCode: crew.code };
    },

    async signOut() {
      await begin("signOut");
      writeSession(null);
    },

    async getSettings(): Promise<BarangaySettings> {
      await session("getSettings");
      return structuredClone(MOCK_SETTINGS);
    },

    async getCrewRoute(date, force = false): Promise<RouteStopRow[]> {
      const { route } = await session("getCrewRoute");
      const day = parseOrThrow("getCrewRoute date", z.iso.date(), date);
      if (!force && !route.collection_days.includes(isoWeekday(day))) return [];
      return MOCK_ROUTE_STOPS.filter((s) => s.route_id === route.id).map((s) => {
        const h = householdsById.get(s.household_id);
        const purokName = h && purokNameById.get(h.purok_id);
        if (!h || !purokName) throw new Error(`mockData stop points at unknown household ${s.household_id}`);
        const due = dueRecheck(h.id, day);
        const latestRecheck = oops
          .filter((o) => o.householdId === h.id && o.status === "recheck_due")
          .at(-1);
        return {
          route_id: route.id,
          household_id: h.id,
          seq: s.seq,
          label: h.label,
          address_hint: h.address_hint,
          purok_name: purokName,
          is_recheck: due !== undefined,
          recheck_reason: latestRecheck?.reason ?? null,
          last_result: lastResult(h.id, day),
        };
      });
    },

    async pushChecks(rows) {
      const { crew, route } = await session("pushChecks");
      if (rows.length === 0) return;
      const payload = parseOrThrow("pushChecks payload", z.array(CheckInsertSchema), rows);
      // Like the RLS insert policy: the whole batch fails if any row isn't ours to check
      for (const row of payload) {
        const onRoute = MOCK_ROUTE_STOPS.some((s) => s.route_id === row.route_id && s.household_id === row.household_id);
        if (row.crew_id !== crew.id || row.route_id !== route.id || !onRoute) {
          throw new ApiError("forbidden", `pushChecks: row ${row.id} is not on ${crew.code}'s route`);
        }
      }
      for (const row of payload) {
        if (checks.has(row.id)) continue; // ON CONFLICT (id) DO NOTHING
        const localDate = manilaToday(new Date(row.checked_at));
        const due = dueRecheck(row.household_id, localDate);
        checks.set(row.id, { ...row, local_date: localDate, is_recheck: due !== undefined });
        if (due) {
          due.status = row.result === "collected" ? "resolved" : "recheck_failed";
        } else if (row.result === "refused" && row.reason) {
          oops.push({
            id: mockUuid(`oops:${row.id}`),
            householdId: row.household_id,
            reason: row.reason,
            status: "awaiting_reply",
            nextPassDate: localDate,
            checkId: row.id,
          });
        }
      }
    },

    async getSyncReceipts(ids): Promise<SyncReceipt[]> {
      const { crew } = await session("getSyncReceipts");
      return ids.flatMap((id) => {
        const c = checks.get(id);
        if (!c || c.crew_id !== crew.id) return [];
        const tag = oops.find((o) => o.checkId === id);
        // §11.3: refusals report a queued SMS (oops, or recheck_failed for a failed re-check)
        const smsStatus: SmsStatus | null = c.result === "refused" ? "queued" : null;
        return [{ check_id: id, is_recheck: c.is_recheck, oops_id: tag?.id ?? null, sms_status: smsStatus }];
      });
    },

    async getCrewThanks() {
      await session("getCrewThanks");
      return thanks;
    },

    async uploadPhoto(path, blob) {
      const { crew } = await session("uploadPhoto");
      if (!path.startsWith(`${crew.id}/`)) {
        throw new ApiError("forbidden", `uploadPhoto: ${path} is outside this crew's folder`);
      }
      if (blob.type !== "image/jpeg" || blob.size > PHOTO_SIZE_LIMIT) {
        throw new ApiError("server", `uploadPhoto: needs a JPEG of at most ${PHOTO_SIZE_LIMIT} bytes`);
      }
      if (photos.has(path)) throw new ApiError("already_exists", `uploadPhoto: ${path} already exists`);
      photos.set(path, blob);
    },

    async setCheckPhoto(checkId, path) {
      const { crew } = await session("setCheckPhoto");
      // Same silent no-op as the SQL update when any condition fails
      const c = checks.get(checkId);
      if (c && c.crew_id === crew.id && c.photo_path === null && path === photoPath(crew.id, checkId)) {
        c.photo_path = path;
      }
    },

    failNext(n) {
      failures = Math.max(0, Math.floor(n));
    },

    setThanks(count) {
      thanks = Math.max(0, Math.floor(count));
    },

    storedChecks() {
      return [...checks.values()].map((c) => structuredClone(c));
    },

    reset() {
      failures = 0;
      thanks = 0;
      checks = new Map();
      photos = new Map();
      oops = seedOops();
      writeSession(null);
    },
  };
}

export const crewMock = createCrewMock();
