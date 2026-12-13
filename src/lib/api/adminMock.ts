import { manilaToday } from "../dates";
import { maskPhone, normalizePhone } from "../phone";
import {
  BarangaySettingsSchema,
  type BarangaySettings,
  type Household,
  type PurokWeeklyRow,
  type ReasonCode,
  type ResolutionWeeklyRow,
  type SmsKind,
  type SmsStatus,
} from "../types";
import {
  ADMIN_PAGE_SIZE,
  HouseholdInputSchema,
  addDays,
  percent,
  weekStartOf,
  type AdminApi,
  type DecidedBy,
  type DisputeRow,
  type HouseholdRow,
  type OverviewKpis,
  type SmsLogRow,
} from "./admin";
import { crewEmail, parseOrThrow, photoPath } from "./crew";
import { ApiError } from "./errors";
import {
  MOCK_BARANGAY,
  MOCK_CREWS,
  MOCK_HOUSEHOLDS,
  MOCK_LOGINS,
  MOCK_PUROKS,
  MOCK_SEED,
  MOCK_SETTINGS,
  createRng,
  mockUuid,
} from "./mockData";

// In-memory AdminApi (ARCHITECTURE.md §11.3): 4 weeks of made-up weekly numbers, about 10
// disputes (some overdue) and SMS log rows, all fake and shown under the MOCK DATA banner.
// Numbers come from a fixed seed, so every run looks the same for the same day.
// The data is built on first use, so the crew app (which loads this file too) doesn't pay for it.

const SESSION_KEY = "mock-admin-session";
const WEEKS = 4;
const HOUR = 3_600_000;

// Roughly how often each mistake happens in the fake data
const REASON_WEIGHTS: [ReasonCode, number][] = [
  ["HALO", 0.45],
  ["KULAY", 0.25],
  ["BENTA", 0.15],
  ["PANGANIB", 0.1],
  ["MATULIS", 0.05],
];

interface MockWeekly {
  row: PurokWeeklyRow;
  byReason: Record<ReasonCode, number>; // adds up to row.first_pass_refusals
}

interface MockRisk {
  score: number;
  refusals_8w: number;
  days_since_last: number | null;
  same_reason_twice: boolean;
  top_reason: ReasonCode | null;
}

interface MockData {
  weekly: MockWeekly[];
  resolution: ResolutionWeeklyRow[];
  disputes: DisputeRow[];
  households: Map<string, Household>;
  risk: Map<string, MockRisk>;
  strikes: Map<string, number>;
  sms: SmsLogRow[];
  settings: BarangaySettings;
}

function readSession(): string | null {
  return typeof localStorage === "undefined" ? null : localStorage.getItem(SESSION_KEY);
}

function writeSession(value: string | null): void {
  if (typeof localStorage === "undefined") return;
  if (value) localStorage.setItem(SESSION_KEY, value);
  else localStorage.removeItem(SESSION_KEY);
}

function pickReason(rng: () => number): ReasonCode {
  let r = rng();
  for (const [reason, weight] of REASON_WEIGHTS) {
    if (r < weight) return reason;
    r -= weight;
  }
  return "HALO";
}

const NO_RISK: MockRisk = { score: 0, refusals_8w: 0, days_since_last: null, same_reason_twice: false, top_reason: null };

