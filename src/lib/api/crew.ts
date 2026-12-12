import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CREW_EMAIL_DOMAIN } from "../../config";
import { getSupabase } from "../supabase";
import {
  BarangaySettingsSchema,
  CheckInsertSchema,
  CrewThanksSchema,
  ProfileSchema,
  RouteStopRowSchema,
  SyncReceiptSchema,
  type BarangaySettings,
  type CheckInsert,
  type RouteStopRow,
  type SyncReceipt,
} from "../types";
import { ApiError, fromAuth, fromPostgrest, fromStorage } from "./errors";

// ARCHITECTURE.md §11.3. Every method throws ApiError on failure.
export interface CrewApi {
  signIn(code: string, pin: string): Promise<{ crewId: string; crewCode: string }>;
  signOut(): Promise<void>;
  getSettings(): Promise<BarangaySettings>; // settings row of my barangay
  getCrewRoute(date: string, force?: boolean): Promise<RouteStopRow[]>; // rpc get_crew_route
  pushChecks(rows: CheckInsert[]): Promise<void>; // upsert, onConflict id, ignoreDuplicates
  getSyncReceipts(ids: string[]): Promise<SyncReceipt[]>; // rpc get_sync_receipts
  getCrewThanks(days?: number): Promise<number>; // rpc get_crew_thanks
  uploadPhoto(path: string, blob: Blob): Promise<void>; // storage check-photos, upsert false
  setCheckPhoto(checkId: string, path: string): Promise<void>; // rpc set_check_photo
}

export const PHOTO_BUCKET = "check-photos";

/** Crew codes become Supabase Auth emails (ARCHITECTURE.md §8.5). */
export function crewEmail(code: string): string {
  return `${code.trim().toLowerCase()}@${CREW_EMAIL_DOMAIN}`;
}

/** Storage path a crew photo must use; set_check_photo rejects any other (§5.6, §7). */
export function photoPath(crewId: string, checkId: string): string {
  return `${crewId}/${checkId}.jpg`;
}

export function parseOrThrow<T>(context: string, schema: z.ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new ApiError("invalid_response", `${context}: ${z.prettifyError(parsed.error)}`, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}

/** Supabase implementation; thin calls matching ARCHITECTURE.md §5.6 exactly. */
export function createCrewApi(client: () => SupabaseClient = getSupabase): CrewApi {
  // The session lives in localStorage, so this works offline; a missing one means sign in again
  async function requireSession(context: string): Promise<SupabaseClient> {
    const db = client();
    const { data, error } = await db.auth.getSession();
    if (error) throw fromAuth(context, error);
    if (!data.session) throw new ApiError("session_expired", `${context}: no session`);
    return db;
  }

  return {
    async signIn(code, pin) {
      const db = client();
      const { data, error } = await db.auth.signInWithPassword({ email: crewEmail(code), password: pin });
      if (error) throw fromAuth("signIn", error);

      const res = await db.from("profiles").select("*").eq("user_id", data.user.id).maybeSingle();
      if (res.error) throw fromPostgrest("signIn profile", res.error, res.status);
      const profile = parseOrThrow("signIn profile", ProfileSchema.nullable(), res.data);
      if (!profile || profile.role !== "crew" || !profile.crew_id) {
        await db.auth.signOut();
        throw new ApiError("forbidden", "signIn: this account is not a crew account");
      }
      return { crewId: profile.crew_id, crewCode: code.trim().toUpperCase() };
    },

    async signOut() {
      // "local" clears this phone's session even with no signal
      const { error } = await client().auth.signOut({ scope: "local" });
      if (error) throw fromAuth("signOut", error);
    },

    async getSettings() {
      const db = await requireSession("getSettings");
      // RLS returns only my barangay's row
      const res = await db.from("settings").select("*").single();
      if (res.error) throw fromPostgrest("getSettings", res.error, res.status);
      return parseOrThrow("getSettings", BarangaySettingsSchema, res.data);
    },

    async getCrewRoute(date, force = false) {
      const db = await requireSession("getCrewRoute");
      const res = await db.rpc("get_crew_route", { p_date: date, p_force: force });
      if (res.error) throw fromPostgrest("getCrewRoute", res.error, res.status);
      return parseOrThrow("getCrewRoute", z.array(RouteStopRowSchema), res.data);
    },

    async pushChecks(rows) {
      if (rows.length === 0) return;
      const payload = parseOrThrow("pushChecks payload", z.array(CheckInsertSchema), rows);
      const db = await requireSession("pushChecks");
      // INSERT ... ON CONFLICT (id) DO NOTHING, so a re-sent batch is harmless
      const res = await db.from("checks").upsert(payload, { onConflict: "id", ignoreDuplicates: true });
      if (res.error) throw fromPostgrest("pushChecks", res.error, res.status);
    },

    async getSyncReceipts(ids) {
      if (ids.length === 0) return [];
      const db = await requireSession("getSyncReceipts");
      const res = await db.rpc("get_sync_receipts", { p_ids: ids });
      if (res.error) throw fromPostgrest("getSyncReceipts", res.error, res.status);
      return parseOrThrow("getSyncReceipts", z.array(SyncReceiptSchema), res.data);
    },

    async getCrewThanks(days = 7) {
      const db = await requireSession("getCrewThanks");
      const res = await db.rpc("get_crew_thanks", { p_days: days });
      if (res.error) throw fromPostgrest("getCrewThanks", res.error, res.status);
      return parseOrThrow("getCrewThanks", CrewThanksSchema, res.data);
    },

    async uploadPhoto(path, blob) {
      const db = await requireSession("uploadPhoto");
      const { error } = await db.storage
        .from(PHOTO_BUCKET)
        .upload(path, blob, { upsert: false, contentType: "image/jpeg" });
      if (error) throw fromStorage("uploadPhoto", error);
    },

    async setCheckPhoto(checkId, path) {
      const db = await requireSession("setCheckPhoto");
      const res = await db.rpc("set_check_photo", { p_check_id: checkId, p_path: path });
      if (res.error) throw fromPostgrest("setCheckPhoto", res.error, res.status);
    },
  };
}
