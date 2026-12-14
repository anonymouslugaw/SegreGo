import { Palette, Recycle, Scissors, Shuffle, TriangleAlert, type LucideIcon } from "lucide-react";
import { BarangaySettingsSchema, type BarangaySettings, type ReasonCode } from "../lib/types";
import { db } from "./db";
import { t } from "./strings";

// Refusal reasons exactly as PRD.md §7.2: every reason is shown as icon + color + word,
// with white text on the chip color. Made in E3 for the RE-CHECK card; E4 builds the sheet on it.

export interface ReasonInfo {
  code: ReasonCode;
  label: string;
  icon: LucideIcon;
  color: string;
}

export const REASONS: Record<ReasonCode, ReasonInfo> = {
  HALO: { code: "HALO", label: "Halo-halo", icon: Shuffle, color: "#B45309" },
  KULAY: { code: "KULAY", label: "Maling supot", icon: Palette, color: "#6D28D9" },
  BENTA: { code: "BENTA", label: "May mabebenta", icon: Recycle, color: "#047857" },
  PANGANIB: { code: "PANGANIB", label: "Mapanganib", icon: TriangleAlert, color: "#B91C1C" },
  MATULIS: { code: "MATULIS", label: "Bubog / matulis", icon: Scissors, color: "#334155" },
};

// Chip order on the sheet, as listed in PRD.md §7.2
export const REASON_ORDER: readonly ReasonCode[] = ["HALO", "KULAY", "BENTA", "PANGANIB", "MATULIS"];

/** The barangay settings cached at login, or null if this phone has none (or a bad copy). */
export async function readSettings(): Promise<BarangaySettings | null> {
  const row = await db.meta.get("settings");
  const parsed = BarangaySettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

/** Reasons to show, in sheet order. Without cached settings all five show, so a refusal is never blocked. */
export function enabledReasons(settings: BarangaySettings | null): ReasonCode[] {
  if (!settings) return [...REASON_ORDER];
  return REASON_ORDER.filter((code) => settings.enabled_reasons.includes(code));
}

/** "Basa: itim · Tuyo: puti" from settings; the rule is a setting, never hard-coded (PRD BR-31). */
export function bagRule(settings: BarangaySettings): string {
  return t("today.bagRule", {
    wet: t(`colors.${settings.wet_bag_color}`),
    dry: t(`colors.${settings.dry_bag_color}`),
  });
}
