import { useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, Search } from "lucide-react";
import { adminApi, isApiError } from "../lib/api";
import {
  ADMIN_PAGE_SIZE,
  HouseholdInputSchema,
  type HouseholdInput,
  type HouseholdRow,
  type PurokOption,
} from "../lib/api/admin";
import type { LangCode } from "../lib/types";
import { ErrorNote } from "./AdminLayout";

// Households (ARCHITECTURE.md §10, PRD FR-D6): search, add and edit households, with consent
// and the risk score explained in one line (PRD BR-21). Numbers arrive masked from adminApi;
// a full number is only ever typed into the form, never shown back.

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2";
const LANGUAGES: Record<LangCode, string> = { fil: "Filipino", en: "English" };

/** BR-21: "3 refusals in 8 weeks · last 4 days ago · same mistake twice · usually HALO". */
function explainRisk(r: NonNullable<HouseholdRow["risk"]>): string {
  if (r.refusals_8w === 0) return "No refusals in 8 weeks";
  const parts = [`${r.refusals_8w} ${r.refusals_8w === 1 ? "refusal" : "refusals"} in 8 weeks`];
  if (r.days_since_last !== null) {
    const d = r.days_since_last;
    parts.push(d === 0 ? "last today" : `last ${d} ${d === 1 ? "day" : "days"} ago`);
  }
  if (r.same_reason_twice) parts.push("same mistake twice");
  if (r.top_reason) parts.push(`usually ${r.top_reason}`);
  return parts.join(" · ");
}

interface FormState {
  id: string;
  label: string;
  purok_id: string;
  address_hint: string;
  phone: string; // Add: the number; Edit: a new number, empty = keep the saved one
  removePhone: boolean;
  language: LangCode;
  consent: boolean;
  consent_source: string;
}

function startState(h: HouseholdRow | null): FormState {
  return {
    // Made once per form, so retrying a failed save updates the same row instead of adding a second
    id: h?.id ?? crypto.randomUUID(),
    label: h?.label ?? "",
    purok_id: h?.purok_id ?? "",
    address_hint: h?.address_hint ?? "",
    phone: "",
    removePhone: false,
    language: h?.language ?? "fil",
    consent: h ? h.consent_at !== null : false,
    consent_source: h?.consent_source ?? "",
  };
}

function toInput(f: FormState, editing: HouseholdRow | null): unknown {
  const typed = f.phone.trim();
  return {
    id: f.id,
    label: f.label,
    purok_id: f.purok_id,
    address_hint: f.address_hint.trim() || null,
    // API: undefined = keep the saved number, null = no number
    phone: editing ? (f.removePhone ? null : typed || undefined) : typed || null,
    language: f.language,
    consent: f.consent,
    consent_source: f.consent_source.trim() || null,
    // Not on the form (ARCHITECTURE.md §10): these change only through the resident's own texts
    sms_opt_out: editing?.sms_opt_out ?? false,
    scoreboard_opt_in: editing?.scoreboard_opt_in ?? false,
  };
}

function FieldError({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <p id={id} className="mt-1 text-sm text-red-700">
      {text}
    </p>
  );
}

