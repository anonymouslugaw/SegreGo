import { describe, expect, it } from "vitest";
import { maskPhone, normalizePhone } from "./phone";

// Made-up numbers in the 0917-000-xxxx shape; never real ones (RULES.md §7.5)
describe("normalizePhone", () => {
  it.each([
    ["09170001234", "+639170001234"],
    ["639170001234", "+639170001234"],
    ["+639170001234", "+639170001234"],
    ["0917 000 1234", "+639170001234"],
    ["0917-000-1234", "+639170001234"],
    ["+63 917 000 1234", "+639170001234"],
    [" 09170001234 ", "+639170001234"],
  ])("accepts %j", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    [""],
    ["0917000123"], // too short
    ["091700012345"], // too long
    ["08170001234"], // not a mobile prefix
    ["+638170001234"],
    ["9170001234"], // missing leading 0
    ["+6309170001234"],
    ["(0917) 000 1234"], // only spaces and dashes are stripped
    ["0917.000.1234"],
    ["+1 917 000 1234"],
    ["0917abc1234"],
  ])("rejects %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });
});

describe("maskPhone", () => {
  it("keeps only the last four digits", () => {
    expect(maskPhone("09170001234")).toBe("+63 9** *** 1234");
    expect(maskPhone("+639170005678")).toBe("+63 9** *** 5678");
  });

  it("passes an already-masked number through", () => {
    expect(maskPhone("+63 9** *** 0001")).toBe("+63 9** *** 0001");
  });

  it("returns null when there is no valid number", () => {
    expect(maskPhone(null)).toBeNull();
    expect(maskPhone(undefined)).toBeNull();
    expect(maskPhone("")).toBeNull();
    expect(maskPhone("12345")).toBeNull();
  });
});
