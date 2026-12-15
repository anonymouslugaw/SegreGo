import { useLiveQuery } from "dexie-react-hooks";
import { z } from "zod";
import { db } from "../crew/db";
import type { StringKey } from "../crew/strings";
import { resetRouteState, resetSyncState, resumeSyncAfterLogin, resumeSyncWork, stopSyncWork } from "../crew/sync";
import { crewApi, isApiError } from "./api";
import { BarangaySettingsSchema } from "./types";

// Crew sign-in helpers (ARCHITECTURE.md §3, §8.1). Who is signed in lives in Dexie meta,
// so the app knows its crew with no signal; the Supabase session itself is checked by sync.

const CrewProfileSchema = z.object({
  crewId: z.string().min(1),
  crewCode: z.string().min(1),
  deviceId: z.string().min(1),
});
export type CrewProfile = z.infer<typeof CrewProfileSchema>;

export const PIN_LENGTH = 6;

export async function signInCrew(code: string, pin: string): Promise<CrewProfile> {
  const { crewId, crewCode } = await crewApi.signIn(code, pin);
  // Cached now, while there is signal: the reason sheet and bag rule must work offline (§8.2)
  const settings = BarangaySettingsSchema.parse(await crewApi.getSettings());
  const stored = await db.meta.get("deviceId");
  const deviceId = typeof stored?.value === "string" ? stored.value : crypto.randomUUID();
  await db.meta.bulkPut([
    { key: "crewId", value: crewId },
    { key: "crewCode", value: crewCode },
    { key: "deviceId", value: deviceId },
    { key: "settings", value: settings },
  ]);
  resumeSyncAfterLogin();
  return { crewId, crewCode, deviceId };
}

export async function readProfile(): Promise<CrewProfile | null> {
  const [crewId, crewCode, deviceId] = await db.meta.bulkGet(["crewId", "crewCode", "deviceId"]);
  const parsed = CrewProfileSchema.safeParse({
    crewId: crewId?.value,
    crewCode: crewCode?.value,
    deviceId: deviceId?.value,
  });
  return parsed.success ? parsed.data : null;
}

/** undefined while Dexie is loading, null when signed out. Updates live when meta changes. */
export function useProfile(): CrewProfile | null | undefined {
  return useLiveQuery(readProfile, []);
}

/** Checks on this phone that the server doesn't have yet. */
export function countUnsynced(): Promise<number> {
  return db.outbox.where("status").notEqual("synced").count();
}

export function useUnsyncedCount(): number | undefined {
  return useLiveQuery(countUnsynced, []);
}

// Team decision (E2 P3): logout wipes this phone's database, but never while checks are
// still waiting to sync, because that would silently lose real refusals.
// Running sync work is stopped first, so nothing writes after the wipe (E5 logout race).
export async function logoutCrew(): Promise<void> {
  await stopSyncWork();
  try {
    // Counted after the work stopped, so a check logged meanwhile is not missed
    const unsynced = await countUnsynced();
    if (unsynced > 0) throw new Error(`logoutCrew: ${unsynced} unsynced checks would be lost`);
    await crewApi.signOut();
  } catch (error) {
    // No logout after all: the crew stays signed in and sync carries on
    resumeSyncWork();
    throw error;
  }
  await db.transaction("rw", db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
  resetRouteState();
  resetSyncState();
}

// Team decision (E2 P2): only the two PRD §9 login strings are shown. A non-crew account
// reads as a wrong PIN; any other failure reads as "no signal" so the crew simply retries.
export function loginErrorKey(error: unknown): Extract<StringKey, "login.wrongPin" | "login.offline"> {
  if (isApiError(error, "bad_credentials") || isApiError(error, "forbidden")) return "login.wrongPin";
  return "login.offline";
}
