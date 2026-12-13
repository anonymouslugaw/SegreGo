import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { z } from "zod";
import { LoaderCircle } from "lucide-react";
import { formatManila } from "../lib/dates";
import { adminApi } from "../lib/api";
import {
  BagColorSchema,
  DisputeTimeoutActionSchema,
  ReasonCodeSchema,
  type BarangaySettings,
  type ReasonCode,
} from "../lib/types";
import { ErrorNote, REASONS } from "./AdminLayout";

// Settings (ARCHITECTURE.md §10, PRD §6, FR-D4): every value the rules use, checked with zod
// against the same limits as the database (ARCHITECTURE.md §4) before it is saved.

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2";
const INPUT = `mt-1 w-full max-w-xs rounded-md border border-gray-500 bg-white px-3 py-2 text-gray-900 ${FOCUS}`;

// What the form holds while you type: text boxes are strings until we check them
interface FormValues {
  second_chances_per_month: string;
  refusal_strike_points: string;
  failed_recheck_strike_points: string;
  dispute_hours: string;
  dispute_timeout_action: BarangaySettings["dispute_timeout_action"];
  nudge_top_pct: string; // shown as a percent, stored as a 0–1 share
  nudge_min_score: string;
  nudge_cooldown_days: string;
  scoreboard_monthly_all: boolean;
  wet_bag_color: BarangaySettings["wet_bag_color"];
  dry_bag_color: BarangaySettings["dry_bag_color"];
  enabled_reasons: ReasonCode[];
}
type FieldName = keyof FormValues;
type NumberField =
  | "second_chances_per_month"
  | "refusal_strike_points"
  | "failed_recheck_strike_points"
  | "dispute_hours"
  | "nudge_top_pct"
  | "nudge_min_score"
  | "nudge_cooldown_days";

const wholeNumber = (min: number, max: number) => {
  const message = `Enter a whole number from ${min} to ${max}`;
  return z
    .string()
    .trim()
    .regex(/^\d+$/, message)
    .transform(Number)
    .refine((n) => n >= min && n <= max, message);
};

// Limits match the database checks; the share keeps 3 decimals in the database, so 1 as a percent
const FormSchema = z
  .object({
    second_chances_per_month: wholeNumber(0, 4),
    refusal_strike_points: wholeNumber(0, 5),
    failed_recheck_strike_points: wholeNumber(0, 5),
    dispute_hours: wholeNumber(1, 168),
    dispute_timeout_action: DisputeTimeoutActionSchema,
    nudge_top_pct: z
      .string()
      .trim()
      .regex(/^\d{1,3}(\.\d)?$/, "Enter a percent from 0 to 100, with at most 1 decimal")
      .transform(Number)
      .refine((n) => n <= 100, "Enter a percent from 0 to 100, with at most 1 decimal"),
    nudge_min_score: z
      .string()
      .trim()
      .regex(/^(0(\.\d{1,3})?|1(\.0{1,3})?)$/, "Enter a number from 0 to 1, with at most 3 decimals")
      .transform(Number),
    nudge_cooldown_days: wholeNumber(1, 30),
    scoreboard_monthly_all: z.boolean(),
    wet_bag_color: BagColorSchema,
    dry_bag_color: BagColorSchema,
    enabled_reasons: z.array(ReasonCodeSchema).min(1, "Keep at least one reason"),
  })
  .refine((v) => v.wet_bag_color !== v.dry_bag_color, {
    message: "Wet and dry bag colors must be different",
    path: ["dry_bag_color"],
  });

function toForm(s: BarangaySettings): FormValues {
  return {
    second_chances_per_month: String(s.second_chances_per_month),
    refusal_strike_points: String(s.refusal_strike_points),
    failed_recheck_strike_points: String(s.failed_recheck_strike_points),
    dispute_hours: String(s.dispute_hours),
    dispute_timeout_action: s.dispute_timeout_action,
    nudge_top_pct: String(Math.round(s.nudge_top_share * 1000) / 10),
    nudge_min_score: String(s.nudge_min_score),
    nudge_cooldown_days: String(s.nudge_cooldown_days),
    scoreboard_monthly_all: s.scoreboard_monthly_all,
    wet_bag_color: s.wet_bag_color,
    dry_bag_color: s.dry_bag_color,
    enabled_reasons: [...s.enabled_reasons],
  };
}

const sameReasons = (a: ReasonCode[], b: ReasonCode[]) => a.length === b.length && a.every((r) => b.includes(r));
// Same order as PRD §7.2, whatever order the checkboxes were ticked in
const sortReasons = (rs: ReasonCode[]) => ReasonCodeSchema.options.filter((r) => rs.includes(r));