function buildData(): MockData {
  const rng = createRng(MOCK_SEED + 1);
  const now = Date.now();
  const thisWeek = weekStartOf(manilaToday());

  // Weekly refusal numbers per purok: each household is checked twice a week
  const weekly: MockWeekly[] = [];
  const resolution: ResolutionWeeklyRow[] = [];
  for (let w = 0; w < WEEKS; w++) {
    const weekStart = addDays(thisWeek, -7 * (WEEKS - 1 - w));
    let tags = 0;
    for (const p of MOCK_PUROKS) {
      const checks = MOCK_HOUSEHOLDS.filter((h) => h.purok_id === p.id).length * 2;
      const ratePct = Math.max(2, 8 + p.sort_order * 1.5 - w * 1.5 + rng() * 3);
      const refusals = Math.round((checks * ratePct) / 100);
      const byReason: Record<ReasonCode, number> = { HALO: 0, KULAY: 0, BENTA: 0, PANGANIB: 0, MATULIS: 0 };
      for (let i = 0; i < refusals; i++) byReason[pickReason(rng)] += 1;
      tags += refusals;
      weekly.push({
        row: {
          barangay_id: MOCK_BARANGAY.id,
          purok_id: p.id,
          purok_name: p.name,
          week_start: weekStart,
          first_pass_checks: checks,
          first_pass_refusals: refusals,
          refusal_rate_pct: percent(refusals, checks),
        },
        byReason,
      });
    }
    // Older weeks are mostly closed; this week's tags are mostly still open
    const closed = Math.round(tags * (w === WEEKS - 1 ? 0.4 : 0.95));
    const resolved = Math.round(closed * (0.5 + w * 0.06 + rng() * 0.05));
    resolution.push({
      barangay_id: MOCK_BARANGAY.id,
      week_start: weekStart,
      tags,
      resolved,
      closed,
      still_open: tags - closed,
      resolution_rate_pct: percent(resolved, closed),
    });
  }

  // 10 disputes: 7 pending (2 of them overdue), 3 decided (one each: You, Coordinator, Auto)
  const openedHoursAgo = [2, 6, 12, 20, 30, 50, 60, 70, 80, 90];
  const decidedBy: (DecidedBy | null)[] = [null, null, null, null, null, null, null, "You", "Coordinator", "Auto"];
  const disputes = openedHoursAgo.map((hoursAgo, i): DisputeRow => {
    const purokNo = (i % MOCK_PUROKS.length) + 1;
    const label = `P${purokNo}-${String(1 + Math.floor(rng() * 200)).padStart(3, "0")}`;
    const crew = MOCK_CREWS[purokNo <= 3 ? 0 : 1];
    if (!crew) throw new Error("mockData needs two crews");
    const opened = now - hoursAgo * HOUR;
    const due = opened + MOCK_SETTINGS.dispute_hours * HOUR;
    const by = decidedBy[i] ?? null;
    const decidedAt = by === null ? null : by === "Auto" ? due : opened + 10 * HOUR;
    return {
      id: mockUuid(`dispute:${i}`),
      status: by === null ? "pending" : by === "You" ? "upheld" : "overturned",
      opened_at: new Date(opened).toISOString(),
      due_at: new Date(due).toISOString(),
      decided_at: decidedAt === null ? null : new Date(decidedAt).toISOString(),
      decided_by: by,
      note: by === "Auto" ? "Auto-decided: the dispute window passed" : null,
      household_label: label,
      purok_name: String(purokNo),
      reason: pickReason(rng),
      crew_code: crew.code,
      refused_on: manilaToday(new Date(opened - 12 * HOUR)),
      replied_at: new Date(opened).toISOString(), // the MALI reply opens the dispute
      photo_path: i % 3 === 0 ? photoPath(crew.id, mockUuid(`check:dispute:${i}`)) : null,
    };
  });

  // Risk and strike points for some households; the real view gives every household a row
  const households = new Map(MOCK_HOUSEHOLDS.map((h) => [h.id, structuredClone(h)]));
  const risk = new Map<string, MockRisk>();
  const strikes = new Map<string, number>();
  for (const h of MOCK_HOUSEHOLDS) {
    if (rng() >= 0.15) continue;
    const refusals = 1 + Math.floor(rng() * 4);
    const days = Math.floor(rng() * 50);
    const same = refusals >= 2 && rng() < 0.4;
    // Same formula as the risk_scores view (ARCHITECTURE.md §5.8)
    const score = 0.5 * Math.min(refusals / 4, 1) + 0.3 * Math.exp(-days / 14) + 0.2 * (same ? 1 : 0);
    risk.set(h.id, {
      score: Math.round(score * 1000) / 1000,
      refusals_8w: refusals,
      days_since_last: days,
      same_reason_twice: same,
      top_reason: pickReason(rng),
    });
    if (days < 14) strikes.set(h.id, MOCK_SETTINGS.refusal_strike_points);
  }

  // SMS log: only the demo residents and the Purok 2 leader have (masked) numbers
  const phones = MOCK_HOUSEHOLDS.flatMap((h) => (h.phone ? [h.phone] : []));
  const leaderPhone = MOCK_PUROKS.find((p) => p.leader_phone)?.leader_phone ?? null;
  const outKinds: SmsKind[] = ["oops", "oops", "oops", "ayos_ack", "mali_ack", "dispute_overturned", "nudge", "help"];
  const sms: SmsLogRow[] = [];
  for (let i = 0; i < 40; i++) {
    const kind: SmsKind = i % 13 === 5 ? "scoreboard" : (outKinds[i % outKinds.length] ?? "oops");
    const status: SmsStatus = i === 0 ? "queued" : i === 1 ? "sent" : i === 9 ? "failed" : "delivered";
    sms.push({
      direction: "out",
      id: mockUuid(`sms:out:${i}`),
      at: new Date(now - i * 6 * HOUR - HOUR).toISOString(),
      phone_masked: kind === "scoreboard" ? leaderPhone : (phones[i % phones.length] ?? null),
      kind,
      status,
      dedupe_key: `${kind}:${mockUuid(`dedupe:${i}`)}`,
    });
  }
  const replies: [string | null, string][] = [
    ["AYOS", "ayos_accepted"],
    ["MALI", "dispute_opened"],
    ["SALAMAT", "thanks_recorded"],
    ["AYOS", "ayos_duplicate"],
    [null, "unknown_keyword"],
    ["STOP", "opted_out"],
    ["START", "opted_in"],
  ];
  for (let i = 0; i < 15; i++) {
    const [keyword, result] = replies[i % replies.length] ?? [null, "unknown_keyword"];
    sms.push({
      direction: "in",
      id: mockUuid(`sms:in:${i}`),
      at: new Date(now - i * 15 * HOUR - 2 * HOUR).toISOString(),
      phone_masked: phones[i % phones.length] ?? null,
      keyword,
      result,
    });
  }

  return { weekly, resolution, disputes, households, risk, strikes, sms, settings: structuredClone(MOCK_SETTINGS) };
}

