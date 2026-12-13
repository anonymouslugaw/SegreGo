import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { NumbersTable } from "../AdminLayout";
import { DEFAULT_INPUTS, simulate, type SimInputs, type SimWeekRow } from "./simulate";

// Simulation page (ARCHITECTURE.md §10.1, PRD G5). Everything here is made up by the model in
// simulate.ts, so the page and every chart say SIMULATED, and every input is listed on screen.

const TEAL = "#0f766e"; // teal-700: Group A
const GRAY = "#4b5563"; // gray-600: Group B
const GRID = "#d1d5db"; // gray-300
const AXIS_TEXT = "#4b5563"; // gray-600
const CHART_LABEL = "SIMULATED — assumptions shown at left"; // wording fixed by ARCHITECTURE.md §10.1
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2";

type Metric = "refusalRatePct" | "resolutionRatePct" | "sms" | "smsCostPhp";

const pct = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)}%`);
const share = (fraction: number) => `${Math.round(fraction * 1000) / 10}%`;
const php = (n: number | null) => (n === null ? "—" : `₱${n.toFixed(2)}`);
const count = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-PH"));

const purokRange = (from: number, to: number) => (from === to ? `Purok ${from}` : `Puroks ${from}–${to}`);

/** "Puroks 1–3" style names for the two groups; Group A is the first half (as in simulate.ts). */
function groupNames(inputs: SimInputs): { A: string; B: string } {
  const lastA = Math.ceil(inputs.puroks / 2);
  return {
    A: `Group A · ${purokRange(1, lastA)}, SMS from week 1`,
    B: `Group B · ${purokRange(lastA + 1, inputs.puroks)}, SMS from week ${inputs.groupBSmsFromWeek}`,
  };
}

/** Group B's dots are squares, so the two lines differ by shape as well as colour and dash. */
function SquareDot({ cx, cy }: { cx?: number; cy?: number }) {
  if (cx === undefined || cy === undefined) return null;
  return <rect x={cx - 4} y={cy - 4} width={8} height={8} fill={GRAY} stroke="#ffffff" strokeWidth={1.5} />;
}

type SliderKey = Exclude<keyof SimInputs, "seed">;

interface SliderSpec {
  key: SliderKey;
  label: string;
  min: number;
  max: number;
  step: number;
  scale: number; // slider works in whole numbers: percents and centavos are stored as fractions and pesos
  show: (value: number) => string;
}

/** One slider per input (F6 p3). Ranges agreed Dec 13; only the effect range comes from ARCHITECTURE.md §10.1. */
function sliderSpecs(inputs: SimInputs): SliderSpec[] {
  const lastA = Math.ceil(inputs.puroks / 2);
  return [
    { key: "households", label: "Households", min: 300, max: 3000, step: 100, scale: 1, show: (v) => `${count(v)}, split evenly over the puroks` },
    { key: "puroks", label: "Puroks", min: 2, max: 10, step: 1, scale: 1, show: (v) => `${v}: Group A = ${purokRange(1, lastA)}, Group B = ${purokRange(lastA + 1, v)}` },
    { key: "weeks", label: "Weeks", min: 4, max: 16, step: 1, scale: 1, show: (v) => `${v}` },
    { key: "visitsPerWeek", label: "Collection days per week", min: 1, max: 3, step: 1, scale: 1, show: (v) => `${v}` },
    { key: "groupBSmsFromWeek", label: "Group B gets SMS from week", min: 2, max: inputs.weeks, step: 1, scale: 1, show: (v) => `Week ${v}; log-only before that` },
    { key: "baselineRefusal", label: "First-pass refusal rate without SMS", min: 5, max: 30, step: 1, scale: 100, show: share },
    { key: "replyRate", label: "Refusal texts that get a reply", min: 0, max: 100, step: 5, scale: 100, show: share },
    { key: "ayosShare", label: "Replies that are AYOS (the rest MALI)", min: 0, max: 100, step: 5, scale: 100, show: share },
    { key: "recheckPass", label: "AYOS households that pass the re-check", min: 0, max: 100, step: 5, scale: 100, show: share },
    { key: "effect", label: "Drop in refusals with SMS", min: 0, max: 40, step: 1, scale: 100, show: (v) => `${share(v)}: none in a purok's 1st SMS week, full by its 4th` },
    { key: "smsCostPhp", label: "Cost per SMS", min: 10, max: 200, step: 1, scale: 100, show: (v) => `${php(v)} (reference price)` },
  ];
}

