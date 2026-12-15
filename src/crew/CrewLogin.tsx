import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { Delete, LoaderCircle, X } from "lucide-react";
import { APP_NAME } from "../config";
import { loginErrorKey, PIN_LENGTH, signInCrew, useProfile } from "../lib/auth";
import { t } from "./strings";

// Crew login (ARCHITECTURE.md §8.5): truck code + 6-digit PIN on a big on-screen keypad
// that works with gloves. Errors show only the PRD §9 words; the detail stays in the DOM.

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

const KEY =
  "flex h-16 items-center justify-center rounded-xl text-2xl font-semibold text-gray-900 " +
  "bg-gray-100 active:bg-gray-300 disabled:opacity-40 " +
  "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700";

interface LoginError {
  key: ReturnType<typeof loginErrorKey>;
  detail: string;
}

function isRelogin(state: unknown): boolean {
  return typeof state === "object" && state !== null && "relogin" in state && state.relogin === true;
}

export default function CrewLogin() {
  const navigate = useNavigate();
  const profile = useProfile();
  // From the sync badge after an expired session: same truck, and the phone keeps its
  // unsynced checks (team decision, E5 P3)
  const relogin = isRelogin(useLocation().state);
  const [typedCode, setCode] = useState("");
  const code = relogin && profile ? profile.crewCode : typedCode;
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LoginError | null>(null);

  if (profile && !relogin) return <Navigate to="/crew" replace />;

  function press(digit: string) {
    setError(null);
    setPin((p) => (p.length < PIN_LENGTH ? p + digit : p));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || code.trim() === "" || pin.length !== PIN_LENGTH) return;
    if (!navigator.onLine) {
      setError({ key: "login.offline", detail: "navigator.onLine is false" });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signInCrew(code, pin);
      navigate("/crew", { replace: true });
    } catch (e) {
      setError({ key: loginErrorKey(e), detail: e instanceof Error ? e.message : String(e) });
      setPin("");
      setBusy(false);
    }
  }

  const canSubmit = !busy && code.trim() !== "" && pin.length === PIN_LENGTH;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col bg-white p-4 text-lg text-gray-900">
      <p className="text-center font-semibold text-teal-800">{APP_NAME}</p>
      <h1 className="mt-1 text-center text-3xl font-bold">{t("login.title")}</h1>

      <form onSubmit={submit} className="mt-6 flex flex-1 flex-col gap-4">
        <label className="block font-semibold">
          {t("login.code")}
          <input
            type="text"
            autoComplete="username"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            required
            readOnly={relogin}
            value={code}
            onChange={(e) => {
              setError(null);
              setCode(e.target.value.toUpperCase());
            }}
            className="mt-1 h-14 w-full rounded-xl border-2 border-gray-500 px-4 text-2xl font-semibold uppercase tracking-wider focus-visible:border-teal-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700"
          />
        </label>

        <div>
          <p id="pin-label" className="font-semibold">
            {t("login.pin")}
          </p>
          <div
            role="img"
            aria-labelledby="pin-label"
            aria-describedby="pin-count"
            className="mt-2 flex justify-center gap-3"
          >
            {Array.from({ length: PIN_LENGTH }, (_, i) => (
              <span
                key={i}
                className={`h-5 w-5 rounded-full border-2 border-gray-900 ${i < pin.length ? "bg-gray-900" : "bg-white"}`}
              />
            ))}
          </div>
          <span id="pin-count" className="sr-only">
            {pin.length} / {PIN_LENGTH}
          </span>
        </div>

        {error && (
          <p role="alert" data-error-detail={error.detail} className="text-center text-xl font-bold text-red-700">
            {t(error.key)}
          </p>
        )}

        <div className="grid grid-cols-3 gap-3">
          {DIGITS.map((d) => (
            <button key={d} type="button" className={KEY} disabled={busy} onClick={() => press(d)}>
              {d}
            </button>
          ))}
          <button
            type="button"
            className={KEY}
            disabled={busy || pin.length === 0}
            aria-label={t("login.clear")}
            onClick={() => setPin("")}
          >
            <X aria-hidden="true" size={28} />
          </button>
          <button type="button" className={KEY} disabled={busy} onClick={() => press("0")}>
            0
          </button>
          <button
            type="button"
            className={KEY}
            disabled={busy || pin.length === 0}
            aria-label={t("login.backspace")}
            onClick={() => setPin((p) => p.slice(0, -1))}
          >
            <Delete aria-hidden="true" size={28} />
          </button>
        </div>

        <button
          type="submit"
          disabled={!canSubmit}
          className="mt-auto flex h-16 items-center justify-center gap-2 rounded-xl bg-teal-700 text-2xl font-bold text-white active:bg-teal-800 disabled:bg-gray-400 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-700 focus-visible:ring-offset-2"
        >
          {busy && <LoaderCircle aria-hidden="true" className="animate-spin" size={28} />}
          {t("login.submit")}
        </button>
      </form>
    </main>
  );
}