function isChanged(a: FormValues, b: FormValues): boolean {
  return (Object.keys(a) as FieldName[]).some((k) =>
    k === "enabled_reasons" ? !sameReasons(a[k], b[k]) : String(a[k]).trim() !== String(b[k]).trim(),
  );
}

const COLOR_WORDS: Record<BarangaySettings["wet_bag_color"], string> = { black: "Black", white: "White", green: "Green" };

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-4 rounded-lg border border-gray-300 bg-white p-4">
      <legend className="px-1 text-lg font-semibold text-gray-900">{title}</legend>
      {children}
    </fieldset>
  );
}

/** One labeled control with its help text and its error, linked for screen readers. */
function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: string;
  error?: string;
  children: (ids: { id: string; describedBy: string; invalid: boolean }) => ReactNode;
}) {
  const id = useId();
  const describedBy = [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div>
      <label htmlFor={id} className="block font-medium text-gray-900">
        {label}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {help && (
        <p id={`${id}-help`} className="mt-1 text-sm text-gray-700">
          {help}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

export default function Settings() {
  const [loaded, setLoaded] = useState<BarangaySettings | null>(null);
  const [form, setForm] = useState<FormValues | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [loadError, setLoadError] = useState<unknown>(null);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    adminApi.getSettings().then(
      (s) => {
        if (!current) return;
        setLoaded(s);
        setForm(toForm(s));
      },
      (e: unknown) => current && setLoadError(e),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  function set<K extends FieldName>(key: K, value: FormValues[K]) {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    setSavedAt(null);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || !loaded) return;
    setSaveError(null);
    const parsed = FormSchema.safeParse(form);
    if (!parsed.success) {
      const next: Partial<Record<FieldName, string>> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as FieldName;
        next[key] ??= issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    const { nudge_top_pct, enabled_reasons, ...rest } = parsed.data;
    const next: BarangaySettings = {
      ...rest,
      barangay_id: loaded.barangay_id,
      updated_at: loaded.updated_at,
      // 12.5% -> 0.125, rounded so float noise never adds a 4th decimal
      nudge_top_share: Math.round(nudge_top_pct * 10) / 1000,
      enabled_reasons: sortReasons(enabled_reasons),
    };
    setSaving(true);
    try {
      await adminApi.saveSettings(next);
      const fresh = await adminApi.getSettings();
      setLoaded(fresh);
      setForm(toForm(fresh));
      setSavedAt(formatManila(new Date(), { timeStyle: "short" }));
    } catch (e) {
      setSaveError(e);
    } finally {
      setSaving(false);
    }
  }

  if (loadError !== null) {
    return (
      <main className="max-w-md p-4 md:p-8">
        <ErrorNote error={loadError} />
        <button
          type="button"
          onClick={() => {
            setLoadError(null);
            setAttempt((n) => n + 1);
          }}
          className={`mt-4 rounded-md bg-teal-700 px-4 py-2 font-medium text-white hover:bg-teal-800 ${FOCUS}`}
        >
          Try again
        </button>
      </main>
    );
  }
  if (!form || !loaded) {
    return (
      <p role="status" className="p-4 text-gray-700 md:p-8">
        Loading…
      </p>
    );
  }

  const changed = isChanged(form, toForm(loaded));

  // A text box (not type="number", which swallows bad input silently); zod checks it on save
  const numberInput =
    (key: NumberField, inputMode: "numeric" | "decimal" = "numeric") =>
      ({ id, describedBy, invalid }: { id: string; describedBy: string; invalid: boolean }) => (
        <input
          id={id}
          type="text"
          inputMode={inputMode}
          value={form[key]}
          onChange={(e) => set(key, e.target.value)}
          aria-describedby={describedBy || undefined}
          aria-invalid={invalid || undefined}
          className={INPUT}
        />
      );

  return (
    <main className="space-y-6 p-4 md:p-8">
      <header>
        <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
        <p className="text-gray-700">Rules for this barangay. Changes apply from the next check or text.</p>
      </header>

      <form onSubmit={save} noValidate className="max-w-3xl space-y-6">
        <Group title="Second chances and strikes">
          <Field
            label="Second chances per month"
            help="Accepted AYOS replies per household per calendar month."
            error={errors.second_chances_per_month}
          >
            {numberInput("second_chances_per_month")}
          </Field>
          <Field
            label="Strike points for a refusal"
            help="Added when a first-pass refusal opens a notice. Shown to coordinators only. Never triggers anything automatically."
            error={errors.refusal_strike_points}
          >
            {numberInput("refusal_strike_points")}
          </Field>
          <Field
            label="Strike points for a failed re-check"
            help="Added when the household is refused again after AYOS. Shown to coordinators only. Never triggers anything automatically."
            error={errors.failed_recheck_strike_points}
          >
            {numberInput("failed_recheck_strike_points")}
          </Field>
        </Group>

        <Group title="Disputes">
          <Field
            label="Dispute window (hours)"
            help="A dispute is due this many hours after the resident replies MALI."
            error={errors.dispute_hours}
          >
            {numberInput("dispute_hours")}
          </Field>
          <Field
            label="When the window passes"
            help="Overturn gives the household the benefit of the doubt."
            error={errors.dispute_timeout_action}
          >
            {({ id, describedBy }) => (
              <select
                id={id}
                value={form.dispute_timeout_action}
                onChange={(e) => set("dispute_timeout_action", DisputeTimeoutActionSchema.parse(e.target.value))}
                aria-describedby={describedBy || undefined}
                className={INPUT}
              >
                <option value="overturn">Overturn</option>
                <option value="uphold">Uphold</option>
                <option value="none">Leave pending</option>
              </select>
            )}
          </Field>
        </Group>

        <Group title="Nudges">
          <Field
            label="Top share of each route (%)"
            help="Each evening, this share of each route's households with the highest risk scores can get a nudge."
            error={errors.nudge_top_pct}
          >
            {numberInput("nudge_top_pct", "decimal")}
          </Field>
          <Field
            label="Minimum risk score"
            help="Only households with at least this risk score get a nudge (0 to 1)."
            error={errors.nudge_min_score}
          >
            {numberInput("nudge_min_score", "decimal")}
          </Field>
          <Field
            label="Days between nudges"
            help="A household gets at most one nudge in this many days."
            error={errors.nudge_cooldown_days}
          >
            {numberInput("nudge_cooldown_days")}
          </Field>
        </Group>

        <Group title="Scoreboard">
          <label className="flex items-start gap-3 text-gray-900">
            <input
              type="checkbox"
              checked={form.scoreboard_monthly_all}
              onChange={(e) => set("scoreboard_monthly_all", e.target.checked)}
              className={`mt-1 size-5 accent-teal-700 ${FOCUS}`}
            />
            Send the scoreboard to every consenting household on the first Sunday of the month
          </label>
        </Group>

        <Group title="Bag colors">
          <p className="text-sm text-gray-700">This is a setting. A real pilot must confirm the rule with the city.</p>
          {(["wet_bag_color", "dry_bag_color"] as const).map((key) => (
            <Field key={key} label={key === "wet_bag_color" ? "Wet bag" : "Dry bag"} error={errors[key]}>
              {({ id, describedBy, invalid }) => (
                <select
                  id={id}
                  value={form[key]}
                  onChange={(e) => set(key, BagColorSchema.parse(e.target.value))}
                  aria-describedby={describedBy || undefined}
                  aria-invalid={invalid || undefined}
                  className={INPUT}
                >
                  {BagColorSchema.options.map((c) => (
                    <option key={c} value={c}>
                      {COLOR_WORDS[c]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          ))}
        </Group>

        <Group title="Reasons the crew can pick">
          <div className="space-y-3">
            {ReasonCodeSchema.options.map((reason) => {
              const { label, icon: Icon } = REASONS[reason];
              return (
                <label key={reason} className="flex items-center gap-3 text-gray-900">
                  <input
                    type="checkbox"
                    checked={form.enabled_reasons.includes(reason)}
                    onChange={(e) =>
                      set(
                        "enabled_reasons",
                        e.target.checked
                          ? [...form.enabled_reasons, reason]
                          : form.enabled_reasons.filter((r) => r !== reason),
                      )
                    }
                    aria-describedby={errors.enabled_reasons ? "reasons-error" : undefined}
                    className={`size-5 accent-teal-700 ${FOCUS}`}
                  />
                  <Icon aria-hidden="true" className="size-5 shrink-0" />
                  {label}
                </label>
              );
            })}
          </div>
          {errors.enabled_reasons && (
            <p id="reasons-error" className="text-sm font-medium text-red-700">
              {errors.enabled_reasons}
            </p>
          )}
        </Group>

        <div className="space-y-3">
          <div className="flex items-center gap-4">
            <button
              type="submit"
              disabled={saving || !changed}
              className={`flex items-center gap-2 rounded-md bg-teal-700 px-5 py-2 font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
            >
              {saving && <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />}
              {saving ? "Saving…" : "Save settings"}
            </button>
            {savedAt && !changed && (
              <p role="status" className="font-medium text-teal-800">
                Saved at {savedAt}
              </p>
            )}
          </div>
          {saveError !== null && <ErrorNote error={saveError} />}
        </div>
      </form>
    </main>
  );
}
