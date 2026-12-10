-- 0003_table_grants.sql (J1 fix): table privileges for the Data API roles.
-- 0001 assumed Supabase's automatic table grants, but this project has them off, so even
-- coordinators got "permission denied". Least privilege: authenticated gets exactly what the
-- ARCHITECTURE.md §6 policies allow, anon gets no table access, and RLS still filters rows.
-- Later migrations that add views must grant select on them to authenticated themselves.

-- Start from a known state, whatever the dashboard setting did.
revoke all on all tables in schema public from anon, authenticated;

-- Read: every table with a select policy in §6 (app_errors has none and stays service-role only).
grant select on profiles, barangays, settings, puroks, households, crews, routes, route_stops,
                checks, oops, disputes, strikes, thanks, sms_outbox, sms_inbound,
                sms_templates, reason_phrases
  to authenticated;

-- Write: only where §6 has a write policy.
grant update                 on settings           to authenticated;  -- settings_write
grant insert, update, delete on puroks, households to authenticated;  -- puroks_coord, households_coord (for all)
grant insert                 on checks             to authenticated;  -- checks_crew_insert (sync upsert, ON CONFLICT DO NOTHING)

-- Edge Functions and scripts use the service role, which bypasses RLS but still needs privileges.
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;  -- app_errors identity
alter default privileges in schema public grant all on tables    to service_role;
alter default privileges in schema public grant all on sequences to service_role;
