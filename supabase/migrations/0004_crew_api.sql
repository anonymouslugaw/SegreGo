-- 0004_crew_api.sql (J3): the sync API for the crew app. checks_before_insert and its trigger
-- (ARCHITECTURE.md §5.3), crew RPCs (§5.6) and their grants (§5.9). Frozen once pushed (RULES.md §6).
-- checks_after_insert (oops tags, strikes, SMS) comes in 0006_loop.sql.

-- The phone records what the crew saw; the server fills in barangay, Manila date and re-check.
create or replace function checks_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select barangay_id into new.barangay_id from households where id = new.household_id;
  new.checked_at := least(new.checked_at, now());   -- a phone with a clock set in the future can't create future checks
  new.local_date := (new.checked_at at time zone 'Asia/Manila')::date;
  new.is_recheck := exists (select 1 from oops o
                            where o.household_id = new.household_id
                              and o.status = 'recheck_due'
                              and o.next_pass_date <= new.local_date);
  new.synced_at := now();
  return new;
end $$;

create trigger checks_before_insert before insert on checks
for each row execute function checks_before_insert();

-- Crew RPCs. Crew accounts can't read households, crews or routes (RLS), so these run as the
-- owner and limit every row to my_crew_id(). They never return phone numbers.
create or replace function get_crew_route(p_date date default null, p_force boolean default false)
returns table (route_id uuid, household_id uuid, seq int, label text, address_hint text,
               purok_name text, is_recheck boolean, recheck_reason reason_code, last_result check_result)
language plpgsql stable security definer set search_path = public as $$
declare v_crew uuid := my_crew_id(); v_date date := coalesce(p_date, manila_today());
begin
  if v_crew is null then raise exception 'not a crew account'; end if;
  return query
  select r.id, h.id, rs.seq, h.label, h.address_hint, p.name,
         exists (select 1 from oops o where o.household_id = h.id and o.status = 'recheck_due' and o.next_pass_date <= v_date),
         (select o.reason from oops o where o.household_id = h.id and o.status = 'recheck_due' order by o.created_at desc limit 1),
         (select c.result from checks c where c.household_id = h.id and c.local_date = v_date order by c.checked_at desc limit 1)
    from routes r
    join route_stops rs on rs.route_id = r.id
    join households h  on h.id = rs.household_id
    join puroks p      on p.id = h.purok_id
   where r.crew_id = v_crew
     and (p_force or extract(isodow from v_date)::int = any(r.collection_days))
   order by r.name, rs.seq;
end $$;

create or replace function get_sync_receipts(p_ids uuid[])
returns table (check_id uuid, is_recheck boolean, oops_id uuid, sms_status sms_status)
language sql stable security definer set search_path = public as $$
  select c.id, c.is_recheck, o.id,
         (select so.status from sms_outbox so
           where so.dedupe_key in ('oops:' || c.id, 'recheck_failed:' || c.id) limit 1)
    from checks c left join oops o on o.check_id = c.id
   where c.id = any(p_ids) and c.crew_id = my_crew_id() $$;

create or replace function get_crew_thanks(p_days int default 7) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from thanks
   where crew_id = my_crew_id() and created_at >= now() - make_interval(days => p_days) $$;

create or replace function set_check_photo(p_check_id uuid, p_path text) returns void
language sql security definer set search_path = public as $$
  update checks set photo_path = p_path
   where id = p_check_id and crew_id = my_crew_id() and photo_path is null
     and p_path = my_crew_id()::text || '/' || p_check_id::text || '.jpg' $$;

-- Grants (0002 turned off the automatic ones)
grant execute on function get_crew_route(date, boolean), get_sync_receipts(uuid[]),
                         get_crew_thanks(int), set_check_photo(uuid, text) to authenticated;
