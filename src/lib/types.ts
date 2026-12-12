import { z } from "zod";

// Mirrors ARCHITECTURE.md §4 (tables, enums), §5.6 (crew RPCs) and §5.8 (views).
// Field names stay snake_case, exactly as PostgREST returns them; parse every response
// with these schemas at the API boundary (RULES.md §8.1). Change them only together with
// ARCHITECTURE.md (BUILD_PLAN.md §7).

// Timestamps arrive as ISO strings whose precision and offset format vary by source,
// so they are checked as strings; dates are Manila calendar dates ("YYYY-MM-DD").
const timestamp = z.string();
const localDate = z.iso.date();
// Real numbers match ^\+639\d{9}$, but mock data carries already-masked numbers (§11.3)
const phone = z.string();

// ---------- Enums ----------

export const AppRoleSchema = z.enum(["crew", "coordinator", "admin"]);
export type AppRole = z.infer<typeof AppRoleSchema>;

export const LangCodeSchema = z.enum(["fil", "en"]);
export type LangCode = z.infer<typeof LangCodeSchema>;

export const CheckResultSchema = z.enum(["collected", "refused"]);
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const ReasonCodeSchema = z.enum(["HALO", "KULAY", "BENTA", "PANGANIB", "MATULIS"]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

export const OopsStatusSchema = z.enum([
  "awaiting_reply", "recheck_due", "disputed", "resolved", "recheck_failed", "overturned", "expired",
]);
export type OopsStatus = z.infer<typeof OopsStatusSchema>;

export const DisputeStatusSchema = z.enum(["pending", "upheld", "overturned"]);
export type DisputeStatus = z.infer<typeof DisputeStatusSchema>;

export const SmsKindSchema = z.enum([
  "oops", "ayos_ack", "ayos_denied", "mali_ack", "dispute_upheld", "dispute_overturned",
  "recheck_failed", "nudge", "scoreboard", "help", "stop_ack", "start_ack", "score_ack",
]);
export type SmsKind = z.infer<typeof SmsKindSchema>;

export const SmsStatusSchema = z.enum([
  "queued", "sending", "sent_to_gateway", "sent", "delivered", "failed", "blocked_allowlist",
]);
export type SmsStatus = z.infer<typeof SmsStatusSchema>;

export const BagColorSchema = z.enum(["black", "white", "green"]);
export type BagColor = z.infer<typeof BagColorSchema>;

export const DisputeTimeoutActionSchema = z.enum(["overturn", "uphold", "none"]);
export type DisputeTimeoutAction = z.infer<typeof DisputeTimeoutActionSchema>;

export const StrikeKindSchema = z.enum(["refusal", "failed_recheck"]);
export type StrikeKind = z.infer<typeof StrikeKindSchema>;

// ---------- Tables ----------

export const BarangaySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
  sms_signature: z.string().max(14),
  created_at: timestamp,
});
export type Barangay = z.infer<typeof BarangaySchema>;

export const BarangaySettingsSchema = z
  .object({
    barangay_id: z.uuid(),
    second_chances_per_month: z.int().min(0).max(4),
    refusal_strike_points: z.int().min(0).max(5),
    failed_recheck_strike_points: z.int().min(0).max(5),
    dispute_hours: z.int().min(1).max(168),
    dispute_timeout_action: DisputeTimeoutActionSchema,
    nudge_top_share: z.number().min(0).max(1),
    nudge_min_score: z.number().min(0).max(1),
    nudge_cooldown_days: z.int().min(1).max(30),
    scoreboard_monthly_all: z.boolean(),
    wet_bag_color: BagColorSchema,
    dry_bag_color: BagColorSchema,
    enabled_reasons: z.array(ReasonCodeSchema),
    updated_at: timestamp,
  })
  .refine((s) => s.wet_bag_color !== s.dry_bag_color, {
    message: "Wet and dry bag colors must differ",
    path: ["dry_bag_color"],
  });
export type BarangaySettings = z.infer<typeof BarangaySettingsSchema>;

export const PurokSchema = z.object({
  id: z.uuid(),
  barangay_id: z.uuid(),
  name: z.string().max(12),
  leader_name: z.string().nullable(),
  leader_phone: phone.nullable(),
  sort_order: z.int(),
});
export type Purok = z.infer<typeof PurokSchema>;

