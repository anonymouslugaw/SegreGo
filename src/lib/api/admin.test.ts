import { describe, expect, it } from "vitest";
import { addDays, weekStartOf } from "./admin";

// The dashboard groups by week the same way Postgres date_trunc('week', ...) does: weeks start Monday.
describe("week helpers", () => {
  it("adds and subtracts days across month and year ends", () => {
    expect(addDays("2026-12-13", 1)).toBe("2026-12-14");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-12-01", -1)).toBe("2026-11-30");
    expect(addDays("2026-12-13", -21)).toBe("2026-11-22");
  });

  it("gives the Monday of the week for every weekday", () => {
    expect(weekStartOf("2026-12-07")).toBe("2026-12-07"); // Monday stays put
    expect(weekStartOf("2026-12-10")).toBe("2026-12-07"); // Thursday
    expect(weekStartOf("2026-12-13")).toBe("2026-12-07"); // Sunday belongs to the week before it
    expect(weekStartOf("2027-01-02")).toBe("2026-12-28"); // a week that crosses New Year
  });
});
