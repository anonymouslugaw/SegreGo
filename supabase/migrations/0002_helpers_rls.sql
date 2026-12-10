-- 0002_helpers_rls.sql (J1): default-privilege lockdown (ARCHITECTURE.md §5.9), helpers (§5.1)
-- and their grants, row-level security (§6), storage bucket and policies (§7).
-- Frozen once pushed (RULES.md §6).

-- Lockdown (runs once). The PUBLIC default is global, so it is revoked without "in schema";
-- Supabase's anon/authenticated defaults are per-schema. Must come before any function is created.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema public grant  execute on functions to service_role;

-- Helpers
create or replace function manila_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Manila')::date $$;

create or replace function day_name(d date, l lang_code) returns text
language sql immutable as $$
  select case l
    when 'fil' then (array['Lunes','Martes','Miyerkules','Huwebes','Biyernes','Sabado','Linggo'])[extract(isodow from d)::int]
    else            (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[extract(isodow from d)::int]
  end $$;

-- Next date after p_after that is a collection day of the route
create or replace function next_pass_date(p_route_id uuid, p_after date) returns date
language plpgsql stable as $$
declare v_days int[]; d date;
begin
  select collection_days into v_days from routes where id = p_route_id;
  for i in 1..7 loop
    d := p_after + i;
    if extract(isodow from d)::int = any(v_days) then return d; end if;
  end loop;
  return p_after + 7;
end $$;

create or replace function my_crew_id() returns uuid
language sql stable security definer set search_path = public as $$
  select crew_id from profiles where user_id = auth.uid() and role = 'crew' $$;

create or replace function my_barangay_id() returns uuid
language sql stable security definer set search_path = public as $$
  select barangay_id from profiles where user_id = auth.uid() $$;

create or replace function is_coordinator_of(p_barangay uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
                 where user_id = auth.uid() and role in ('coordinator','admin') and barangay_id = p_barangay) $$;

create or replace function crew_can_check(p_route uuid, p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from routes r join route_stops rs on rs.route_id = r.id
                 where r.id = p_route and rs.household_id = p_household and r.crew_id = my_crew_id()) $$;

create or replace function ping() returns int language sql stable as $$ select 1 $$;

-- Row-level security
alter table barangays      enable row level security;
alter table settings       enable row level security;
alter table puroks         enable row level security;
alter table households     enable row level security;
alter table crews          enable row level security;
alter table profiles       enable row level security;
alter table routes         enable row level security;
alter table route_stops    enable row level security;
alter table checks         enable row level security;
alter table oops           enable row level security;
alter table disputes       enable row level security;
alter table strikes        enable row level security;
alter table sms_templates  enable row level security;
alter table reason_phrases enable row level security;
alter table sms_outbox     enable row level security;
alter table sms_inbound    enable row level security;
alter table thanks         enable row level security;
alter table app_errors     enable row level security;

create policy own_profile on profiles for select to authenticated using (user_id = auth.uid());
create policy brgy_read   on barangays for select to authenticated using (id = my_barangay_id());

create policy settings_read  on settings for select to authenticated using (barangay_id = my_barangay_id());
create policy settings_write on settings for update to authenticated
  using (is_coordinator_of(barangay_id)) with check (is_coordinator_of(barangay_id));

create policy puroks_coord      on puroks      for all to authenticated using (is_coordinator_of(barangay_id)) with check (is_coordinator_of(barangay_id));
create policy households_coord  on households  for all to authenticated using (is_coordinator_of(barangay_id)) with check (is_coordinator_of(barangay_id));
create policy crews_coord       on crews       for select to authenticated using (is_coordinator_of(barangay_id));
create policy routes_coord      on routes      for select to authenticated using (is_coordinator_of(barangay_id));
create policy stops_coord       on route_stops for select to authenticated
  using (exists (select 1 from routes r where r.id = route_id and is_coordinator_of(r.barangay_id)));

-- Crew: insert own checks for households on their own routes; read own checks
create policy checks_crew_insert on checks for insert to authenticated
  with check (crew_id = my_crew_id() and crew_can_check(route_id, household_id));
create policy checks_crew_read   on checks for select to authenticated using (crew_id = my_crew_id());
create policy checks_coord_read  on checks for select to authenticated using (is_coordinator_of(barangay_id));

create policy oops_coord      on oops      for select to authenticated using (is_coordinator_of(barangay_id));
create policy disputes_coord  on disputes  for select to authenticated using (is_coordinator_of(barangay_id));
create policy strikes_coord   on strikes   for select to authenticated
  using (exists (select 1 from households h where h.id = household_id and is_coordinator_of(h.barangay_id)));
create policy thanks_coord    on thanks    for select to authenticated
  using (exists (select 1 from households h where h.id = household_id and is_coordinator_of(h.barangay_id)));
create policy outbox_coord    on sms_outbox  for select to authenticated using (is_coordinator_of(barangay_id));
create policy inbound_coord   on sms_inbound for select to authenticated using (is_coordinator_of(barangay_id));
create policy templates_read  on sms_templates  for select to authenticated using (true);
create policy phrases_read    on reason_phrases for select to authenticated using (true);
-- app_errors: no policy, so only the service role (dashboard SQL editor) can read it.

-- Storage: private bucket for garbage-bag photos, path {crew_id}/{check_id}.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('check-photos', 'check-photos', false, 307200, array['image/jpeg'])
on conflict (id) do nothing;

create policy "crew upload own photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'check-photos' and (storage.foldername(name))[1] = my_crew_id()::text);

-- objects.name must be qualified: crews also has a "name" column, and an unqualified
-- name inside the subquery would silently refer to crews.name.
create policy "coordinators read photos" on storage.objects for select to authenticated
  using (bucket_id = 'check-photos'
         and exists (select 1 from crews c
                      where c.id::text = (storage.foldername(objects.name))[1] and is_coordinator_of(c.barangay_id)));

-- Grants. RLS policies and views call these as the signed-in user; everything else stays locked.
grant execute on function ping() to anon, authenticated;
grant execute on function my_crew_id(), my_barangay_id(), is_coordinator_of(uuid),
                         crew_can_check(uuid, uuid), manila_today(), day_name(date, lang_code) to authenticated;
