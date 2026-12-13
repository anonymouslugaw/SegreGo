import { describe, expect, it } from "vitest";
import { DEFAULT_INPUTS, simulate, type SimGroup, type SimWeekRow } from "./simulate";

/** First-pass refusal rate of one group over all weeks, in percent. */
function overallRefusalPct(rows: SimWeekRow[], group: SimGroup): number {
  const mine = rows.filter((r) => r.group === group);
  const refusals = mine.reduce((sum, r) => sum + r.refusals, 0);
  const visits = mine.reduce((sum, r) => sum + r.visits, 0);
  return (100 * refusals) / visits;
}

describe("simulate", () => {
  it("gives identical output for the same inputs and seed", () => {
    expect(simulate({ ...DEFAULT_INPUTS })).toEqual(simulate({ ...DEFAULT_INPUTS }));
  });

  it("with the effect at 0%, keeps the SMS and log-only groups within 2 points", () => {
    const rows = simulate({ ...DEFAULT_INPUTS, effect: 0 });
    const gap = Math.abs(overallRefusalPct(rows, "A") - overallRefusalPct(rows, "B"));
    expect(gap).toBeLessThanOrEqual(2);
  });
});
