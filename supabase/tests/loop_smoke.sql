-- loop_smoke.sql: proves the core loop works (ARCHITECTURE.md §15). Part A is J4; J6 to J8 add parts B to D.
-- Paste into the Supabase SQL editor and run as postgres. Everything is rolled back and no SMS is sent.
-- "Success. No rows returned" = every check passed. A red "FAIL: ..." names the first problem.
begin;

-- Test helpers (pg_temp: they vanish with the rollback)
create function pg_temp.sign_in(p_user uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true) $$;

-- Saves a check the way the crew app does: as the TRUCK1 login, behind RLS, safe to repeat
create function pg_temp.crew_check(p_label text, p_at timestamptz, p_reason reason_code, p_id uuid default gen_random_uuid())
returns uuid language plpgsql as $$
declare v_user uuid; v_crew uuid; v_route uuid; v_house uuid;
begin
  select u.id, p.crew_id into v_user, v_crew from auth.users u join profiles p on p.user_id = u.id where u.email = 'truck1@crew.example.com';
  select id into v_route from routes where crew_id = v_crew;
  select id into v_house from households where label = p_label;
  perform pg_temp.sign_in(v_user);
  set local role authenticated;
  insert into checks (id, household_id, crew_id, route_id, checked_at, result, reason)
  values (p_id, v_house, v_crew, v_route, p_at, case when p_reason is null then 'collected' else 'refused' end::check_result, p_reason)
  on conflict (id) do nothing;
  reset role;
  return p_id;
end $$;

-- A P2-014 refusal that is already under dispute (the MALI reply itself is J6)
create function pg_temp.new_dispute(p_on timestamptz, p_ayos boolean, p_next date, p_due timestamptz) returns uuid
language plpgsql as $$
declare v_check uuid := pg_temp.crew_check('P2-014', p_on, 'HALO'); o oops%rowtype; v_id uuid;
begin
  update oops set status = 'disputed', mali_at = now(), ayos_at = case when p_ayos then now() end, next_pass_date = p_next
   where check_id = v_check returning * into o;
  insert into disputes (oops_id, household_id, barangay_id, due_at)
  values (o.id, o.household_id, o.barangay_id, p_due) returning id into v_id;
  return v_id;
end $$;

create function pg_temp.tag_status(p_dispute uuid) returns oops_status language sql as $$
  select o.status from oops o join disputes d on d.oops_id = o.id where d.id = p_dispute $$;

-- ---------------------------------------------------------------------------------------------
-- Part A (J4): refusals, re-checks, disputes, expiry, templates, views, cron jobs, permissions
-- ---------------------------------------------------------------------------------------------
do $$
declare
  v_truck1 uuid; v_coord uuid; v_brgy uuid; v_route uuid;
  v_today date := manila_today(); v_errors int; v_n int; v_text text; v_fn text; v_next text;
  a uuid; b uuid; c uuid; e uuid; o oops%rowtype; d disputes%rowtype; r record;
  d1 uuid; d2 uuid; d3 uuid; d4 uuid; d5 uuid; d6 uuid;
