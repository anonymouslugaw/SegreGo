import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isoWeekday, manilaToday } from "../dates";
import { maskPhone, normalizePhone } from "../phone";
import { getSupabase } from "../supabase";
import {
  BarangaySettingsSchema,
  DisputeStatusSchema,
  LangCodeSchema,
  ProfileSchema,
  PurokWeeklyRowSchema,
  ReasonCodeSchema,
  ResolutionWeeklyRowSchema,
  RiskScoreRowSchema,
  SmsKindSchema,
  SmsStatusSchema,
  type BarangaySettings,
  type PurokWeeklyRow,
  type ReasonCode,
  type ResolutionWeeklyRow,
} from "../types";
import { PHOTO_BUCKET, parseOrThrow } from "./crew";
import { ApiError, fromAuth, fromPostgrest, fromStorage } from "./errors";

// Dashboard API (ARCHITECTURE.md §11.3). Every method throws ApiError on failure.
// Shapes used only by the dashboard live here; table and view types live in ../types.ts.
// Field names stay snake_case like the rest of the API layer.

export interface AdminApi {
  signIn(email: string, password: string): Promise<{ role: "coordinator" | "admin" }>;
  signOut(): Promise<void>;
  // Who is signed in after a page reload; null when nobody is, or the account isn't a coordinator
  getMyRole(): Promise<"coordinator" | "admin" | null>;
  getPurokWeekly(weeks: number): Promise<PurokWeeklyRow[]>; // view purok_weekly
  getResolutionWeekly(weeks: number): Promise<ResolutionWeeklyRow[]>; // view resolution_weekly
  getRefusalsByReason(fromDate: string): Promise<{ reason: ReasonCode; count: number }[]>;
  getKpis(): Promise<OverviewKpis>; // counts from oops, disputes, sms_outbox, households
  listDisputes(status: "pending" | "decided"): Promise<DisputeRow[]>;
  decideDispute(id: string, decision: "upheld" | "overturned", note?: string): Promise<void>; // rpc decide_dispute
  getPhotoUrl(path: string): Promise<string>; // signed URL, 60 s
  listHouseholds(query: string, page: number): Promise<HouseholdRow[]>; // joined with risk_scores
  saveHousehold(h: HouseholdInput): Promise<void>;
  listPuroks(): Promise<PurokOption[]>; // for the household form's purok picker, in sort_order
  listSms(direction: "out" | "in", page: number): Promise<SmsLogRow[]>;
  getSettings(): Promise<BarangaySettings>;
  saveSettings(s: BarangaySettings): Promise<void>;
}

// ---------- Dashboard-only shapes ----------

/** The Overview KPI cards (ARCHITECTURE.md §10). "This week" = Manila week starting Monday. */
export const OverviewKpisSchema = z.object({
  // Share of closed tags that were resolved, over the last 4 weeks; null when nothing closed yet
  resolution_rate_4w_pct: z.number().nullable(),
  refusal_rate_this_week_pct: z.number().nullable(),
  refusal_rate_last_week_pct: z.number().nullable(),
  open_disputes: z.int().min(0),
  overdue_disputes: z.int().min(0),
  // "Sent" = handed to the gateway or later (PRD §10: delivered ÷ sent to gateway)
  sms_sent_this_week: z.int().min(0),
  sms_delivered_this_week: z.int().min(0),
  // No consent, opted out, or no phone number
  households_no_sms: z.int().min(0),
});
export type OverviewKpis = z.infer<typeof OverviewKpisSchema>;

/** Who decided a dispute. Coordinators can only read their own profile (§6), so no names. */
export const DecidedBySchema = z.enum(["Auto", "You", "Coordinator"]);
export type DecidedBy = z.infer<typeof DecidedBySchema>;

export const DisputeRowSchema = z.object({
  id: z.uuid(),
  status: DisputeStatusSchema,
  opened_at: z.string(),
  due_at: z.string(),
  decided_at: z.string().nullable(),
  decided_by: DecidedBySchema.nullable(), // null while pending
  note: z.string().nullable(),
  household_label: z.string(),
  purok_name: z.string(),
  reason: ReasonCodeSchema,
  crew_code: z.string(),
  refused_on: z.iso.date(),
  replied_at: z.string().nullable(), // when the resident texted MALI
  photo_path: z.string().nullable(),
});
export type DisputeRow = z.infer<typeof DisputeRowSchema>;

