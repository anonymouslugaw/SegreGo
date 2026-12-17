// Same logic as src/lib/phone.ts (ARCHITECTURE.md §9.4); keep the two in step.

const E164_PH_MOBILE = /^\+639\d{9}$/;

/**
 * Normalizes a Philippine mobile number to +639XXXXXXXXX.
 * Accepts 09XXXXXXXXX, 639XXXXXXXXX and +639XXXXXXXXX, with spaces or dashes anywhere.
 * Returns null for anything else.
 */
export function normalizePhone(input: string): string | null {
  const s = input.replace(/[\s-]/g, "");
  let candidate: string;
  if (/^09\d{9}$/.test(s)) candidate = `+63${s.slice(1)}`;
  else if (/^639\d{9}$/.test(s)) candidate = `+${s}`;
  else candidate = s;
  return E164_PH_MOBILE.test(candidate) ? candidate : null;
}
