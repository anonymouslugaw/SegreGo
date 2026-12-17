import { useSyncExternalStore } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CircleAlert, CircleCheck, Clock, LogIn, RefreshCw } from "lucide-react";
import { useUnsyncedCount } from "../lib/auth";
import { t } from "./strings";
import { getSyncStatus, subscribeSyncStatus, syncNow, type SyncStatus } from "./sync";

// Header badge on Today (ARCHITECTURE.md §8.5): how many checks still wait, the last sync
// error in plain Filipino, the way back to login, and I-sync ngayon. Tapping the count opens
// the Sync log (team decision, E6 P1); I-sync ngayon stays here too.

const BUTTON =
  "flex min-h-14 items-center gap-2 rounded-xl px-4 font-semibold " +
  "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700 disabled:opacity-40";

function errorWords(status: SyncStatus): string {
  return status.errorKind === "network" ? t("sync.noSignal") : t("sync.serverProblem");
}

export default function SyncBadge() {
  const navigate = useNavigate();
  const status = useSyncExternalStore(subscribeSyncStatus, getSyncStatus);
  const unsynced = useUnsyncedCount();
  if (unsynced === undefined) return null;

  if (status.needsLogin) {
    return (
      <button
        type="button"
        onClick={() => navigate("/crew/login", { state: { relogin: true } })}
        className={`${BUTTON} w-full justify-center bg-red-700 text-white`}
      >
        <LogIn aria-hidden="true" size={22} />
        {t("auth.relogin")}
      </button>
    );
  }

  const failed = status.failures > 0 && unsynced > 0;
  return (
    <div className="flex items-center justify-between gap-3" role="status">
      <Link
        to="/crew/sync"
        className="flex min-h-14 flex-col justify-center rounded-xl font-semibold underline decoration-2 underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700"
      >
        {unsynced === 0 ? (
          <p className="flex items-center gap-2 text-teal-800">
            <CircleCheck aria-hidden="true" size={22} />
            {t("today.allSynced")}
          </p>
        ) : (
          <p className="flex items-center gap-2">
            <Clock aria-hidden="true" size={22} />
            {t("today.pending", { n: unsynced })}
          </p>
        )}
        {failed && (
          <p className="flex items-center gap-2 text-red-700" data-error-detail={status.lastError ?? ""}>
            <CircleAlert aria-hidden="true" size={22} />
            {t("sync.error", { message: errorWords(status) })}
          </p>
        )}
      </Link>
      {/* Always there, so a crew can sync again and see that a repeat changes nothing */}
      <button
        type="button"
        // The failure is already in the Sync log and the status shown above
        onClick={() => void syncNow().catch(() => undefined)}
        disabled={status.running}
        className={`${BUTTON} shrink-0 border-2 border-teal-800 text-teal-800`}
      >
        <RefreshCw aria-hidden="true" size={22} className={status.running ? "animate-spin" : ""} />
        {t("sync.now")}
      </button>
    </div>
  );
}
