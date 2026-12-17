import Dexie, { type Table } from "dexie";
import type { ApiErrorKind } from "../lib/api/errors";
import type { ReasonCode } from "../lib/types";

// Cached copy of get_crew_route(); localResult is what this phone recorded today.
export interface RouteStop {
  householdId: string;
  routeId: string;
  seq: number;
  label: string;
  addressHint: string | null;
  purokName: string;
  isRecheck: boolean;
  recheckReason: ReasonCode | null;
  localResult: "collected" | "refused" | null;
}

export interface OutboxCheck {
  id: string; // crypto.randomUUID(), so a re-sent check is a no-op on the server
  householdId: string;
  routeId: string;
  crewId: string;
  checkedAt: string; // ISO string
  result: "collected" | "refused";
  reason: ReasonCode | null;
  hasPhoto: boolean;
  photoPath: string | null;
  status: "pending" | "synced" | "error";
  attempts: number;
  lastError: string | null;
  createdAt: number;
}

export interface PhotoBlob {
  checkId: string;
  blob: Blob;
}

export interface SyncLogEntry {
  logId?: number;
  at: number;
  type: "queued" | "synced" | "photo" | "error" | "receipt";
  checkId?: string;
  message: string; // for errors: developer detail, never shown to crews as-is
  // Error entries only, so the Sync log can say what went wrong in Filipino (team decision,
  // E6 P1). Not indexed, so no schema bump; entries without it read as a server problem.
  kind?: ApiErrorKind;
}

// Keys: routeDate, crewId, crewCode, deviceId, settings
export interface Meta {
  key: string;
  value: unknown;
}

export class CrewDB extends Dexie {
  route!: Table<RouteStop, string>;
  outbox!: Table<OutboxCheck, string>;
  photos!: Table<PhotoBlob, string>;
  syncLog!: Table<SyncLogEntry, number>;
  meta!: Table<Meta, string>;

  constructor() {
    super("crewdb");
    this.version(1).stores({
      route: "householdId, seq",
      outbox: "id, status, createdAt",
      photos: "checkId",
      syncLog: "++logId, at, type",
      meta: "key",
    });
  }
}

export const db = new CrewDB();