export const HouseholdSchema = z.object({
  id: z.uuid(),
  barangay_id: z.uuid(),
  purok_id: z.uuid(),
  label: z.string(),
  address_hint: z.string().nullable(),
  phone: phone.nullable(),
  language: LangCodeSchema,
  consent_at: timestamp.nullable(),
  consent_source: z.string().nullable(),
  sms_opt_out: z.boolean(),
  scoreboard_opt_in: z.boolean(),
  created_at: timestamp,
});
export type Household = z.infer<typeof HouseholdSchema>;

export const CrewSchema = z.object({
  id: z.uuid(),
  barangay_id: z.uuid(),
  code: z.string().regex(/^[A-Z0-9]{3,12}$/),
  name: z.string(),
  created_at: timestamp,
});
export type Crew = z.infer<typeof CrewSchema>;

export const ProfileSchema = z.object({
  user_id: z.uuid(),
  role: AppRoleSchema,
  barangay_id: z.uuid(),
  crew_id: z.uuid().nullable(),
  display_name: z.string(),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const RouteSchema = z.object({
  id: z.uuid(),
  barangay_id: z.uuid(),
  crew_id: z.uuid(),
  name: z.string(),
  // ISO weekday: 1 = Monday ... 7 = Sunday
  collection_days: z.array(z.int().min(1).max(7)).min(1),
});
export type Route = z.infer<typeof RouteSchema>;

// Table route_stops. Named "Link" because RouteStopRow is the get_crew_route result.
export const RouteStopLinkSchema = z.object({
  route_id: z.uuid(),
  household_id: z.uuid(),
  seq: z.int(),
});
export type RouteStopLink = z.infer<typeof RouteStopLinkSchema>;

const reasonMatchesResult = (c: { result: CheckResult; reason: ReasonCode | null }) =>
  (c.result === "refused") === (c.reason !== null);
const reasonMatchesResultError = {
  message: "A refusal needs a reason, and a collection must not have one",
  path: ["reason"],
};

export const CheckSchema = z
  .object({
    id: z.uuid(),
    barangay_id: z.uuid(),
    household_id: z.uuid(),
    crew_id: z.uuid(),
    route_id: z.uuid(),
    checked_at: timestamp,
    local_date: localDate,
    result: CheckResultSchema,
    reason: ReasonCodeSchema.nullable(),
    photo_path: z.string().nullable(),
    is_recheck: z.boolean(),
    device_id: z.string().nullable(),
    synced_at: timestamp,
  })
  .refine(reasonMatchesResult, reasonMatchesResultError);
export type Check = z.infer<typeof CheckSchema>;

// What the phone sends (§8.3); the server fills barangay_id, local_date, is_recheck and synced_at
export const CheckInsertSchema = z
  .object({
    id: z.uuid(),
    household_id: z.uuid(),
    crew_id: z.uuid(),
    route_id: z.uuid(),
    checked_at: timestamp,
    result: CheckResultSchema,
    reason: ReasonCodeSchema.nullable(),
    photo_path: z.string().nullable(),
    device_id: z.string().nullable(),
  })
  .refine(reasonMatchesResult, reasonMatchesResultError);
export type CheckInsert = z.infer<typeof CheckInsertSchema>;

export const OopsSchema = z.object({
  id: z.uuid(),
  check_id: z.uuid(),
  household_id: z.uuid(),
  barangay_id: z.uuid(),
  reason: ReasonCodeSchema,
  status: OopsStatusSchema,
  refused_on: localDate,
  next_pass_date: localDate,
  ayos_at: timestamp.nullable(),
  mali_at: timestamp.nullable(),
  resolved_at: timestamp.nullable(),
  closing_check_id: z.uuid().nullable(),
  created_at: timestamp,
});
export type Oops = z.infer<typeof OopsSchema>;

export const DisputeSchema = z.object({
  id: z.uuid(),
  oops_id: z.uuid(),
  household_id: z.uuid(),
  barangay_id: z.uuid(),
  status: DisputeStatusSchema,
  opened_at: timestamp,
  due_at: timestamp,
  decided_at: timestamp.nullable(),
  decided_by: z.uuid().nullable(),
  auto_decided: z.boolean(),
  note: z.string().nullable(),
});
export type Dispute = z.infer<typeof DisputeSchema>;

export const StrikeSchema = z.object({
  id: z.uuid(),
  household_id: z.uuid(),
  oops_id: z.uuid(),
  points: z.int(),
  kind: StrikeKindSchema,
  created_at: timestamp,
});
export type Strike = z.infer<typeof StrikeSchema>;

export const SmsTemplateSchema = z.object({
  kind: SmsKindSchema,
  language: LangCodeSchema,
  body: z.string(),
});
export type SmsTemplate = z.infer<typeof SmsTemplateSchema>;

export const ReasonPhraseSchema = z
  .object({
    reason: ReasonCodeSchema,
    language: LangCodeSchema,
    sms_phrase: z.string(),
    crew_label: z.string(),
  })
  .refine((p) => p.sms_phrase.length <= (p.language === "fil" ? 27 : 28), {
    message: "SMS phrase too long (fil 27, en 28 characters)",
    path: ["sms_phrase"],
  });
export type ReasonPhrase = z.infer<typeof ReasonPhraseSchema>;

export const SmsOutboxSchema = z.object({
  id: z.uuid(),
  barangay_id: z.uuid(),
  household_id: z.uuid().nullable(),
  to_phone: phone,
  kind: SmsKindSchema,
  body: z.string().max(160),
  dedupe_key: z.string(),
  status: SmsStatusSchema,
  attempts: z.int(),
  last_error: z.string().nullable(),
  gateway_message_id: z.string().nullable(),
  created_at: timestamp,
  claimed_at: timestamp.nullable(),
  sent_at: timestamp.nullable(),
  delivered_at: timestamp.nullable(),
});
export type SmsOutbox = z.infer<typeof SmsOutboxSchema>;

export const SmsInboundSchema = z.object({
  id: z.uuid(),
  gateway_message_id: z.string(),
  from_phone: phone,
  body: z.string(),
  received_at: timestamp,
  barangay_id: z.uuid().nullable(),
  household_id: z.uuid().nullable(),
  keyword: z.string().nullable(),
  result: z.string().nullable(),
  handled_at: timestamp.nullable(),
  created_at: timestamp,
});
export type SmsInbound = z.infer<typeof SmsInboundSchema>;

export const ThanksSchema = z.object({
  id: z.uuid(),
  inbound_id: z.uuid(),
  household_id: z.uuid(),
  crew_id: z.uuid(),
  created_at: timestamp,
});
export type Thanks = z.infer<typeof ThanksSchema>;

export const AppErrorSchema = z.object({
  id: z.int(),
  at: timestamp,
  context: z.string(),
  message: z.string(),
});
export type AppError = z.infer<typeof AppErrorSchema>;

// ---------- Crew RPC results (§5.6) ----------

export const RouteStopRowSchema = z.object({
  route_id: z.uuid(),
  household_id: z.uuid(),
  seq: z.int(),
  label: z.string(),
  address_hint: z.string().nullable(),
  purok_name: z.string(),
  is_recheck: z.boolean(),
  recheck_reason: ReasonCodeSchema.nullable(),
  last_result: CheckResultSchema.nullable(),
});
export type RouteStopRow = z.infer<typeof RouteStopRowSchema>;

export const SyncReceiptSchema = z.object({
  check_id: z.uuid(),
  is_recheck: z.boolean(),
  oops_id: z.uuid().nullable(),
  sms_status: SmsStatusSchema.nullable(),
});
export type SyncReceipt = z.infer<typeof SyncReceiptSchema>;

// get_crew_thanks returns a bare int; set_check_photo returns void
export const CrewThanksSchema = z.int().min(0);

// ---------- Views (§5.8) ----------

export const RiskScoreRowSchema = z.object({
  household_id: z.uuid(),
  barangay_id: z.uuid(),
  purok_id: z.uuid(),
  refusals_8w: z.int(),
  days_since_last: z.int().nullable(),
  same_reason_twice: z.boolean(),
  top_reason: ReasonCodeSchema.nullable(),
  score: z.number(),
});
export type RiskScoreRow = z.infer<typeof RiskScoreRowSchema>;

export const PurokWeeklyRowSchema = z.object({
  barangay_id: z.uuid(),
  purok_id: z.uuid(),
  purok_name: z.string(),
  week_start: localDate,
  first_pass_checks: z.int(),
  first_pass_refusals: z.int(),
  refusal_rate_pct: z.number().nullable(),
});
export type PurokWeeklyRow = z.infer<typeof PurokWeeklyRowSchema>;

export const ResolutionWeeklyRowSchema = z.object({
  barangay_id: z.uuid(),
  week_start: localDate,
  tags: z.int(),
  resolved: z.int(),
  closed: z.int(),
  still_open: z.int(),
  resolution_rate_pct: z.number().nullable(),
});
export type ResolutionWeeklyRow = z.infer<typeof ResolutionWeeklyRowSchema>;