function Assumptions({ inputs, onChange }: { inputs: SimInputs; onChange: (next: SimInputs) => void }) {
  const [seedText, setSeedText] = useState(String(inputs.seed));
  const seedOk = /^\d+$/.test(seedText) && Number(seedText) >= 1 && Number(seedText) <= 9999;

  function set(key: SliderKey, value: number) {
    const next = { ...inputs, [key]: value };
    // Group B can't start after the last week
    if (key === "weeks") next.groupBSmsFromWeek = Math.min(next.groupBSmsFromWeek, value);
    onChange(next);
  }

  return (
    <aside className="rounded-lg border border-gray-300 bg-gray-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">Assumptions</h2>
        <button
          type="button"
          onClick={() => {
            setSeedText(String(DEFAULT_INPUTS.seed));
            onChange(DEFAULT_INPUTS);
          }}
          className={`rounded-md border border-teal-700 px-3 py-1.5 text-sm font-medium text-teal-800 hover:bg-teal-50 ${FOCUS}`}
        >
          Reset to defaults
        </button>
      </div>
      <div className="mt-3 space-y-4 text-sm">
        {sliderSpecs(inputs).map((s) => {
          const id = `sim-${s.key}`;
          const value = inputs[s.key];
          return (
            <div key={s.key}>
              <label htmlFor={id} className="block text-gray-700">
                {s.label}
              </label>
              <output htmlFor={id} className="block font-medium text-gray-900">
                {s.show(value)}
              </output>
              <input
                id={id}
                type="range"
                min={s.min}
                max={s.max}
                step={s.step}
                value={Math.round(value * s.scale)}
                aria-valuetext={s.show(value)}
                onChange={(e) => set(s.key, Number(e.target.value) / s.scale)}
                className={`mt-1 w-full accent-teal-700 ${FOCUS}`}
              />
            </div>
          );
        })}
        <div>
          <label htmlFor="sim-seed" className="block text-gray-700">
            Random seed (same inputs always give the same charts)
          </label>
          <input
            id="sim-seed"
            type="number"
            min={1}
            max={9999}
            step={1}
            value={seedText}
            aria-invalid={!seedOk}
            aria-describedby={seedOk ? undefined : "sim-seed-error"}
            onChange={(e) => {
              setSeedText(e.target.value);
              const n = Number(e.target.value);
              if (/^\d+$/.test(e.target.value) && n >= 1 && n <= 9999) onChange({ ...inputs, seed: n });
            }}
            className={`mt-1 w-28 rounded-md border border-gray-500 px-2 py-1 text-gray-900 ${FOCUS}`}
          />
          {!seedOk && (
            <p id="sim-seed-error" className="mt-1 text-red-700">
              Use a whole number from 1 to 9,999. The charts still use seed {inputs.seed}.
            </p>
          )}
        </div>
      </div>
      <h3 className="mt-4 font-semibold text-gray-900">How the model works</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-900">
        <li>20% of households make most mistakes (×2.5); the rest ×0.625, so the average is 1.0.</li>
        <li>An AYOS household is resolved if it passes the re-check; one that fails is not resolved.</li>
        <li>Every other refusal counts as resolved if the next visit is collected.</li>
        <li>Refusals on the very last visit have no next visit, so they are left out of the resolution rate.</li>
        <li>
          SMS counted: refusal notice, reply acknowledgement, dispute result, and "re-check failed". Reminders and
          the purok scoreboard are not counted.
        </li>
      </ul>
    </aside>
  );
}

function Legend({ inputs }: { inputs: SimInputs }) {
  const names = groupNames(inputs);
  return (
    <ul aria-label="Groups" className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-900">
      <li className="flex items-center gap-2">
        <svg aria-hidden="true" width="32" height="12">
          <line x1="0" y1="6" x2="32" y2="6" stroke={TEAL} strokeWidth="2" />
          <circle cx="16" cy="6" r="4" fill={TEAL} />
        </svg>
        {names.A}
      </li>
      <li className="flex items-center gap-2">
        <svg aria-hidden="true" width="32" height="12">
          <line x1="0" y1="6" x2="32" y2="6" stroke={GRAY} strokeWidth="2" strokeDasharray="6 4" />
          <rect x="12" y="2" width="8" height="8" fill={GRAY} />
        </svg>
        {names.B}
      </li>
    </ul>
  );
}

interface ChartProps {
  title: string;
  kind: "line" | "bar";
  metric: Metric;
  format: (n: number | null) => string;
  yMax?: number;
  rows: SimWeekRow[];
  inputs: SimInputs;
}