export const HouseholdRowSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  purok_id: z.uuid(),
  purok_name: z.string(),
  address_hint: z.string().nullable(),
  phone_masked: z.string().nullable(), // the dashboard never gets the full number
  language: LangCodeSchema,
  consent_at: z.string().nullable(),
  consent_source: z.string().nullable(),
  sms_opt_out: z.boolean(),
  scoreboard_opt_in: z.boolean(),
  strike_points_month: z.int().min(0),
  risk: RiskScoreRowSchema.pick({
    score: true,
    refusals_8w: true,
    days_since_last: true,
    same_reason_twice: true,
    top_reason: true,
  }).nullable(),
});
export type HouseholdRow = z.infer<typeof HouseholdRowSchema>;

/** The Add / Edit household form. The form makes `id` once (crypto.randomUUID()) so a retry is safe. */
export const HouseholdInputSchema = z
  .object({
    id: z.uuid(),
    label: z.string().trim().min(1, "Label is required"),
    purok_id: z.uuid("Pick a purok"),
    address_hint: z.string().trim().nullable(),
    // undefined = keep the saved number (the form only ever sees it masked); null = remove it
    phone: z
      .string()
      .nullable()
      .optional()
      .refine((p) => p == null || normalizePhone(p) !== null, "Use a PH mobile number like 0917 123 4567"),
    language: LangCodeSchema,
    consent: z.boolean(),
    consent_source: z.string().trim().nullable(),
    sms_opt_out: z.boolean(),
    scoreboard_opt_in: z.boolean(),
  })
  .refine((h) => !h.consent || (h.consent_source ?? "") !== "", {
    message: "Say where consent came from (e.g. paper form)",
    path: ["consent_source"],
  });
export type HouseholdInput = z.infer<typeof HouseholdInputSchema>;

export const PurokOptionSchema = z.object({ id: z.uuid(), name: z.string() });
export type PurokOption = z.infer<typeof PurokOptionSchema>;

export const SmsLogRowSchema = z.discriminatedUnion("direction", [
  z.object({
    direction: z.literal("out"),
    id: z.uuid(),
    at: z.string(),
    phone_masked: z.string().nullable(),
    kind: SmsKindSchema,
    status: SmsStatusSchema,
    dedupe_key: z.string(),
  }),
  z.object({
    direction: z.literal("in"),
    id: z.uuid(),
    at: z.string(),
    phone_masked: z.string().nullable(), // null when the sender isn't a PH mobile number
    keyword: z.string().nullable(),
    result: z.string().nullable(),
  }),
]);
export type SmsLogRow = z.infer<typeof SmsLogRowSchema>;

export const ADMIN_PAGE_SIZE = 50;

// ---------- Manila week helpers (shared with the mock) ----------

/** Adds n days to a "YYYY-MM-DD" date. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week that holds `date`, matching Postgres date_trunc('week', ...). */
export function weekStartOf(date: string): string {
  return addDays(date, 1 - isoWeekday(date));
}

/** Start of a Manila calendar day as a timestamp, for comparing with timestamptz columns. */
function manilaMidnight(date: string): string {
  return `${date}T00:00:00+08:00`;
}

// ---------- Raw row shapes the real queries return ----------

// Embedded rows: PostgREST nests a many-to-one link as an object (or null)
const RawDisputeSchema = z.object({
  id: z.uuid(),
  status: DisputeStatusSchema,
  opened_at: z.string(),
  due_at: z.string(),
  decided_at: z.string().nullable(),
  decided_by: z.uuid().nullable(),
  auto_decided: z.boolean(),
  note: z.string().nullable(),
  household: z.object({ label: z.string(), purok: z.object({ name: z.string() }) }),
  oops: z.object({
    reason: ReasonCodeSchema,
    refused_on: z.iso.date(),
    mali_at: z.string().nullable(),
    check: z.object({ photo_path: z.string().nullable(), crew: z.object({ code: z.string() }) }),
  }),
});

const RawHouseholdSchema = z.object({
  id: z.uuid(),
  label: z.string(),
  purok_id: z.uuid(),
  address_hint: z.string().nullable(),
  phone: z.string().nullable(),
  language: LangCodeSchema,
  consent_at: z.string().nullable(),
  consent_source: z.string().nullable(),
  sms_opt_out: z.boolean(),
  scoreboard_opt_in: z.boolean(),
  purok: z.object({ name: z.string() }),
});