export function createAdminMock(): AdminApi {
  let cache: MockData | null = null;
  const data = () => (cache ??= buildData());

  // Every data call needs a signed-in coordinator, like RLS on the real backend
  async function session(context: string): Promise<MockData> {
    if (readSession() !== "coordinator") throw new ApiError("session_expired", `${context}: no mock session`);
    return data();
  }

  function fromWeek(weeks: number): string {
    return addDays(weekStartOf(manilaToday()), -7 * (weeks - 1));
  }

  return {
    async signIn(email, password) {
      const typed = email.trim().toLowerCase();
      const { coordinator, crewCodes, crewPin } = MOCK_LOGINS;
      if (typed === coordinator.email && password === coordinator.password) {
        writeSession("coordinator");
        return { role: "coordinator" };
      }
      if (crewCodes.some((code) => crewEmail(code) === typed) && password === crewPin) {
        throw new ApiError("forbidden", "signIn: Not a coordinator account");
      }
      throw new ApiError("bad_credentials", "signIn: mock accepts coordinator@example.com with password mock");
    },

    async signOut() {
      writeSession(null);
    },

    async getMyRole() {
      return readSession() === "coordinator" ? "coordinator" : null;
    },

    async getPurokWeekly(weeks) {
      const d = await session("getPurokWeekly");
      const from = fromWeek(weeks);
      return d.weekly
        .map((w) => w.row)
        .filter((r) => r.week_start >= from)
        .sort((a, b) => a.week_start.localeCompare(b.week_start) || a.purok_name.localeCompare(b.purok_name))
        .map((r) => structuredClone(r));
    },

    async getResolutionWeekly(weeks) {
      const d = await session("getResolutionWeekly");
      const from = fromWeek(weeks);
      return d.resolution.filter((r) => r.week_start >= from).map((r) => structuredClone(r));
    },

    async getRefusalsByReason(fromDate) {
      const d = await session("getRefusalsByReason");
      // shortcut: the mock only knows whole weeks, so it counts every week starting on or after fromDate
      const totals: Record<ReasonCode, number> = { HALO: 0, KULAY: 0, BENTA: 0, PANGANIB: 0, MATULIS: 0 };
      for (const w of d.weekly) {
        if (w.row.week_start < fromDate) continue;
        for (const [reason] of REASON_WEIGHTS) totals[reason] += w.byReason[reason];
      }
      return REASON_WEIGHTS.map(([reason]) => ({ reason, count: totals[reason] }));
    },

    async getKpis(): Promise<OverviewKpis> {
      const d = await session("getKpis");
      const thisWeek = weekStartOf(manilaToday());
      const lastWeek = addDays(thisWeek, -7);
      const weekStartMs = new Date(`${thisWeek}T00:00:00+08:00`).getTime();
      const now = Date.now();

      const res = d.resolution.filter((r) => r.week_start >= addDays(thisWeek, -21));
      const sum = (week: string, key: "first_pass_checks" | "first_pass_refusals") =>
        d.weekly.filter((w) => w.row.week_start === week).reduce((n, w) => n + w.row[key], 0);
      const pending = d.disputes.filter((x) => x.status === "pending");
      const outThisWeek = d.sms.filter((s) => s.direction === "out" && new Date(s.at).getTime() >= weekStartMs);

      return {
        resolution_rate_4w_pct: percent(
          res.reduce((n, r) => n + r.resolved, 0),
          res.reduce((n, r) => n + r.closed, 0),
        ),
        refusal_rate_this_week_pct: percent(sum(thisWeek, "first_pass_refusals"), sum(thisWeek, "first_pass_checks")),
        refusal_rate_last_week_pct: percent(sum(lastWeek, "first_pass_refusals"), sum(lastWeek, "first_pass_checks")),
        open_disputes: pending.length,
        overdue_disputes: pending.filter((x) => new Date(x.due_at).getTime() < now).length,
        sms_sent_this_week: outThisWeek.filter(
          (s) => s.direction === "out" && ["sent_to_gateway", "sent", "delivered"].includes(s.status),
        ).length,
        sms_delivered_this_week: outThisWeek.filter((s) => s.direction === "out" && s.status === "delivered").length,
        households_no_sms: [...d.households.values()].filter((h) => !h.consent_at || h.sms_opt_out || !h.phone)
          .length,
      };
    },

    async listDisputes(status) {
      const d = await session("listDisputes");
      const rows =
        status === "pending"
          ? d.disputes.filter((x) => x.status === "pending").sort((a, b) => a.due_at.localeCompare(b.due_at))
          : d.disputes
            .filter((x) => x.status !== "pending")
            .sort((a, b) => (b.decided_at ?? "").localeCompare(a.decided_at ?? ""));
      return rows.map((r) => structuredClone(r));
    },

    async decideDispute(id, decision, note) {
      const d = await session("decideDispute");
      const dispute = d.disputes.find((x) => x.id === id);
      if (!dispute) throw new ApiError("server", "decideDispute: dispute not found");
      if (dispute.status !== "pending") return; // already decided: do nothing, like the SQL
      const trimmed = note?.trim();
      dispute.status = decision;
      dispute.decided_at = new Date().toISOString();
      dispute.decided_by = "You";
      dispute.note = trimmed ? trimmed : null;
    },

    async getPhotoUrl(path) {
      await session("getPhotoUrl");
      // A grey placeholder instead of a real photo
      const svg =
        "<svg xmlns='http://www.w3.org/2000/svg' width='320' height='240'><rect width='100%' height='100%' fill='#ddd'/>" +
        `<text x='50%' y='50%' text-anchor='middle' font-family='sans-serif' font-size='16'>MOCK PHOTO ${path.slice(-12)}</text></svg>`;
      // A blob: link, because browsers refuse to open data: links in a new tab
      return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    },

    async listHouseholds(query, page) {
      const d = await session("listHouseholds");
      const q = query.trim().toLowerCase();
      const purokName = new Map(MOCK_PUROKS.map((p) => [p.id, p.name]));
      return [...d.households.values()]
        .filter((h) => !q || h.label.toLowerCase().includes(q))
        .sort((a, b) => a.label.localeCompare(b.label))
        .slice(page * ADMIN_PAGE_SIZE, (page + 1) * ADMIN_PAGE_SIZE)
        .map(
          (h): HouseholdRow => ({
            id: h.id,
            label: h.label,
            purok_id: h.purok_id,
            purok_name: purokName.get(h.purok_id) ?? "?",
            address_hint: h.address_hint,
            phone_masked: maskPhone(h.phone),
            language: h.language,
            consent_at: h.consent_at,
            consent_source: h.consent_source,
            sms_opt_out: h.sms_opt_out,
            scoreboard_opt_in: h.scoreboard_opt_in,
            strike_points_month: d.strikes.get(h.id) ?? 0,
            risk: { ...(d.risk.get(h.id) ?? NO_RISK) },
          }),
        );
    },

    async saveHousehold(h) {
      const input = parseOrThrow("saveHousehold input", HouseholdInputSchema, h);
      const d = await session("saveHousehold");
      if (!MOCK_PUROKS.some((p) => p.id === input.purok_id)) {
        throw new ApiError("server", `saveHousehold: unknown purok ${input.purok_id}`);
      }
      const clash = [...d.households.values()].find((x) => x.label === input.label && x.id !== input.id);
      if (clash) throw new ApiError("already_exists", `saveHousehold: label ${input.label} is already used`);

      const saved = d.households.get(input.id);
      // Mock data keeps numbers masked only, never a full number (RULES.md §7)
      const phone =
        input.phone === undefined ? (saved?.phone ?? null) : input.phone === null ? null : maskPhone(normalizePhone(input.phone));
      d.households.set(input.id, {
        id: input.id,
        barangay_id: MOCK_BARANGAY.id,
        purok_id: input.purok_id,
        label: input.label,
        address_hint: input.address_hint || null,
        phone,
        language: input.language,
        consent_at: input.consent ? (saved?.consent_at ?? new Date().toISOString()) : null,
        consent_source: input.consent ? input.consent_source : null,
        sms_opt_out: input.sms_opt_out,
        scoreboard_opt_in: input.scoreboard_opt_in,
        created_at: saved?.created_at ?? new Date().toISOString(),
      });
    },

    async listPuroks() {
      await session("listPuroks");
      return [...MOCK_PUROKS].sort((a, b) => a.sort_order - b.sort_order).map((p) => ({ id: p.id, name: p.name }));
    },

    async listSms(direction, page) {
      const d = await session("listSms");
      return d.sms
        .filter((s) => s.direction === direction)
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(page * ADMIN_PAGE_SIZE, (page + 1) * ADMIN_PAGE_SIZE)
        .map((s) => structuredClone(s));
    },

    async getSettings() {
      const d = await session("getSettings");
      return structuredClone(d.settings);
    },

    async saveSettings(s) {
      const valid = parseOrThrow("saveSettings input", BarangaySettingsSchema, s);
      const d = await session("saveSettings");
      if (valid.barangay_id !== d.settings.barangay_id) {
        throw new ApiError("forbidden", "saveSettings: no settings row was updated");
      }
      d.settings = { ...valid, updated_at: new Date().toISOString() };
    },
  };
}

export const adminMock = createAdminMock();
