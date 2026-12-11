-- j3_checks.sql (J3): proves the crew API in 0004_crew_api.sql works (BUILD_PLAN.md J3 checklist).
-- Paste into the Supabase SQL editor and run as postgres. Everything is rolled back.
-- "Success. No rows returned" = every check passed. A red "FAIL: ..." names the first problem.
begin;

do $$
declare
  v_t1 uuid; v_t2 uuid; v_coord uuid;                -- login ids
  v_c1 uuid; v_c2 uuid; v_r1 uuid; v_r2 uuid;        -- crew and route ids
  v_h1 uuid; v_h2 uuid; v_h4 uuid; v_brgy uuid;      -- P1-001, P1-002, P4-001
  v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_c uuid := gen_random_uuid();
  v_d uuid := gen_random_uuid(); v_in1 uuid; v_in2 uuid;
  v_today date := manila_today(); v_n int; v_base int; v_base30 int; v_fn text; c checks%rowtype; r record;
begin
  select id into v_t1 from auth.users where email = 'truck1@crew.example.com';
  select id into v_t2 from auth.users where email = 'truck2@crew.example.com';
  select user_id into v_coord from profiles where role = 'coordinator' limit 1;
  select crew_id into v_c1 from profiles where user_id = v_t1;
  select crew_id into v_c2 from profiles where user_id = v_t2;
  select id into v_r1 from routes where crew_id = v_c1;
  select id into v_r2 from routes where crew_id = v_c2;
  select id, barangay_id into v_h1, v_brgy from households where label = 'P1-001';
  select id into v_h2 from households where label = 'P1-002';
  select id into v_h4 from households where label = 'P4-001';
  if num_nulls(v_t1, v_t2, v_coord, v_c1, v_c2, v_r1, v_r2, v_h1, v_h2, v_h4) > 0 then
    raise exception 'FAIL: seed data is missing, run the seed first';
  end if;

  -- 1. Result names and types are exactly ARCHITECTURE.md §5.6 (so no phone column either)
  for r in select * from (values
    ('get_crew_route(date,boolean)', 'TABLE(route_id uuid, household_id uuid, seq integer, label text, address_hint text, purok_name text, is_recheck boolean, recheck_reason reason_code, last_result check_result)'),
    ('get_sync_receipts(uuid[])',    'TABLE(check_id uuid, is_recheck boolean, oops_id uuid, sms_status sms_status)'),
    ('get_crew_thanks(integer)',     'integer'),
    ('set_check_photo(uuid,text)',   'void')) as t(fn, want)
  loop
    if replace(pg_get_function_result(('public.' || r.fn)::regprocedure), 'public.', '') <> r.want then
      raise exception 'FAIL: % returns %', r.fn, pg_get_function_result(('public.' || r.fn)::regprocedure);
    end if;
    if has_function_privilege('anon', 'public.' || r.fn, 'execute')
       or not has_function_privilege('authenticated', 'public.' || r.fn, 'execute') then
      raise exception 'FAIL: wrong execute grants on %', r.fn;
    end if;
  end loop;

  -- 2. TRUCK1 route
  perform set_config('request.jwt.claim.sub', v_t1::text, true),
          set_config('request.jwt.claims', json_build_object('sub', v_t1, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from get_crew_route('2026-12-14') where purok_name in ('1','2','3');
  if v_n <> 600 then raise exception 'FAIL: TRUCK1 Monday returned % rows, want 600', v_n; end if;
  select count(*) into v_n from get_crew_route('2026-12-15');
  if v_n <> 0 then raise exception 'FAIL: TRUCK1 Tuesday returned % rows, want 0', v_n; end if;
  select count(*) into v_n from get_crew_route('2026-12-15', p_force => true);
  if v_n <> 600 then raise exception 'FAIL: TRUCK1 forced Tuesday returned % rows, want 600', v_n; end if;
  select count(*) into v_n from households;
  if v_n <> 0 then raise exception 'FAIL: a crew account can read % households directly', v_n; end if;

  -- 3. Same check sent twice leaves one row; the server fills the rest.
  --    17:00 UTC on Dec 1 is already Dec 2 in Manila.
  for i in 1..2 loop
    insert into checks (id, household_id, crew_id, route_id, checked_at, result, reason, photo_path, device_id)
    values (v_a, v_h1, v_c1, v_r1, '2026-12-01 17:00:00+00', 'refused', 'HALO', null, 'j3-test')
    on conflict (id) do nothing;
  end loop;
  select count(*) into v_n from checks where id = v_a;
  if v_n <> 1 then raise exception 'FAIL: same check twice left % rows, want 1', v_n; end if;
  select * into c from checks where id = v_a;
  if c.local_date <> '2026-12-02' or c.barangay_id is distinct from v_brgy or c.is_recheck then
    raise exception 'FAIL: trigger values: local_date %, is_recheck %, barangay ok %', c.local_date, c.is_recheck, c.barangay_id = v_brgy;
  end if;

  -- 4. A phone clock set to the future is pulled back to now
  insert into checks (id, household_id, crew_id, route_id, checked_at, result)
  values (v_b, v_h1, v_c1, v_r1, now() + interval '2 days', 'collected');
  select * into c from checks where id = v_b;
  if c.checked_at > now() or c.local_date <> v_today then
    raise exception 'FAIL: a future check was stored on %', c.local_date;
  end if;
  if (select last_result from get_crew_route(v_today, true) where household_id = v_h1) is distinct from 'collected' then
    raise exception 'FAIL: last_result does not show today''s check';
  end if;

  -- 5. TRUCK1 can't record for a TRUCK2 household, or as TRUCK2
  begin
    insert into checks (id, household_id, crew_id, route_id, checked_at, result)
    values (gen_random_uuid(), v_h4, v_c1, v_r1, now(), 'collected');
    raise exception 'FAIL: TRUCK1 recorded a check for a TRUCK2 household';
  exception when insufficient_privilege then null;  -- the RLS refusal we want
  end;
  begin
    insert into checks (id, household_id, crew_id, route_id, checked_at, result)
    values (gen_random_uuid(), v_h4, v_c2, v_r2, now(), 'collected');
    raise exception 'FAIL: TRUCK1 recorded a check as TRUCK2';
  exception when insufficient_privilege then null;  -- the RLS refusal we want
  end;

  -- 6. Re-check: the server decides, not the phone
  insert into checks (id, household_id, crew_id, route_id, checked_at, result, reason)
  values (v_c, v_h2, v_c1, v_r1, now() - interval '3 days', 'refused', 'KULAY');
  reset role;
  insert into oops (check_id, household_id, barangay_id, reason, status, refused_on, next_pass_date)
  values (v_c, v_h2, v_brgy, 'KULAY', 'recheck_due', v_today - 3, v_today)
  on conflict (check_id) do update set status = 'recheck_due', next_pass_date = v_today;  -- 0006 will already have made it
  set local role authenticated;
  select * into r from get_crew_route(v_today, true) where household_id = v_h2;
  if not r.is_recheck or r.recheck_reason is distinct from 'KULAY' then
    raise exception 'FAIL: the route does not show P1-002 as a KULAY re-check';
  end if;
  insert into checks (id, household_id, crew_id, route_id, checked_at, result)
  values (v_d, v_h2, v_c1, v_r1, now(), 'collected');

  -- 7. Receipts: own checks only
  select * into r from get_sync_receipts(array[v_d]);
  if r.check_id is distinct from v_d or r.is_recheck is distinct from true then raise exception 'FAIL: receipt for the re-check is wrong'; end if;
  if (select oops_id from get_sync_receipts(array[v_c])) is null then raise exception 'FAIL: receipt has no oops_id'; end if;

  -- 8. Photo path: only {crew_id}/{check_id}.jpg is accepted
  perform set_check_photo(v_a, 'somewhere/else.jpg');
  if (select photo_path from checks where id = v_a) is not null then raise exception 'FAIL: a wrong photo path was accepted'; end if;
  perform set_check_photo(v_a, v_c1 || '/' || v_a || '.jpg');
  if (select photo_path from checks where id = v_a) is distinct from v_c1 || '/' || v_a || '.jpg' then
    raise exception 'FAIL: the right photo path was not saved';
  end if;

  -- 9. Thanks: own crew, last 7 days by default
  v_base := get_crew_thanks(); v_base30 := get_crew_thanks(30);
  reset role;
  insert into sms_inbound (gateway_message_id, from_phone, body, received_at)
  values ('j3-' || v_a, 'test', 'SALAMAT', now()) returning id into v_in1;
  insert into sms_inbound (gateway_message_id, from_phone, body, received_at)
  values ('j3-' || v_b, 'test', 'SALAMAT', now()) returning id into v_in2;
  insert into thanks (inbound_id, household_id, crew_id, created_at)
  values (v_in1, v_h1, v_c1, now()), (v_in2, v_h1, v_c1, now() - interval '10 days');
  set local role authenticated;
  if get_crew_thanks() <> v_base + 1 or get_crew_thanks(30) <> v_base30 + 2 then
    raise exception 'FAIL: thanks count is wrong';
  end if;

  -- 10. TRUCK2 gets its own Tuesday route and nothing of TRUCK1's
  reset role;
  perform set_config('request.jwt.claim.sub', v_t2::text, true),
          set_config('request.jwt.claims', json_build_object('sub', v_t2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_n from get_crew_route('2026-12-15') where purok_name in ('4','5','6');
  if v_n <> 600 then raise exception 'FAIL: TRUCK2 Tuesday returned % rows, want 600', v_n; end if;
  if exists (select 1 from get_sync_receipts(array[v_a, v_d])) then raise exception 'FAIL: TRUCK2 can read TRUCK1 receipts'; end if;
  perform set_check_photo(v_c, v_c1 || '/' || v_c || '.jpg');
  reset role;
  if (select photo_path from checks where id = v_c) is not null then raise exception 'FAIL: TRUCK2 changed a TRUCK1 check'; end if;

  -- 11. A coordinator is not a crew account
  perform set_config('request.jwt.claim.sub', v_coord::text, true),
          set_config('request.jwt.claims', json_build_object('sub', v_coord, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform count(*) from get_crew_route();
    raise exception 'FAIL: a coordinator can call get_crew_route';
  exception when raise_exception then
    if sqlerrm <> 'not a crew account' then raise; end if;
  end;
  reset role;
end $$;

rollback;
