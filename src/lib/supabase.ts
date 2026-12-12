import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Created on first use, so mock mode (VITE_USE_MOCKS=true) runs without Supabase keys.
// Only src/lib/api/ may import this (RULES.md §8.6).
let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error(
      "VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set in .env.local (or set VITE_USE_MOCKS=true)",
    );
  }
  // Default auth storage (localStorage) keeps the crew signed in while offline
  client = createClient(url, anonKey);
  return client;
}