const RawOutboxSchema = z.object({
  id: z.uuid(),
  created_at: z.string(),
  to_phone: z.string(),
  kind: SmsKindSchema,
  status: SmsStatusSchema,
  dedupe_key: z.string(),
});

const RawInboundSchema = z.object({
  id: z.uuid(),
  received_at: z.string(),
  from_phone: z.string(),
  keyword: z.string().nullable(),
  result: z.string().nullable(),
});

const StrikePointsSchema = z.object({ household_id: z.uuid(), points: z.int() });

// One decimal like the views; null when there is nothing to divide by (same as the views' nullif)
export function percent(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((1000 * part) / whole) / 10;
}

/** Supabase implementation; thin calls matching ARCHITECTURE.md §5.5, §5.8 and §10. */
export function createAdminApi(client: () => SupabaseClient = getSupabase): AdminApi {
  // Returns the client and the signed-in user's id; a missing session means sign in again
  async function requireSession(context: string): Promise<{ db: SupabaseClient; userId: string }> {
    const db = client();
    const { data, error } = await db.auth.getSession();
    if (error) throw fromAuth(context, error);
    if (!data.session) throw new ApiError("session_expired", `${context}: no session`);
    return { db, userId: data.session.user.id };
  }

  // A head-only count: no rows come back, just how many match
  async function count(
    context: string,
    query: PromiseLike<{ count: number | null; error: { message: string; code?: string } | null; status: number }>,
  ): Promise<number> {
    const res = await query;
    if (res.error) throw fromPostgrest(context, res.error, res.status);
    return res.count ?? 0;
  }

  async function myProfile(context: string) {
    const { db, userId } = await requireSession(context);
    const res = await db.from("profiles").select("*").eq("user_id", userId).maybeSingle();
    if (res.error) throw fromPostgrest(`${context} profile`, res.error, res.status);
    const profile = parseOrThrow(`${context} profile`, ProfileSchema.nullable(), res.data);
    if (!profile) throw new ApiError("forbidden", `${context}: no profile for this account`);
    return { db, profile };
  }

  return {
    async signIn(email, password) {
      const db = client();
      const { data, error } = await db.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw fromAuth("signIn", error);

      const res = await db.from("profiles").select("*").eq("user_id", data.user.id).maybeSingle();
      if (res.error) throw fromPostgrest("signIn profile", res.error, res.status);
      const profile = parseOrThrow("signIn profile", ProfileSchema.nullable(), res.data);
      if (!profile || (profile.role !== "coordinator" && profile.role !== "admin")) {
        // Don't leave a crew account signed in on the dashboard
        await db.auth.signOut();
        throw new ApiError("forbidden", "signIn: Not a coordinator account");
      }
      return { role: profile.role };
    },

    async signOut() {
      const { error } = await client().auth.signOut({ scope: "local" });
      if (error) throw fromAuth("signOut", error);
    },

    async getMyRole() {
      const db = client();
      const { data, error } = await db.auth.getSession();
      if (error) throw fromAuth("getMyRole", error);
      if (!data.session) return null;
      const res = await db.from("profiles").select("*").eq("user_id", data.session.user.id).maybeSingle();
      if (res.error) throw fromPostgrest("getMyRole profile", res.error, res.status);
      const profile = parseOrThrow("getMyRole profile", ProfileSchema.nullable(), res.data);
      return profile && (profile.role === "coordinator" || profile.role === "admin") ? profile.role : null;
    },

    async getPurokWeekly(weeks) {
      const { db } = await requireSession("getPurokWeekly");
      const from = addDays(weekStartOf(manilaToday()), -7 * (weeks - 1));
      // RLS on the view's tables keeps this to my barangay
      const res = await db
        .from("purok_weekly")
        .select("*")
        .gte("week_start", from)
        .order("week_start")
        .order("purok_name");
      if (res.error) throw fromPostgrest("getPurokWeekly", res.error, res.status);
      return parseOrThrow("getPurokWeekly", z.array(PurokWeeklyRowSchema), res.data);
    },

    async getResolutionWeekly(weeks) {
      const { db } = await requireSession("getResolutionWeekly");
      const from = addDays(weekStartOf(manilaToday()), -7 * (weeks - 1));
      const res = await db.from("resolution_weekly").select("*").gte("week_start", from).order("week_start");
      if (res.error) throw fromPostgrest("getResolutionWeekly", res.error, res.status);
      return parseOrThrow("getResolutionWeekly", z.array(ResolutionWeeklyRowSchema), res.data);
    },

    async getRefusalsByReason(fromDate) {
      const { db } = await requireSession("getRefusalsByReason");
      // Same rows purok_weekly counts as first-pass refusals, so the totals match
      const reasons = ReasonCodeSchema.options;
      const counts = await Promise.all(
        reasons.map((reason) =>
          count(
            `getRefusalsByReason ${reason}`,
            db
              .from("checks")
              .select("id", { count: "exact", head: true })
              .eq("result", "refused")
              .eq("is_recheck", false)
              .eq("reason", reason)
              .gte("local_date", fromDate),
          ),
        ),
      );
      return reasons.map((reason, i) => ({ reason, count: counts[i] ?? 0 }));
    },

    async getKpis() {
      const { db } = await requireSession("getKpis");
      const thisWeek = weekStartOf(manilaToday());
      const lastWeek = addDays(thisWeek, -7);
      const weekStartTs = manilaMidnight(thisWeek);

      const [resolution, purok, open, overdue, sent, delivered, noSms] = await Promise.all([
        db.from("resolution_weekly").select("*").gte("week_start", addDays(thisWeek, -21)),
        db.from("purok_weekly").select("*").gte("week_start", lastWeek),
        count("getKpis open", db.from("disputes").select("id", { count: "exact", head: true }).eq("status", "pending")),
        count(
          "getKpis overdue",
          db
            .from("disputes")
            .select("id", { count: "exact", head: true })
            .eq("status", "pending")
            .lt("due_at", new Date().toISOString()),
        ),
        count(
          "getKpis sent",
          db
            .from("sms_outbox")
            .select("id", { count: "exact", head: true })
            .in("status", ["sent_to_gateway", "sent", "delivered"])
            .gte("created_at", weekStartTs),
        ),
        count(
          "getKpis delivered",
          db
            .from("sms_outbox")
            .select("id", { count: "exact", head: true })
            .eq("status", "delivered")
            .gte("created_at", weekStartTs),
        ),
        count(
          "getKpis no sms",
          db
            .from("households")
            .select("id", { count: "exact", head: true })
            .or("consent_at.is.null,sms_opt_out.is.true,phone.is.null"),
        ),
      ]);
      if (resolution.error) throw fromPostgrest("getKpis resolution", resolution.error, resolution.status);
      if (purok.error) throw fromPostgrest("getKpis purok", purok.error, purok.status);
      const resRows = parseOrThrow("getKpis resolution", z.array(ResolutionWeeklyRowSchema), resolution.data);
      const purokRows = parseOrThrow("getKpis purok", z.array(PurokWeeklyRowSchema), purok.data);

      const sum = (rows: PurokWeeklyRow[], week: string, key: "first_pass_checks" | "first_pass_refusals") =>
        rows.filter((r) => r.week_start === week).reduce((n, r) => n + r[key], 0);

      return parseOrThrow("getKpis", OverviewKpisSchema, {
        resolution_rate_4w_pct: percent(
          resRows.reduce((n, r) => n + r.resolved, 0),
          resRows.reduce((n, r) => n + r.closed, 0),
        ),
        refusal_rate_this_week_pct: percent(
          sum(purokRows, thisWeek, "first_pass_refusals"),
          sum(purokRows, thisWeek, "first_pass_checks"),
        ),
        refusal_rate_last_week_pct: percent(
          sum(purokRows, lastWeek, "first_pass_refusals"),
          sum(purokRows, lastWeek, "first_pass_checks"),
        ),
        open_disputes: open,
        overdue_disputes: overdue,
        sms_sent_this_week: sent,
        sms_delivered_this_week: delivered,
        households_no_sms: noSms,
      });
    },

    async listDisputes(status) {
      const { db, userId } = await requireSession("listDisputes");
      // oops has two links to checks (check_id, closing_check_id): name the one we mean
      let query = db.from("disputes").select(
        "id, status, opened_at, due_at, decided_at, decided_by, auto_decided, note," +
          " household:households(label, purok:puroks(name))," +
          " oops(reason, refused_on, mali_at, check:checks!oops_check_id_fkey(photo_path, crew:crews(code)))",
      );
      query =
        status === "pending"
          ? query.eq("status", "pending").order("due_at")
          : query.neq("status", "pending").order("decided_at", { ascending: false }).limit(100);
      const res = await query;
      if (res.error) throw fromPostgrest("listDisputes", res.error, res.status);
      const raw = parseOrThrow("listDisputes", z.array(RawDisputeSchema), res.data);

      return raw.map(
        (d): DisputeRow => ({
          id: d.id,
          status: d.status,
          opened_at: d.opened_at,
          due_at: d.due_at,
          decided_at: d.decided_at,
          decided_by:
            d.status === "pending" ? null : d.auto_decided ? "Auto" : d.decided_by === userId ? "You" : "Coordinator",
          note: d.note,
          household_label: d.household.label,
          purok_name: d.household.purok.name,
          reason: d.oops.reason,
          crew_code: d.oops.check.crew.code,
          refused_on: d.oops.refused_on,
          replied_at: d.oops.mali_at,
          photo_path: d.oops.check.photo_path,
        }),
      );
    },

    async decideDispute(id, decision, note) {
      const { db } = await requireSession("decideDispute");
      const trimmed = note?.trim();
      // The server checks the caller is a coordinator; deciding twice does nothing (§5.5)
      const res = await db.rpc("decide_dispute", {
        p_dispute_id: id,
        p_decision: decision,
        p_note: trimmed ? trimmed : null,
      });
      if (res.error) throw fromPostgrest("decideDispute", res.error, res.status);
    },

    async getPhotoUrl(path) {
      const { db } = await requireSession("getPhotoUrl");
      const { data, error } = await db.storage.from(PHOTO_BUCKET).createSignedUrl(path, 60);
      if (error) throw fromStorage("getPhotoUrl", error);
      return data.signedUrl;
    },

    async listHouseholds(query, page) {
      const { db } = await requireSession("listHouseholds");
      const from = page * ADMIN_PAGE_SIZE;
      let q = db
        .from("households")
        .select(
          "id, label, purok_id, address_hint, phone, language, consent_at, consent_source," +
            " sms_opt_out, scoreboard_opt_in, purok:puroks(name)",
        )
        .order("label")
        .range(from, from + ADMIN_PAGE_SIZE - 1);
      if (query.trim()) q = q.ilike("label", `%${query.trim()}%`);
      const res = await q;
      if (res.error) throw fromPostgrest("listHouseholds", res.error, res.status);
      const rows = parseOrThrow("listHouseholds", z.array(RawHouseholdSchema), res.data);
      if (rows.length === 0) return [];

      const ids = rows.map((r) => r.id);
      const monthStart = manilaMidnight(`${manilaToday().slice(0, 8)}01`);
      // Views and the strikes ledger have no link PostgREST can embed, so fetch them separately
      const [risk, strikes] = await Promise.all([
        db.from("risk_scores").select("*").in("household_id", ids),
        db.from("strikes").select("household_id, points").in("household_id", ids).gte("created_at", monthStart),
      ]);
      if (risk.error) throw fromPostgrest("listHouseholds risk", risk.error, risk.status);
      if (strikes.error) throw fromPostgrest("listHouseholds strikes", strikes.error, strikes.status);
      const riskRows = parseOrThrow("listHouseholds risk", z.array(RiskScoreRowSchema), risk.data);
      const strikeRows = parseOrThrow("listHouseholds strikes", z.array(StrikePointsSchema), strikes.data);

      const riskById = new Map(riskRows.map((r) => [r.household_id, r]));
      const pointsById = new Map<string, number>();
      for (const s of strikeRows) pointsById.set(s.household_id, (pointsById.get(s.household_id) ?? 0) + s.points);

      return rows.map((r): HouseholdRow => {
        const rk = riskById.get(r.id);
        return {
          id: r.id,
          label: r.label,
          purok_id: r.purok_id,
          purok_name: r.purok.name,
          address_hint: r.address_hint,
          phone_masked: maskPhone(r.phone),
          language: r.language,
          consent_at: r.consent_at,
          consent_source: r.consent_source,
          sms_opt_out: r.sms_opt_out,
          scoreboard_opt_in: r.scoreboard_opt_in,
          strike_points_month: pointsById.get(r.id) ?? 0,
          risk: rk
            ? {
              score: rk.score,
              refusals_8w: rk.refusals_8w,
              days_since_last: rk.days_since_last,
              same_reason_twice: rk.same_reason_twice,
              top_reason: rk.top_reason,
            }
            : null,
        };
      });
    },

    async saveHousehold(h) {
      const input = parseOrThrow("saveHousehold input", HouseholdInputSchema, h);
      const { db, profile } = await myProfile("saveHousehold");

      // Keep the first consent time when consent was already given; clear it when withdrawn
      const existing = await db.from("households").select("consent_at").eq("id", input.id).maybeSingle();
      if (existing.error) throw fromPostgrest("saveHousehold existing", existing.error, existing.status);
      const saved = parseOrThrow(
        "saveHousehold existing",
        z.object({ consent_at: z.string().nullable() }).nullable(),
        existing.data,
      );
      const consentAt = input.consent ? (saved?.consent_at ?? new Date().toISOString()) : null;

      const row: Record<string, unknown> = {
        id: input.id,
        barangay_id: profile.barangay_id,
        purok_id: input.purok_id,
        label: input.label,
        address_hint: input.address_hint || null,
        language: input.language,
        consent_at: consentAt,
        consent_source: input.consent ? input.consent_source : null,
        sms_opt_out: input.sms_opt_out,
        scoreboard_opt_in: input.scoreboard_opt_in,
      };
      if (input.phone !== undefined) row.phone = input.phone === null ? null : normalizePhone(input.phone);

      // Same id twice updates the same row, so a retried save can't make a duplicate
      const res = await db.from("households").upsert(row, { onConflict: "id" });
      if (res.error) {
        if (res.error.code === "23505") {
          throw new ApiError("already_exists", `saveHousehold: label ${input.label} is already used`, {
            cause: res.error,
          });
        }
        throw fromPostgrest("saveHousehold", res.error, res.status);
      }
    },

    async listPuroks() {
      const { db } = await requireSession("listPuroks");
      // RLS (puroks_coord) only returns the coordinator's own barangay
      const res = await db.from("puroks").select("id, name").order("sort_order");
      if (res.error) throw fromPostgrest("listPuroks", res.error, res.status);
      return parseOrThrow("listPuroks", z.array(PurokOptionSchema), res.data);
    },

    async listSms(direction, page) {
      const { db } = await requireSession("listSms");
      const from = page * ADMIN_PAGE_SIZE;
      const to = from + ADMIN_PAGE_SIZE - 1;

      if (direction === "out") {
        const res = await db
          .from("sms_outbox")
          .select("id, created_at, to_phone, kind, status, dedupe_key")
          .order("created_at", { ascending: false })
          .range(from, to);
        if (res.error) throw fromPostgrest("listSms out", res.error, res.status);
        return parseOrThrow("listSms out", z.array(RawOutboxSchema), res.data).map(
          (r): SmsLogRow => ({
            direction: "out",
            id: r.id,
            at: r.created_at,
            phone_masked: maskPhone(r.to_phone),
            kind: r.kind,
            status: r.status,
            dedupe_key: r.dedupe_key,
          }),
        );
      }

      const res = await db
        .from("sms_inbound")
        .select("id, received_at, from_phone, keyword, result")
        .order("received_at", { ascending: false })
        .range(from, to);
      if (res.error) throw fromPostgrest("listSms in", res.error, res.status);
      return parseOrThrow("listSms in", z.array(RawInboundSchema), res.data).map(
        (r): SmsLogRow => ({
          direction: "in",
          id: r.id,
          at: r.received_at,
          phone_masked: maskPhone(r.from_phone),
          keyword: r.keyword,
          result: r.result,
        }),
      );
    },

    async getSettings() {
      const { db } = await requireSession("getSettings");
      // RLS returns only my barangay's row
      const res = await db.from("settings").select("*").single();
      if (res.error) throw fromPostgrest("getSettings", res.error, res.status);
      return parseOrThrow("getSettings", BarangaySettingsSchema, res.data);
    },

    async saveSettings(s) {
      const valid = parseOrThrow("saveSettings input", BarangaySettingsSchema, s);
      const { db } = await requireSession("saveSettings");
      const { barangay_id, ...fields } = valid;
      // No trigger sets updated_at, so set it here
      const res = await db
        .from("settings")
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq("barangay_id", barangay_id)
        .select("barangay_id");
      if (res.error) throw fromPostgrest("saveSettings", res.error, res.status);
      // RLS hides rows instead of failing, so zero rows changed means "not allowed"
      if (!res.data || res.data.length === 0) {
        throw new ApiError("forbidden", "saveSettings: no settings row was updated");
      }
    },
  };
}
