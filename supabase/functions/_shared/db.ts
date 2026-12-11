import { createClient } from "npm:@supabase/supabase-js@2";

/** Reads a secret, and stops the function when it is missing or empty. Never logs the value. */
export function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Edge Function secret ${name} is not set`);
  return value;
}

// The service role bypasses RLS, so this client must never be used before the caller is verified.
export const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});
