import { Palette, Recycle, Scissors, Shuffle, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReasonCode } from "../lib/types";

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
