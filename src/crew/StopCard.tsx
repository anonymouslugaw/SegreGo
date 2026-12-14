import { useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useSwipeable } from "react-swipeable";
import { Check, Undo2, X } from "lucide-react";
import { db, type OutboxCheck, type RouteStop } from "./db";
import { REASONS } from "./reasons";
import { t } from "./strings";
import { logCheck, undoCheck } from "./sync";

// One stop on the Today list (ARCHITECTURE.md §8.2, §8.5). Big buttons work with gloves;
// swipes sit on top of them, never instead of them.

// How far a swipe must travel before it counts, so a shaky scroll never logs a stop
const SWIPE_PX = 80;

interface StopCardProps {
  stop: RouteStop;
  /** A check the crew may still undo (the parent keeps it for 10 seconds). */
  undoCheckId?: string | null;
  onLogged: (check: OutboxCheck) => void;
  /** Hindi: the parent opens the reason sheet (E4), which then logs the refusal. */
  onRefuse: (stop: RouteStop) => void;
  onUndone: (stop: RouteStop) => void;
}

function logError(where: string, error: unknown): Promise<number> {
  // Crew errors are shown in the Sync log (RULES.md §8.8)
  const detail = error instanceof Error ? error.message : String(error);
  return db.syncLog.add({ at: Date.now(), type: "error", message: `${where}: ${detail}` });
}

export default function StopCard({ stop, undoCheckId = null, onLogged, onRefuse, onUndone }: StopCardProps) {
  const [saving, setSaving] = useState(false);
  // A ref, not state: two taps in the same frame both see the old state value
  const savingRef = useRef(false);
  const [dragX, setDragX] = useState(0);
  const earlier = stop.recheckReason ? REASONS[stop.recheckReason] : null;
  const open = stop.localResult === null;

  // Undo only while the check is still pending (§8.2 step 4); the button hides once sync takes it
  const undoable = useLiveQuery(
    async () => (undoCheckId ? (await db.outbox.get(undoCheckId))?.status === "pending" : false),
    [undoCheckId],
  );

  async function busy(where: string, work: () => Promise<void>) {
    // A second tap while saving would queue a duplicate check for the same stop
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await work();
    } catch (error) {
      await logError(where, error);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function collect() {
    void busy("log", async () => onLogged(await logCheck(stop, "collected")));
  }

  function undo() {
    if (!undoCheckId) return;
    void busy("undo", async () => {
      if (await undoCheck(undoCheckId)) onUndone(stop);
    });
  }

  const swipe = useSwipeable({
    onSwiping: (e) => {
      if (open && !savingRef.current && (e.dir === "Left" || e.dir === "Right")) setDragX(e.deltaX);
    },
    onSwipedRight: (e) => {
      if (open && e.absX >= SWIPE_PX) collect();
    },
    onSwipedLeft: (e) => {
      if (open && !savingRef.current && e.absX >= SWIPE_PX) onRefuse(stop);
    },
    onSwiped: () => setDragX(0),
    onTouchEndOrOnMouseUp: () => setDragX(0),
    delta: 10,
    trackMouse: true,
  });

  return (
    // pan-y: the phone still scrolls the list up and down; sideways moves go to the swipe
    <li className="relative touch-pan-y overflow-hidden border-b border-gray-200" {...swipe}>
      {dragX !== 0 && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 flex items-center px-6 text-xl font-bold text-white ${
            dragX > 0 ? "justify-start bg-green-700" : "justify-end bg-red-700"
          }`}
        >
          {dragX > 0 ? <Check size={30} /> : <X size={30} />}
        </div>
      )}

      <div
        className="relative bg-white px-4 py-3"
        style={dragX !== 0 ? { transform: `translateX(${dragX}px)` } : undefined}
      >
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

        {open && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={collect}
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

        {!open && undoable && (
          <button
            type="button"
            onClick={undo}
            disabled={saving}
            className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border-2 border-gray-800 text-xl font-bold disabled:opacity-60 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700"
          >
            <Undo2 aria-hidden="true" size={26} />
            {t("today.undo")}
          </button>
        )}
      </div>
    </li>
  );
}
