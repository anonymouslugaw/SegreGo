import { percent } from "../../lib/api/admin";

// Simulation mode (ARCHITECTURE.md §10.1, PRD G5). A pure function: no database, no clock,
// and the same inputs always give the same numbers. Every output is SIMULATED, never real data.
//
// Two fixed groups of puroks (a staggered rollout):
//   Group A = first half of the puroks (Puroks 1–3): SMS from week 1.
//   Group B = second half (Puroks 4–6): log-only until `groupBSmsFromWeek`, then SMS too.

export interface SimInputs {
  households: number;
  puroks: number;
  weeks: number;
  visitsPerWeek: number; // collection days per week
  baselineRefusal: number; // first-pass refusal rate without SMS, 0–1
  replyRate: number; // share of SMS refusals that get a reply, 0–1
  ayosShare: number; // share of replies that are AYOS (the rest are MALI), 0–1
  recheckPass: number; // share of AYOS households that pass the re-check, 0–1
  effect: number; // drop in refusals once SMS has fully worked, 0–1 (slider 0–0.4)
  groupBSmsFromWeek: number; // week Group B starts getting SMS
  smsCostPhp: number; // reference price per outgoing SMS
  seed: number;
}

export const DEFAULT_INPUTS: SimInputs = {
  households: 1200,
  puroks: 6,
  weeks: 8,
  visitsPerWeek: 2,
  baselineRefusal: 0.15,
  replyRate: 0.5,
  ayosShare: 0.85,
  recheckPass: 0.8,
  effect: 0.2,
  groupBSmsFromWeek: 5,
  smsCostPhp: 0.56,
  seed: 42,
};

export type SimGroup = "A" | "B";

export interface SimWeekRow {
  week: number; // 1-based
  group: SimGroup;
  smsOn: boolean; // whether this group got SMS this week
  visits: number;
  refusals: number;
  refusalRatePct: number | null; // first-pass refusals / visits
  resolvable: number; // refusals that have a next visit inside the simulation
  resolved: number;
  resolutionRatePct: number | null; // resolved / resolvable
  sms: number; // outgoing texts caused by this week's refusals
  smsCostPhp: number;
}

/** Seeded random numbers in [0, 1) (mulberry32). Own copy: the mock module builds all its fake data on import. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Week the group's SMS starts. */
function smsStartWeek(group: SimGroup, inputs: SimInputs): number {
  return group === "A" ? 1 : inputs.groupBSmsFromWeek;
}

/**
 * How much of the full effect applies in a week. Nothing in the first SMS week (behaviour can
 * only change after the first texts arrive), then a straight line to 100% by the 4th SMS week.
 */
function effectInWeek(week: number, group: SimGroup, inputs: SimInputs): number {
  const smsWeek = week - smsStartWeek(group, inputs) + 1; // 1 = first week with SMS
  if (smsWeek <= 0) return 0;
  return inputs.effect * Math.min(1, (smsWeek - 1) / 3);
}

export function simulate(inputs: SimInputs): SimWeekRow[] {
  const rand = mulberry32(inputs.seed);
  const totalVisits = inputs.weeks * inputs.visitsPerWeek;

  const rows: SimWeekRow[] = [];
  const rowOf = (week: number, group: SimGroup): SimWeekRow => {
    const row = rows[(week - 1) * 2 + (group === "A" ? 0 : 1)];
    if (!row) throw new Error(`simulate: no row for week ${week}, group ${group}`);
    return row;
  };
  for (let week = 1; week <= inputs.weeks; week++) {
    for (const group of ["A", "B"] as const) {
      rows.push({
        week,
        group,
        smsOn: week >= smsStartWeek(group, inputs),
        visits: 0,
        refusals: 0,
        refusalRatePct: null,
        resolvable: 0,
        resolved: 0,
        resolutionRatePct: null,
        sms: 0,
        smsCostPhp: 0,
      });
    }
  }

  for (let h = 0; h < inputs.households; h++) {
    // Households are split evenly over the puroks; the first half of the puroks is Group A
    const purok = Math.floor((h * inputs.puroks) / inputs.households);
    const group: SimGroup = purok < inputs.puroks / 2 ? "A" : "B";
    // 20% of households make most mistakes (x2.5); the rest x0.625, so the average stays 1.0
    const factor = rand() < 0.2 ? 2.5 : 0.625;

    // First, every visit's first-pass result
    const refused: boolean[] = [];
    for (let v = 0; v < totalVisits; v++) {
      const week = Math.floor(v / inputs.visitsPerWeek) + 1;
      const p = inputs.baselineRefusal * factor * (1 - effectInWeek(week, group, inputs));
      refused.push(rand() < p);
    }

    // Then what happens after each refusal
    for (let v = 0; v < totalVisits; v++) {
      const week = Math.floor(v / inputs.visitsPerWeek) + 1;
      const row = rowOf(week, group);
      row.visits++;
      if (!refused[v]) continue;
      row.refusals++;

      const hasNextVisit = v + 1 < totalVisits;
      const nextCollected = hasNextVisit && !refused[v + 1];
      let resolved = nextCollected;
      if (row.smsOn) {
        row.sms++; // refusal notice
        if (rand() < inputs.replyRate) {
          row.sms++; // AYOS or MALI acknowledgement
          if (rand() < inputs.ayosShare) {
            resolved = rand() < inputs.recheckPass;
            if (!resolved) row.sms++; // "re-check failed"
          } else {
            row.sms++; // dispute result (upheld or overturned)
          }
        }
      }
      // A refusal on the very last visit has no next visit yet: leave it out of the resolution rate
      if (hasNextVisit) {
        row.resolvable++;
        if (resolved) row.resolved++;
      }
    }
  }

  for (const row of rows) {
    row.refusalRatePct = percent(row.refusals, row.visits);
    row.resolutionRatePct = percent(row.resolved, row.resolvable);
    row.smsCostPhp = Math.round(row.sms * inputs.smsCostPhp * 100) / 100;
  }
  return rows;
}
