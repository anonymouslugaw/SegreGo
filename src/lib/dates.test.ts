import { describe, expect, it } from "vitest";
import { formatManila, isoWeekday, manilaToday } from "./dates";

describe("manilaToday", () => {
  it("rolls over at Manila midnight, not UTC midnight", () => {
    // 15:59 UTC = 23:59 Manila; 16:00 UTC = 00:00 next day in Manila
    expect(manilaToday(new Date("2026-12-12T15:59:00Z"))).toBe("2026-12-12");
    expect(manilaToday(new Date("2026-12-12T16:00:00Z"))).toBe("2026-12-13");
  });
});

describe("formatManila", () => {
  it("shows timestamps in Manila time", () => {
    expect(formatManila("2026-12-12T16:30:00Z", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }))
      .toBe("00:30");
  });

  it("keeps a bare date on its own calendar day", () => {
    expect(formatManila("2026-12-14", { year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA"))
      .toBe("2026-12-14");
  });

  it("throws on an invalid date instead of printing 'Invalid Date'", () => {
    expect(() => formatManila("not a date")).toThrow(/not a valid date/);
  });
});

describe("isoWeekday", () => {
  it("numbers Monday 1 to Sunday 7", () => {
    expect(isoWeekday("2026-12-14")).toBe(1); // Monday
    expect(isoWeekday("2026-12-17")).toBe(4); // Thursday
    expect(isoWeekday("2026-12-20")).toBe(7); // Sunday
  });

  it("throws on anything but YYYY-MM-DD", () => {
    expect(() => isoWeekday("14/12/2026")).toThrow(/YYYY-MM-DD/);
  });
});
