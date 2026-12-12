import { describe, expect, it } from "vitest";
import { BarangaySettingsSchema, CheckInsertSchema, RouteStopRowSchema, SyncReceiptSchema } from "./types";

const ID = "6f1c2b9e-3d4a-4e5f-8a7b-1c2d3e4f5a6b";

const check = {
  id: ID, household_id: ID, crew_id: ID, route_id: ID,
  checked_at: "2026-12-14T06:15:00.000Z", photo_path: null, device_id: "dev-1",
};

describe("CheckInsertSchema", () => {
  it("accepts a collection without a reason and a refusal with one", () => {
    expect(CheckInsertSchema.safeParse({ ...check, result: "collected", reason: null }).success).toBe(true);
    expect(CheckInsertSchema.safeParse({ ...check, result: "refused", reason: "HALO" }).success).toBe(true);
  });

  it("rejects a refusal without a reason, and a collection with one (reason_matches_result)", () => {
    expect(CheckInsertSchema.safeParse({ ...check, result: "refused", reason: null }).success).toBe(false);
    expect(CheckInsertSchema.safeParse({ ...check, result: "collected", reason: "KULAY" }).success).toBe(false);
  });
});

describe("RPC result schemas", () => {
  it("parse get_crew_route and get_sync_receipts rows", () => {
    expect(RouteStopRowSchema.parse({
      route_id: ID, household_id: ID, seq: 14, label: "P2-014", address_hint: null,
      purok_name: "2", is_recheck: true, recheck_reason: "BENTA", last_result: null,
    }).label).toBe("P2-014");
    expect(SyncReceiptSchema.parse({ check_id: ID, is_recheck: false, oops_id: ID, sms_status: "queued" }).sms_status)
      .toBe("queued");
  });

  it("rejects an unknown sms_status", () => {
    expect(SyncReceiptSchema.safeParse({ check_id: ID, is_recheck: false, oops_id: null, sms_status: "lost" }).success)
      .toBe(false);
  });
});

describe("BarangaySettingsSchema", () => {
  const settings = {
    barangay_id: ID, second_chances_per_month: 1, refusal_strike_points: 1, failed_recheck_strike_points: 2,
    dispute_hours: 48, dispute_timeout_action: "overturn", nudge_top_share: 0.1, nudge_min_score: 0.3,
    nudge_cooldown_days: 7, scoreboard_monthly_all: true, wet_bag_color: "black", dry_bag_color: "white",
    enabled_reasons: ["HALO", "KULAY", "BENTA", "PANGANIB", "MATULIS"], updated_at: "2026-12-12T00:00:00Z",
  };

  it("accepts the default row and rejects equal bag colors", () => {
    expect(BarangaySettingsSchema.safeParse(settings).success).toBe(true);
    expect(BarangaySettingsSchema.safeParse({ ...settings, dry_bag_color: "black" }).success).toBe(false);
  });
});
