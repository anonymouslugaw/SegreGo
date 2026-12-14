import { useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { db, type RouteStop } from "./db";
import { REASONS } from "./reasons";
import { t } from "./strings";
import { logCheck } from "./sync";

// One stop on the Today list (ARCHITECTURE.md §8.2, §8.5). Big buttons work with gloves;
// swipes are added on top of them in E3 P3, never instead of them.

interface StopCardProps {
  stop: RouteStop;
  /** Hindi: the parent opens the reason sheet (E4), which then logs the refusal. */
  onRefuse: (stop: RouteStop) => void;
}

export default function StopCard({ stop, onRefuse }: StopCardProps) {
  const [saving, setSaving] = useState(false);
  // A ref, not state: two taps in the same frame both see the old state value
  const savingRef = useRef(false);
  const earlier = stop.recheckReason ? REASONS[stop.recheckReason] : null;

  async function collect() {
    // A second tap while saving would queue a duplicate check for the same stop
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await logCheck(stop, "collected");
    } catch (error) {
      // Crew errors are shown in the Sync log (RULES.md §8.8); the buttons stay for another try
      const detail = error instanceof Error ? error.message : String(error);
      await db.syncLog.add({ at: Date.now(), type: "error", message: `log: ${detail}` });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <li className="border-b border-gray-200 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xl font-semibold">{stop.label}</p>
          {stop.addressHint && <p className="text-gray-700">{stop.addressHint}</p>}
        </div>
        {stop.localResult === "collected" && (
          <span className="flex shrink-0 items-center gap-1 font-semibold text-green-800">
            <Check aria-hidden="true" size={22} />
            {t("today.collected")}
          </span>
        )}
        {stop.localResult === "refused" && (
          <span className="flex shrink-0 items-center gap-1 font-semibold text-red-700">
            <X aria-hidden="true" size={22} />
            {t("today.refused")}
          </span>
        )}
      </div>

      {stop.isRecheck && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="rounded-md bg-amber-600 px-2 py-1 font-bold text-white">{t("today.recheck")}</span>
          {earlier && (
            <span
              className="flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-white"
              style={{ backgroundColor: earlier.color }}
            >
              <earlier.icon aria-hidden="true" size={20} />
              {earlier.label}
            </span>
          )}
        </div>
      )}

      {stop.localResult === null && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => void collect()}
            disabled={saving}
            className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-green-700 text-xl font-bold text-white disabled:opacity-60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-green-900"
          >
            <Check aria-hidden="true" size={26} />
            {t("today.collected")}
          </button>
          <button
            type="button"
            onClick={() => onRefuse(stop)}
            disabled={saving}
            className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-red-700 text-xl font-bold text-white disabled:opacity-60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-900"
          >
            <X aria-hidden="true" size={26} />
            {t("today.refused")}
          </button>
        </div>
      )}
    </li>
  );
}