begin
  -- Setup: P2-014 and P1-007 have phones and consent, P1-001 has no phone. No number is ever printed.
  select id into v_truck1 from auth.users where email = 'truck1@crew.example.com';
  select ro.id into v_route from routes ro join profiles p on p.crew_id = ro.crew_id where p.user_id = v_truck1;
  select user_id into v_coord from profiles where role = 'coordinator' limit 1;
  select barangay_id into v_brgy from households where label = 'P2-014';
  select count(*) into v_n from households
   where (label in ('P2-014', 'P1-007') and phone is not null and consent_at is not null) or (label = 'P1-001' and phone is null);
  if num_nulls(v_truck1, v_route, v_coord, v_brgy) > 0 or v_n <> 3 then raise exception 'FAIL: seed data is missing, run the seed first'; end if;
  update households set language = 'fil', sms_opt_out = false where label in ('P2-014', 'P1-007');
  update settings set refusal_strike_points = 1, failed_recheck_strike_points = 2, dispute_timeout_action = 'none' where barangay_id = v_brgy;
  update oops set status = 'expired' where status in ('awaiting_reply', 'recheck_due', 'disputed')
     and household_id in (select id from households where label in ('P2-014', 'P1-007', 'P1-001'));
  select count(*) into v_errors from app_errors;

  -- A1. Refused on Mon Nov 30, synced twice: one tag, 1 strike point, one oops SMS with the exact text
  a := pg_temp.crew_check('P2-014', '2026-11-30 09:00+08', 'HALO');
  perform pg_temp.crew_check('P2-014', '2026-11-30 09:00+08', 'HALO', a);
  select count(*) into v_n from oops where check_id = a;
  select * into o from oops where check_id = a;
  if v_n <> 1 or o.status <> 'awaiting_reply' or o.refused_on <> '2026-11-30' or o.next_pass_date <> '2026-12-03' then
    raise exception 'FAIL: a refusal gave % tags, status %, next pass %', v_n, o.status, o.next_pass_date; end if;
  select string_agg(points || ' ' || kind, ', ') into v_text from strikes where oops_id = o.id;
  if v_text is distinct from '1 refusal' then raise exception 'FAIL: strikes after a refusal: %', v_text; end if;
  select count(*), min(body) into v_n, v_text from sms_outbox where dedupe_key = 'oops:' || a and status = 'queued';
  if v_n <> 1 or v_text <> 'Brgy Maliwanag: Hindi nakolekta ang basura ninyo ngayon. Dahilan: halo ang basa at tuyo. Babalikan sa Huwebes. Reply AYOS kapag naayos, MALI kung mali.' then
    raise exception 'FAIL: oops SMS, % rows: %', v_n, v_text; end if;

  -- A2. No reply, refused again on Thu Dec 3: the old tag expires and a new one opens
  b := pg_temp.crew_check('P2-014', '2026-12-03 09:00+08', 'KULAY');
  if (select status from oops where check_id = a) <> 'expired' or (select status from oops where check_id = b) is distinct from 'awaiting_reply' then
    raise exception 'FAIL: a second normal refusal must expire the old tag and open a new one'; end if;

  -- A3. Re-check refused on Mon Dec 7, synced twice: recheck_failed, 2 more points, one SMS, no new tag
  update oops set status = 'recheck_due', ayos_at = now() where check_id = b returning * into o;
  c := pg_temp.crew_check('P2-014', '2026-12-07 09:00+08', 'KULAY');
  perform pg_temp.crew_check('P2-014', '2026-12-07 09:00+08', 'KULAY', c);
  select string_agg(points || ' ' || kind, ', ' order by points) into v_text from strikes where oops_id = o.id;
  if (select status from oops where id = o.id) <> 'recheck_failed' or v_text is distinct from '1 refusal, 2 failed_recheck' then
    raise exception 'FAIL: failed re-check, tag %, strikes %', (select status from oops where id = o.id), v_text; end if;
  if exists (select 1 from oops where check_id = c) then raise exception 'FAIL: a failed re-check opened a second tag'; end if;
  select count(*), min(body) into v_n, v_text from sms_outbox where dedupe_key in ('recheck_failed:' || c, 'oops:' || c);
  if v_n <> 1 or v_text <> 'Brgy Maliwanag: Hindi pa rin nakolekta sa re-check. Dahilan: mali ang kulay ng supot. Susunod na regular na kolekta: Huwebes.' then
    raise exception 'FAIL: recheck_failed SMS, % rows: %', v_n, v_text; end if;

  -- A4. No consent (P1-007) or no phone (P1-001): the check, tag and strike still save, but no SMS.
  --     Collected on the next pass resolves the tag, from recheck_due and from awaiting_reply.
  update households set consent_at = null where label = 'P1-007';
  for r in select * from (values ('P1-007', true), ('P1-001', false)) as t(label, ayos) loop
    a := pg_temp.crew_check(r.label, '2026-11-30 09:10+08', 'BENTA');
    if not exists (select 1 from oops x join strikes s on s.oops_id = x.id where x.check_id = a) then raise exception 'FAIL: % got no tag or strike', r.label; end if;
    if exists (select 1 from sms_outbox where dedupe_key = 'oops:' || a) then raise exception 'FAIL: SMS queued for % without consent or phone', r.label; end if;
    if r.ayos then update oops set status = 'recheck_due', ayos_at = now() where check_id = a; end if;
    e := pg_temp.crew_check(r.label, '2026-12-03 09:10+08', null);
    select * into o from oops where check_id = a;
    if o.status <> 'resolved' or o.closing_check_id is distinct from e or (select is_recheck from checks where id = e) <> r.ayos then
      raise exception 'FAIL: % collected on the next pass gave tag %', r.label, o.status; end if;
  end loop;

  -- A5. Disputes. d1: the pass is already over. d2: pass today. d3: AYOS came before MALI.
  --     d4, d5: the window has passed. d6: still in time.
  d1 := pg_temp.new_dispute('2026-11-09 09:00+08', false, v_today - 1, now() + interval '1 day');
  d2 := pg_temp.new_dispute('2026-11-12 09:00+08', false, v_today,     now() + interval '1 day');
  d3 := pg_temp.new_dispute('2026-11-16 09:00+08', true,  v_today,     now() + interval '1 day');
  d4 := pg_temp.new_dispute('2026-11-19 09:00+08', false, v_today,     now() - interval '1 minute');
  d5 := pg_temp.new_dispute('2026-11-23 09:00+08', false, v_today,     now() + interval '1 day');
  d6 := pg_temp.new_dispute('2026-11-26 09:00+08', false, v_today,     now() + interval '1 day');
  v_next := day_name(next_pass_date(v_route, v_today), 'fil');

  perform pg_temp.sign_in(v_truck1);
  set local role authenticated;
  begin
    perform decide_dispute(d1, 'overturned');
    raise exception 'FAIL: a crew account decided a dispute';
  exception when raise_exception then
    if sqlerrm <> 'not allowed' then raise; end if;
  end;
  reset role;

  perform pg_temp.sign_in(v_coord);
  set local role authenticated;
  perform decide_dispute(d1, 'overturned', 'crew mistake');
  perform decide_dispute(d1, 'upheld');                        -- already decided: must change nothing
  perform decide_dispute(d2, 'upheld');
  perform decide_dispute(d3, 'upheld');
  reset role;

  select * into d from disputes where id = d1;
  if d.status <> 'overturned' or pg_temp.tag_status(d1) <> 'overturned' or d.decided_by is distinct from v_coord or d.auto_decided or d.note is distinct from 'crew mistake' then
    raise exception 'FAIL: overturn gave dispute %, tag %', d.status, pg_temp.tag_status(d1); end if;
  if exists (select 1 from strikes where oops_id = d.oops_id) then raise exception 'FAIL: strikes are still there after an overturn'; end if;
  if not exists (select 1 from strikes s join disputes x on x.oops_id = s.oops_id where x.id = d2) then raise exception 'FAIL: an overturn removed strikes of another tag'; end if;
  select string_agg(body, ' | ') into v_text from sms_outbox where dedupe_key in ('dispute_overturned:' || d1, 'dispute_upheld:' || d1);
  if v_text is distinct from 'Brgy Maliwanag: Paumanhin, nagkamali kami. Inalis na ang strike at kukunin ang basura ninyo sa ' || v_next || '.' then
    raise exception 'FAIL: apology SMS when the pass is already over: %', v_text; end if;
  if pg_temp.tag_status(d2) <> 'awaiting_reply' or pg_temp.tag_status(d3) <> 'recheck_due' then
    raise exception 'FAIL: upheld must return the tag to its earlier state, got % and %', pg_temp.tag_status(d2), pg_temp.tag_status(d3); end if;
  select body into v_text from sms_outbox where dedupe_key = 'dispute_upheld:' || d2;
  if v_text is distinct from 'Brgy Maliwanag: Sinuri ang MALI ninyo at tama ang tala: halo ang basa at tuyo. Pakiayos bago ang susunod na kolekta, ' || day_name(v_today, 'fil') || '.' then
    raise exception 'FAIL: upheld SMS: %', v_text; end if;

  -- A6. expire_disputes: none decides nothing, uphold and overturn decide only disputes past due_at
  perform expire_disputes();
  if (select status from disputes where id = d4) <> 'pending' then raise exception 'FAIL: timeout action none decided a dispute'; end if;
  update settings set dispute_timeout_action = 'uphold' where barangay_id = v_brgy;
  perform expire_disputes();
  update disputes set due_at = now() - interval '1 minute' where id = d5;
  update settings set dispute_timeout_action = 'overturn' where barangay_id = v_brgy;
  perform expire_disputes();
  if (select status from disputes where id = d4) <> 'upheld' then raise exception 'FAIL: timeout action uphold gave %', (select status from disputes where id = d4); end if;
  select * into d from disputes where id = d5;
  if d.status <> 'overturned' or not d.auto_decided or d.decided_by is not null or exists (select 1 from strikes where oops_id = d.oops_id)
     or not exists (select 1 from sms_outbox where dedupe_key = 'dispute_overturned:' || d5) then
    raise exception 'FAIL: auto-overturn gave %, auto %', d.status, d.auto_decided; end if;
  if (select status from disputes where id = d6) <> 'pending' then raise exception 'FAIL: a dispute that is still in time was decided'; end if;

  -- A7. Tags without a pass expire after more than 7 days, not on day 7
  update oops set next_pass_date = v_today - 7 where id = (select oops_id from disputes where id = d2);
  update oops set next_pass_date = v_today - 8 where id = (select oops_id from disputes where id = d3);
  perform expire_stale_oops();
  if pg_temp.tag_status(d2) <> 'awaiting_reply' or pg_temp.tag_status(d3) <> 'expired' then
    raise exception 'FAIL: expire_stale_oops on day 7: %, on day 8: %', pg_temp.tag_status(d2), pg_temp.tag_status(d3); end if;

  -- A8. Every template fits with the longest values. render_sms raises if it is over 160, has a
  --     non-GSM character or an unfilled placeholder.
  v_n := 0;
  for r in select t.kind, t.language, char_length(render_sms(t.kind, t.language, jsonb_build_object(
             'brgy', repeat('B', 14), 'reason', repeat('r', case t.language when 'fil' then 27 else 28 end),
             'day', case t.language when 'fil' then 'Miyerkules' else 'Wednesday' end, 'hours', '168', 'purok', repeat('P', 12),
             'top', repeat('T', 12), 'rate', '100', 'top_rate', '100', 'delta', '+100'))) as len from sms_templates t loop
    v_n := v_n + 1;
    if r.kind = 'oops' and r.language = 'fil' and r.len <> 160 then raise exception 'FAIL: longest Filipino oops SMS is %, PRD says 160', r.len; end if;
  end loop;
  if v_n <> 26 or (select count(*) from reason_phrases) <> 10 then raise exception 'FAIL: % templates, want 26 (and 10 phrases)', v_n; end if;
  select string_agg(sms_phrase, ', ') into v_text from reason_phrases where sms_phrase ~ '[^A-Za-z0-9ñÑ .,:;!?''()%+/@&#*=<>-]';
  if v_text is not null then raise exception 'FAIL: non-GSM characters in phrases: %', v_text; end if;

  -- A9. Views, on the empty week of Jan 5: 6 first passes with 3 refusals; tags: 1 resolved, 1 failed re-check, 1 overturned
  a := pg_temp.crew_check('P2-101', '2026-01-05 09:00+08', 'HALO');
  perform pg_temp.crew_check('P2-102', '2026-01-05 09:01+08', 'KULAY');
  perform pg_temp.crew_check('P2-103', '2026-01-05 09:02+08', null);
  perform pg_temp.crew_check('P2-104', '2026-01-05 09:03+08', null);
  update oops set status = 'recheck_due' where check_id = a;
  perform pg_temp.crew_check('P2-101', '2026-01-08 09:00+08', 'HALO');
  perform pg_temp.crew_check('P2-102', '2026-01-08 09:01+08', null);
  b := pg_temp.crew_check('P2-104', '2026-01-08 09:03+08', 'BENTA');
  update oops set status = 'overturned' where check_id = b;
  perform pg_temp.sign_in(v_coord);
  set local role authenticated;
  select * into r from purok_weekly where week_start = '2026-01-05';
  if r.purok_name is distinct from '2' or r.first_pass_checks <> 6 or r.first_pass_refusals <> 3 or r.refusal_rate_pct <> 50.0 then
    raise exception 'FAIL: purok_weekly: %', r; end if;
  select * into r from resolution_weekly where week_start = '2026-01-05';
  if r.tags is distinct from 2 or r.resolved <> 1 or r.closed <> 2 or r.still_open <> 0 or r.resolution_rate_pct <> 50.0 then
    raise exception 'FAIL: resolution_weekly: %', r; end if;
  reset role;
  perform pg_temp.sign_in(v_truck1);
  set local role authenticated;
  select (select count(*) from purok_weekly) + (select count(*) from resolution_weekly) into v_n;
  reset role;
  if v_n <> 0 then raise exception 'FAIL: a crew account sees % dashboard rows', v_n; end if;

  -- A10. Both cron jobs are scheduled
  select string_agg(jobname || ' ' || schedule, ', ' order by jobname) into v_text from cron.job where active and jobname in ('expire-disputes', 'expire-oops');
  if v_text is distinct from 'expire-disputes 5 * * * *, expire-oops 10 16 * * *' then raise exception 'FAIL: cron jobs: %', v_text; end if;

  -- A11. Signed-in users reach decide_dispute and the views, nothing internal. anon reaches none of it
  foreach v_fn in array array['render_sms(sms_kind,lang_code,jsonb)', 'enqueue_sms(uuid,sms_kind,jsonb,text,text,uuid,lang_code)', 'checks_after_insert()',
                              'apply_dispute_decision(uuid,dispute_status,text,boolean,uuid)', 'expire_disputes()', 'expire_stale_oops()'] loop
    if has_function_privilege('anon', v_fn, 'execute') or has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception 'FAIL: signed-in users can call %', v_fn; end if;
  end loop;
  if has_function_privilege('anon', 'decide_dispute(uuid,dispute_status,text)', 'execute')
     or has_table_privilege('anon', 'purok_weekly', 'select') or has_table_privilege('anon', 'resolution_weekly', 'select') then
    raise exception 'FAIL: anon can reach disputes or the views'; end if;

  -- A12. enqueue_sms never raises, it logs. So the whole run must leave no new app_errors
  select count(*) - v_errors into v_n from app_errors;
  if v_n <> 0 then raise exception 'FAIL: % new app_errors rows, first: %', v_n, (select context from app_errors order by id desc limit 1); end if;
end $$;

rollback;