function HouseholdForm({
  editing,
  puroks,
  onSaved,
  onCancel,
}: {
  editing: HouseholdRow | null;
  puroks: PurokOption[];
  onSaved: (label: string) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<FormState>(() => startState(editing));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setF((prev) => ({ ...prev, [key]: value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = HouseholdInputSchema.safeParse(toInput(f, editing));
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const input: HouseholdInput = parsed.data;
      await adminApi.saveHousehold(input);
      onSaved(input.label);
    } catch (err) {
      if (isApiError(err, "already_exists")) setErrors({ label: "This label is already used by another household." });
      else setError(err);
      setBusy(false);
    }
  }

  const input = `mt-1 w-full rounded-md border border-gray-500 px-3 py-2 text-gray-900 ${FOCUS}`;
  const invalid = (key: string) => ({
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `err-${key}` : undefined,
  });

  return (
    <form onSubmit={save} noValidate className="space-y-4 rounded-lg border border-gray-300 bg-gray-50 p-4">
      <h2 className="text-lg font-semibold text-gray-900">{editing ? `Edit ${editing.label}` : "Add household"}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="hh-label" className="block font-medium text-gray-900">
            Label
          </label>
          <input
            id="hh-label"
            value={f.label}
            onChange={(e) => set("label", e.target.value)}
            autoFocus
            className={input}
            {...invalid("label")}
          />
          <FieldError id="err-label" text={errors.label} />
        </div>
        <div>
          <label htmlFor="hh-purok" className="block font-medium text-gray-900">
            Purok
          </label>
          <select
            id="hh-purok"
            value={f.purok_id}
            onChange={(e) => set("purok_id", e.target.value)}
            className={input}
            {...invalid("purok_id")}
          >
            <option value="">Pick a purok</option>
            {puroks.map((p) => (
              <option key={p.id} value={p.id}>
                Purok {p.name}
              </option>
            ))}
          </select>
          <FieldError id="err-purok_id" text={errors.purok_id} />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="hh-address" className="block font-medium text-gray-900">
            Address hint (optional)
          </label>
          <input
            id="hh-address"
            value={f.address_hint}
            onChange={(e) => set("address_hint", e.target.value)}
            className={input}
          />
        </div>
        <div>
          {editing ? (
            <>
              <p className="font-medium text-gray-900">Phone</p>
              <p className="text-gray-700 tabular-nums">Saved: {editing.phone_masked ?? "No number"}</p>
              <label htmlFor="hh-phone" className="mt-2 block font-medium text-gray-900">
                New number (leave empty to keep)
              </label>
            </>
          ) : (
            <label htmlFor="hh-phone" className="block font-medium text-gray-900">
              Phone (optional)
            </label>
          )}
          <input
            id="hh-phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={f.phone}
            disabled={f.removePhone}
            onChange={(e) => set("phone", e.target.value)}
            className={`${input} disabled:bg-gray-100`}
            {...invalid("phone")}
          />
          <FieldError id="err-phone" text={errors.phone} />
          {editing?.phone_masked && (
            <label className="mt-2 flex items-center gap-2 text-gray-900">
              <input
                type="checkbox"
                checked={f.removePhone}
                onChange={(e) => set("removePhone", e.target.checked)}
                className={`size-4 accent-teal-700 ${FOCUS}`}
              />
              Remove number
            </label>
          )}
        </div>
        <div>
          <label htmlFor="hh-lang" className="block font-medium text-gray-900">
            SMS language
          </label>
          <select
            id="hh-lang"
            value={f.language}
            onChange={(e) => set("language", e.target.value === "en" ? "en" : "fil")}
            className={input}
          >
            {(Object.keys(LANGUAGES) as LangCode[]).map((code) => (
              <option key={code} value={code}>
                {LANGUAGES[code]}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="flex items-center gap-2 font-medium text-gray-900">
            <input
              type="checkbox"
              checked={f.consent}
              onChange={(e) => set("consent", e.target.checked)}
              className={`size-4 accent-teal-700 ${FOCUS}`}
            />
            Household agreed to get SMS
          </label>
          {f.consent && (
            <div className="mt-2">
              <label htmlFor="hh-consent-source" className="block font-medium text-gray-900">
                Where consent came from
              </label>
              <input
                id="hh-consent-source"
                value={f.consent_source}
                onChange={(e) => set("consent_source", e.target.value)}
                placeholder="e.g. paper form"
                className={input}
                {...invalid("consent_source")}
              />
              <FieldError id="err-consent_source" text={errors.consent_source} />
            </div>
          )}
        </div>
      </div>
      {editing && (
        <p className="text-sm text-gray-700">
          SMS opt-out: {editing.sms_opt_out ? "Opted out (STOP)" : "No"} · Scoreboard:{" "}
          {editing.scoreboard_opt_in ? "Opted in" : "No"}. These change only when the resident texts STOP, START or
          SCORE.
        </p>
      )}
      {errors.form && <p className="text-red-700">{errors.form}</p>}
      {error !== null && <ErrorNote error={error} />}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy}
          className={`rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 disabled:opacity-60 ${FOCUS}`}
        >
          {busy ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className={`rounded-md border border-gray-500 px-4 py-2 font-medium text-gray-900 hover:bg-gray-100 disabled:opacity-60 ${FOCUS}`}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function Th({ children }: { children: string }) {
  return (
    <th scope="col" className="px-3 py-2 font-semibold">
      {children}
    </th>
  );
}

interface List {
  rows: HouseholdRow[];
  page: number; // last page loaded
  done: boolean; // fewer than a full page came back: nothing more
}

export default function Households() {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [list, setList] = useState<List | null>(null);
  const [want, setWant] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [puroks, setPuroks] = useState<PurokOption[] | null>(null);
  const [puroksError, setPuroksError] = useState<unknown>(null);
  const [form, setForm] = useState<{ editing: HouseholdRow | null } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const loading = error === null && (list === null || list.page < want);

  // Loads the page asked for; later pages are added below the earlier ones
  useEffect(() => {
    if (list && list.page >= want) return;
    let current = true;
    adminApi.listHouseholds(query, want).then(
      (rows) =>
        current &&
        setList((l) => ({
          rows: [...(want === 0 ? [] : (l?.rows ?? [])), ...rows],
          page: want,
          done: rows.length < ADMIN_PAGE_SIZE,
        })),
      (e: unknown) => current && setError(e),
    );
    return () => {
      current = false;
    };
  }, [query, want, list, attempt]);

  useEffect(() => {
    let current = true;
    adminApi.listPuroks().then(
      (p) => current && setPuroks(p),
      (e: unknown) => current && setPuroksError(e),
    );
    return () => {
      current = false;
    };
  }, []);

  function reload(nextQuery: string) {
    setError(null);
    setQuery(nextQuery);
    setList(null);
    setWant(0);
  }

  return (
    <main className="space-y-4 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold text-gray-900">Households</h1>
        <p className="text-gray-700">Numbers are always masked. Risk score: 0 = no recent refusals, 1 = highest.</p>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(null);
            reload(draft);
          }}
          className="flex items-end gap-2"
        >
          <div>
            <label htmlFor="hh-search" className="block font-medium text-gray-900">
              Search by label
            </label>
            <input
              id="hh-search"
              type="search"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="e.g. P2-014"
              className={`mt-1 w-48 rounded-md border border-gray-500 px-3 py-2 text-gray-900 ${FOCUS}`}
            />
          </div>
          <button
            type="submit"
            className={`inline-flex items-center gap-1 rounded-md border border-teal-700 px-4 py-2 font-medium text-teal-800 hover:bg-teal-50 ${FOCUS}`}
          >
            <Search aria-hidden="true" className="size-4 shrink-0" />
            Search
          </button>
        </form>
        <button
          type="button"
          onClick={() => {
            setSaved(null);
            setForm({ editing: null });
          }}
          disabled={form !== null}
          className={`inline-flex items-center gap-1 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 disabled:opacity-60 ${FOCUS}`}
        >
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          Add household
        </button>
      </div>

      <div role="status">{saved && <p className="font-medium text-teal-800">{saved}</p>}</div>

      {form !== null &&
        (puroksError !== null ? (
          <ErrorNote error={puroksError} />
        ) : puroks === null ? (
          <p role="status" className="text-gray-700">
            Loading puroks…
          </p>
        ) : (
          <HouseholdForm
            key={form.editing?.id ?? "new"}
            editing={form.editing}
            puroks={puroks}
            onCancel={() => setForm(null)}
            onSaved={(label) => {
              setForm(null);
              setSaved(`Saved ${label}.`);
              reload(query);
            }}
          />
        ))}

      <section aria-label="Household list" className="overflow-x-auto">
        {list && list.rows.length === 0 && (
          <p className="text-gray-700">{query ? `No household label contains "${query}".` : "No households yet."}</p>
        )}
        {list && list.rows.length > 0 && (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-300 text-gray-900">
              <tr>
                <Th>Household</Th>
                <Th>Purok</Th>
                <Th>Phone</Th>
                <Th>Language</Th>
                <Th>Consent</Th>
                <Th>Opt-out</Th>
                <Th>Scoreboard</Th>
                <Th>Strike points (month)</Th>
                <Th>Risk</Th>
                <Th>Edit</Th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((h) => (
                <tr key={h.id} className="border-b border-gray-200 align-top">
                  <td className="px-3 py-2 text-gray-900">
                    <span className="font-medium">{h.label}</span>
                    {h.address_hint && <span className="block text-gray-700">{h.address_hint}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-900">Purok {h.purok_name}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-900 tabular-nums">
                    {h.phone_masked ?? "No number"}
                  </td>
                  <td className="px-3 py-2 text-gray-900">{LANGUAGES[h.language]}</td>
                  <td className="px-3 py-2 text-gray-900">
                    {h.consent_at ? `Yes · ${h.consent_source ?? "source not given"}` : "No"}
                  </td>
                  <td className="px-3 py-2 text-gray-900">{h.sms_opt_out ? "Opted out (STOP)" : "—"}</td>
                  <td className="px-3 py-2 text-gray-900">{h.scoreboard_opt_in ? "Opted in" : "—"}</td>
                  <td className="px-3 py-2 text-gray-900 tabular-nums">{h.strike_points_month}</td>
                  <td className="px-3 py-2 text-gray-900">
                    {h.risk ? (
                      <>
                        <span className="font-medium tabular-nums">{h.risk.score.toFixed(2)}</span>
                        <span className="block text-gray-700">{explainRisk(h.risk)}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSaved(null);
                        setForm({ editing: h });
                      }}
                      disabled={form !== null}
                      aria-label={`Edit ${h.label}`}
                      className={`inline-flex items-center gap-1 rounded-md border border-teal-700 px-3 py-1.5 font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-60 ${FOCUS}`}
                    >
                      <Pencil aria-hidden="true" className="size-4 shrink-0" />
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {loading && (
        <p role="status" className="text-gray-700">
          Loading…
        </p>
      )}
      {error !== null && (
        <div className="max-w-md">
          <ErrorNote error={error} />
          <button
            type="button"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
            className={`mt-4 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 ${FOCUS}`}
          >
            Try again
          </button>
        </div>
      )}
      {list && !list.done && !loading && error === null && (
        <button
          type="button"
          onClick={() => setWant(list.page + 1)}
          className={`rounded-md border border-teal-700 px-4 py-2 font-medium text-teal-800 hover:bg-teal-50 ${FOCUS}`}
        >
          Show more
        </button>
      )}
    </main>
  );
}