function SimChart({ title, kind, metric, format, yMax, rows, inputs }: ChartProps) {
  const data = Array.from({ length: inputs.weeks }, (_, i) => {
    const week = i + 1;
    const of = (group: "A" | "B") => rows.find((r) => r.week === week && r.group === group)?.[metric] ?? null;
    return { week: `Wk ${week}`, A: of("A"), B: of("B") };
  });
  const startB = inputs.groupBSmsFromWeek <= inputs.weeks ? `Wk ${inputs.groupBSmsFromWeek}` : null;
  const tooltip = (
    <Tooltip
      cursor={kind === "bar" ? { fill: "#f3f4f6" } : undefined}
      formatter={(v, name) => [format(typeof v === "number" ? v : null), name === "A" ? "Group A" : "Group B"]}
    />
  );
  const marker = startB && (
    <ReferenceLine
      x={startB}
      stroke={AXIS_TEXT}
      strokeDasharray="4 4"
      label={{ value: "Group B starts SMS", position: "insideTopLeft", fill: AXIS_TEXT, fontSize: 12 }}
    />
  );
  const axes = (
    <>
      <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
      <XAxis dataKey="week" tick={{ fill: AXIS_TEXT, fontSize: 12 }} stroke={GRID} />
      <YAxis domain={[0, yMax ?? "auto"]} tick={{ fill: AXIS_TEXT, fontSize: 12 }} stroke={GRID} />
    </>
  );

  return (
    <section className="rounded-lg border border-gray-300 bg-white p-4">
      <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
      <p className="text-sm font-semibold text-red-700">{CHART_LABEL}</p>
      <div className="mt-3 h-56">
        <ResponsiveContainer width="100%" height="100%">
          {kind === "line" ? (
            <LineChart data={data} margin={{ top: 20, right: 12, bottom: 0, left: -8 }}>
              {axes}
              {tooltip}
              {marker}
              <Line
                dataKey="A"
                stroke={TEAL}
                strokeWidth={2}
                dot={{ r: 4, fill: TEAL, stroke: "#ffffff", strokeWidth: 2 }}
                isAnimationActive={false}
              />
              <Line
                dataKey="B"
                stroke={GRAY}
                strokeWidth={2}
                strokeDasharray="6 4"
                dot={<SquareDot />}
                isAnimationActive={false}
              />
            </LineChart>
          ) : (
            <BarChart data={data} margin={{ top: 20, right: 12, bottom: 0, left: -8 }}>
              {axes}
              {tooltip}
              {marker}
              <Bar dataKey="A" fill={TEAL} radius={[3, 3, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="B" fill={GRAY} radius={[3, 3, 0, 0]} isAnimationActive={false} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      <NumbersTable
        head={["Week", "Group A", "Group B"]}
        rows={data.map((d) => [d.week, format(d.A), format(d.B)])}
      />
    </section>
  );
}

export default function SimulationPage() {
  const [inputs, setInputs] = useState<SimInputs>(DEFAULT_INPUTS);
  const rows = useMemo(() => simulate(inputs), [inputs]);
  // Same 0–max scale idea as Overview: round the top up to the next 5 points
  const refusalTop = Math.ceil(Math.max(5, ...rows.map((r) => r.refusalRatePct ?? 0)) / 5) * 5;

  return (
    <main className="space-y-6 p-4 md:p-8">
      <header>
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold text-gray-900">
          Simulation
          <span className="rounded bg-red-700 px-2 py-0.5 text-base font-bold tracking-widest text-white">
            SIMULATED
          </span>
        </h1>
        <p className="text-gray-700">Made-up households from a simple model. Not real results and not a prediction.</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <Assumptions inputs={inputs} onChange={setInputs} />
        <div className="space-y-4">
          <Legend inputs={inputs} />
          <div className="grid gap-6 xl:grid-cols-2">
            <SimChart
              title="First-pass refusal rate (% of visits)"
              kind="line"
              metric="refusalRatePct"
              format={pct}
              yMax={refusalTop}
              rows={rows}
              inputs={inputs}
            />
            <SimChart
              title="Resolution rate (% of refusals resolved)"
              kind="line"
              metric="resolutionRatePct"
              format={pct}
              yMax={100}
              rows={rows}
              inputs={inputs}
            />
            <SimChart title="SMS sent per week" kind="bar" metric="sms" format={count} rows={rows} inputs={inputs} />
            <SimChart
              title="SMS cost per week (₱)"
              kind="bar"
              metric="smsCostPhp"
              format={php}
              rows={rows}
              inputs={inputs}
            />
          </div>
        </div>
      </div>
    </main>
  );
}
