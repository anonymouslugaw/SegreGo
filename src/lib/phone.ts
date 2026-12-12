// Same logic as supabase/functions/_shared/ (ARCHITECTURE.md §9.4); keep the two in step.

const E164_PH_MOBILE = /^\+639\d{9}$/;
const MASKED = /^\+63 9\*\* \*\*\* \d{4}$/;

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

/**
 * Masks a phone number for display: +63 9** *** 1234 (RULES.md §5.8, §7.5).
 * Already-masked numbers (mock data, §11.3) pass through; null when there is no valid number.
 */
export function maskPhone(input: string | null | undefined): string | null {
  if (!input) return null;
  if (MASKED.test(input)) return input;
  const normalized = normalizePhone(input);
  return normalized ? `+63 9** *** ${normalized.slice(-4)}` : null;
}
