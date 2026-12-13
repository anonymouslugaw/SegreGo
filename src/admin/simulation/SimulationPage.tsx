import { useMemo } from "react";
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

type Metric = "refusalRatePct" | "resolutionRatePct" | "sms" | "smsCostPhp";

const pct = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)}%`);
const share = (fraction: number) => `${Math.round(fraction * 1000) / 10}%`;
const php = (n: number | null) => (n === null ? "—" : `₱${n.toFixed(2)}`);
const count = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-PH"));

/** "Puroks 1–3" style names for the two groups; Group A is the first half (as in simulate.ts). */
function groupNames(inputs: SimInputs): { A: string; B: string } {
  const lastA = Math.ceil(inputs.puroks / 2);
  const range = (from: number, to: number) => (from === to ? `Purok ${from}` : `Puroks ${from}–${to}`);
  return {
    A: `Group A · ${range(1, lastA)}, SMS from week 1`,
    B: `Group B · ${range(lastA + 1, inputs.puroks)}, SMS from week ${inputs.groupBSmsFromWeek}`,
  };
}

/** Group B's dots are squares, so the two lines differ by shape as well as colour and dash. */
function SquareDot({ cx, cy }: { cx?: number; cy?: number }) {
  if (cx === undefined || cy === undefined) return null;
  return <rect x={cx - 4} y={cy - 4} width={8} height={8} fill={GRAY} stroke="#ffffff" strokeWidth={1.5} />;
}

function Assumptions({ inputs }: { inputs: SimInputs }) {
  const names = groupNames(inputs);
  const items: [string, string][] = [
    ["Households", `${count(inputs.households)}, split evenly over the puroks`],
    ["Puroks", `${inputs.puroks}`],
    ["Group A", names.A.replace("Group A · ", "")],
    ["Group B", names.B.replace("Group B · ", "") + "; log-only before that"],
    ["Weeks", `${inputs.weeks}`],
    ["Collection days per week", `${inputs.visitsPerWeek}`],
    ["First-pass refusal rate without SMS", share(inputs.baselineRefusal)],
    ["Refusal texts that get a reply", share(inputs.replyRate)],
    ["Replies that are AYOS (the rest MALI)", share(inputs.ayosShare)],
    ["AYOS households that pass the re-check", share(inputs.recheckPass)],
    ["Drop in refusals with SMS", `${share(inputs.effect)}: none in a purok's 1st SMS week, full by its 4th`],
    ["Cost per SMS", `${php(inputs.smsCostPhp)} (reference price)`],
    ["Random seed", `${inputs.seed} (same inputs always give the same charts)`],
  ];
  return (
    <aside className="rounded-lg border border-gray-300 bg-gray-50 p-4">
      <h2 className="text-lg font-semibold text-gray-900">Assumptions</h2>
      <dl className="mt-3 space-y-2 text-sm">
        {items.map(([term, value]) => (
          <div key={term}>
            <dt className="text-gray-700">{term}</dt>
            <dd className="font-medium text-gray-900">{value}</dd>
          </div>
        ))}
      </dl>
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
  const inputs = DEFAULT_INPUTS;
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
        <Assumptions inputs={inputs} />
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
