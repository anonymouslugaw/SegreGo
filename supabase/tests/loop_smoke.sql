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

-- ---------------------------------------------------------------------------------------------
-- Part B (J6): resident replies, calling handle_inbound the way sms-webhook does
-- ---------------------------------------------------------------------------------------------
-- Call it in its own statement: a query in the same statement still sees the data from before it ran.
-- Stores a reply from a household's own number (safe to repeat with the same p_mid, like a webhook retry)
-- and handles it. Returns handle_inbound's result.
create function pg_temp.reply(p_label text, p_body text, p_mid text default null) returns text
language plpgsql as $$
declare v_mid text := 'smoke:' || coalesce(p_mid, gen_random_uuid()::text); v_id uuid;
begin
  insert into sms_inbound (gateway_message_id, from_phone, body, received_at)
  select v_mid, phone, p_body, now() from households where label = p_label
  on conflict (gateway_message_id) do nothing;
  select id into v_id from sms_inbound where gateway_message_id = v_mid;
  return handle_inbound(v_id);
end $$;

-- SMS of one kind queued for a household in this run (rows made in this transaction all have created_at = now())
create function pg_temp.queued(p_label text, p_kind sms_kind) returns int language sql as $$
  select count(*)::int from sms_outbox o join households h on h.id = o.household_id
   where h.label = p_label and o.kind = p_kind and o.created_at = now() $$;

create function pg_temp.body(p_dedupe text) returns text language sql as $$
  select body from sms_outbox where dedupe_key = p_dedupe $$;

do $$
declare
  v_h uuid; v_brgy uuid; v_route uuid; v_crew uuid; v_today date := manila_today(); v_next date; v_past date;
  v_errors int; v_n int; v_res text; v_in uuid; v_kind sms_kind; a uuid; t1 uuid; t2 uuid; t3 uuid; d disputes%rowtype; r record;
begin
  -- Setup: P2-014 (a team phone) with no open tag, no AYOS this month, texts on, today's help not sent yet.
  -- Part A ran first in this transaction, so its tags are cleared here too. No number or SMS body from
  -- sms_inbound is ever printed.
  select h.id, h.barangay_id into v_h, v_brgy from households h where label = 'P2-014';
  select ro.id, ro.crew_id into v_route, v_crew from routes ro join profiles p on p.crew_id = ro.crew_id
    join auth.users u on u.id = p.user_id where u.email = 'truck1@crew.example.com';
  if num_nulls(v_h, v_route) > 0 or (select phone from households where id = v_h) is null then raise exception 'FAIL: B setup, seed data is missing'; end if;
  update households set language = 'fil', sms_opt_out = false, scoreboard_opt_in = false, consent_at = coalesce(consent_at, now()) where id = v_h;
  update settings set second_chances_per_month = 1, dispute_hours = 48 where barangay_id = v_brgy;
  update oops set status = 'expired' where household_id = v_h and status in ('awaiting_reply', 'recheck_due', 'disputed');
  update oops set ayos_at = null where household_id = v_h;
  delete from sms_outbox where dedupe_key = 'help:' || v_h || ':' || v_today;
  select count(*) into v_errors from app_errors;
  v_next := next_pass_date(v_route, v_today);

  -- B1. A number that belongs to no household: stored, marked unknown_sender, no reply
  insert into sms_inbound (gateway_message_id, from_phone, body, received_at)
  values ('smoke:unknown', '+639000000000', 'AYOS', now()) returning id into v_in;
  select count(*) into v_n from sms_outbox where created_at = now();
  v_res := handle_inbound(v_in);
  if v_res <> 'unknown_sender' or (select household_id from sms_inbound where id = v_in) is not null
     or (select handled_at from sms_inbound where id = v_in) is null then raise exception 'FAIL: B1 unknown sender gave %', v_res; end if;
  if (select count(*) from sms_outbox where created_at = now()) <> v_n then raise exception 'FAIL: B1 an unknown sender got a reply'; end if;

  -- B2. hello gives help once; another unknown text, an empty text, or AYOS / MALI with no open tag the same day give nothing more
  v_res := pg_temp.reply('P2-014', 'hello');
  if v_res <> 'unknown_keyword' or pg_temp.queued('P2-014', 'help') <> 1 then raise exception 'FAIL: B2 hello gave %, % help', v_res, pg_temp.queued('P2-014', 'help'); end if;
  if pg_temp.body('help:' || v_h || ':' || v_today) <> 'Brgy Maliwanag: Mga reply: AYOS (naayos na), MALI (mali ang tala), SALAMAT (magpasalamat sa crew), SCORE (lingguhang score), STOP (itigil ang text).' then
    raise exception 'FAIL: B2 help text is wrong'; end if;
  for r in select * from (values ('Kumusta po', 'unknown_keyword'), ('', 'unknown_keyword'), ('ayos', 'ayos_no_open_tag'), ('MALI po', 'mali_no_open_tag')) as t(body, want) loop
    v_res := pg_temp.reply('P2-014', r.body);
    if v_res <> r.want then raise exception 'FAIL: B2 % gave %', r.want, v_res; end if;
  end loop;
  if pg_temp.queued('P2-014', 'help') <> 1 then raise exception 'FAIL: B2 % help SMS in one day', pg_temp.queued('P2-014', 'help'); end if;
  if (select count(*) from sms_inbound where household_id = v_h and gateway_message_id like 'smoke:%' and keyword is null) <> 1 then
    raise exception 'FAIL: B2 an empty text must be stored with no keyword'; end if;

  -- B3. Refused today, "ayos po" gives ayos_ack naming the next pass and the tag becomes recheck_due.
  --     The same webhook delivered twice is one row and one reply. AYOS again changes nothing.
  a := pg_temp.crew_check('P2-014', now(), 'HALO');
  select id into t1 from oops where check_id = a;
  if pg_temp.reply('P2-014', 'ayos po', 'b3') <> 'ayos_accepted' or pg_temp.reply('P2-014', 'ayos po', 'b3') <> 'ayos_accepted' then
    raise exception 'FAIL: B3 ayos po was not accepted'; end if;
  if (select status from oops where id = t1) <> 'recheck_due' or (select ayos_at from oops where id = t1) is null then raise exception 'FAIL: B3 tag is not recheck_due'; end if;
  if pg_temp.body('ayos_ack:' || t1) is distinct from 'Brgy Maliwanag: Salamat! Naitala ang AYOS ninyo. Babalikan at titingnan ulit ang basura sa ' || day_name(v_next, 'fil') || '.' then
    raise exception 'FAIL: B3 ayos_ack: %', pg_temp.body('ayos_ack:' || t1); end if;
  if (select count(*) from sms_inbound where gateway_message_id = 'smoke:b3') <> 1 or pg_temp.queued('P2-014', 'ayos_ack') <> 1 then
    raise exception 'FAIL: B3 the same webhook twice left % rows, % replies', (select count(*) from sms_inbound where gateway_message_id = 'smoke:b3'), pg_temp.queued('P2-014', 'ayos_ack'); end if;
  select * into r from sms_inbound where gateway_message_id = 'smoke:b3';
  if r.keyword is distinct from 'AYOS' or r.household_id is distinct from v_h or r.barangay_id is distinct from v_brgy then raise exception 'FAIL: B3 inbound row not filled in'; end if;
  if pg_temp.reply('P2-014', 'Ayos!') <> 'ayos_duplicate' or pg_temp.queued('P2-014', 'ayos_ack') + pg_temp.queued('P2-014', 'ayos_denied') <> 1 then
    raise exception 'FAIL: B3 AYOS while recheck_due must change nothing'; end if;

  -- B4. MALI gives mali_ack and a pending dispute due in 48 hours. A second MALI, AYOS while disputed,
  --     and MALI after the decision all change nothing.
  if pg_temp.reply('P2-014', 'mali.') <> 'dispute_opened' then raise exception 'FAIL: B4 MALI did not open a dispute'; end if;
  select * into d from disputes where oops_id = t1;
  if (select status from oops where id = t1) <> 'disputed' or d.status is distinct from 'pending' or d.due_at <> now() + interval '48 hours' then
    raise exception 'FAIL: B4 dispute %, due %', d.status, d.due_at - now(); end if;
  if pg_temp.body('mali_ack:' || t1) is distinct from 'Brgy Maliwanag: Natanggap ang MALI ninyo. Susuriin ito ng barangay sa loob ng 48 oras at ite-text namin ang desisyon.' then
    raise exception 'FAIL: B4 mali_ack: %', pg_temp.body('mali_ack:' || t1); end if;
  if pg_temp.reply('P2-014', 'MALI') <> 'mali_duplicate' or pg_temp.reply('P2-014', 'AYOS') <> 'ayos_duplicate' then raise exception 'FAIL: B4 repeat replies were acted on'; end if;
  perform apply_dispute_decision(d.id, 'upheld', null, false, null);
  if (select status from oops where id = t1) <> 'recheck_due' then raise exception 'FAIL: B4 upheld must return the tag to recheck_due'; end if;
  if pg_temp.reply('P2-014', 'Mali po') <> 'mali_duplicate' then raise exception 'FAIL: B4 MALI after the decision was acted on'; end if;
  if (select count(*) from disputes where oops_id = t1) <> 1 or pg_temp.queued('P2-014', 'mali_ack') <> 1 or pg_temp.queued('P2-014', 'ayos_ack') <> 1 then
    raise exception 'FAIL: B4 repeat replies queued SMS or disputes'; end if;

  -- B5. The re-check passes; a new refusal; AYOS on the new tag the same month gets ayos_denied and the tag stays
  update oops set status = 'resolved', resolved_at = now() where id = t1;
  a := pg_temp.crew_check('P2-014', now(), 'KULAY');
  select id into t2 from oops where check_id = a;
  v_res := pg_temp.reply('P2-014', 'AYOS po');
  if v_res <> 'ayos_denied' or (select status from oops where id = t2) <> 'awaiting_reply' then
    raise exception 'FAIL: B5 the second AYOS this month was not denied'; end if;
  if pg_temp.body('ayos_denied:' || t2) is distinct from 'Brgy Maliwanag: Nagamit na ang second chance ninyo ngayong buwan. Kukunin ang basura sa susunod na regular na kolekta, ' || day_name(v_next, 'fil') || '.' then
    raise exception 'FAIL: B5 ayos_denied: %', pg_temp.body('ayos_denied:' || t2); end if;

  -- B6. Late AYOS (the crew skipped the house, the tag's pass is over), split by a line break: the reply
  --     names the route's next pass and the tag moves there, so the nightly expiry keeps it.
  update settings set second_chances_per_month = 2 where barangay_id = v_brgy;
  select d0::date into v_past from generate_series(v_today - 6, v_today - 1, interval '1 day') d0
   where extract(isodow from d0) <> extract(isodow from v_next) limit 1;
  update oops set next_pass_date = v_past where id = t2;
  v_res := pg_temp.reply('P2-014', E'AYOS\npo');
  if v_res <> 'ayos_accepted' or (select next_pass_date from oops where id = t2) <> v_next then
    raise exception 'FAIL: B6 late AYOS gave tag date %', (select next_pass_date from oops where id = t2); end if;
  if pg_temp.body('ayos_ack:' || t2) is distinct from 'Brgy Maliwanag: Salamat! Naitala ang AYOS ninyo. Babalikan at titingnan ulit ang basura sa ' || day_name(v_next, 'fil') || '.' then
    raise exception 'FAIL: B6 late ayos_ack names the wrong day'; end if;
  perform expire_stale_oops();
  if (select status from oops where id = t2) <> 'recheck_due' then raise exception 'FAIL: B6 the late AYOS tag expired'; end if;
  update settings set second_chances_per_month = 1 where barangay_id = v_brgy;

  -- B7. SALAMAT thanks the crew that checked last, once per text, with no reply
  select count(*) into v_n from sms_outbox where household_id = v_h and created_at = now();
  if pg_temp.reply('P2-014', 'Salamat po!', 'b7') <> 'thanks_recorded' or pg_temp.reply('P2-014', 'Salamat po!', 'b7') <> 'thanks_recorded' then
    raise exception 'FAIL: B7 SALAMAT was not recorded'; end if;
  if (select count(*) from thanks t join sms_inbound i on i.id = t.inbound_id where i.gateway_message_id = 'smoke:b7' and t.crew_id = v_crew) <> 1 then
    raise exception 'FAIL: B7 SALAMAT did not thank TRUCK1 exactly once'; end if;
  if (select count(*) from sms_outbox where household_id = v_h and created_at = now()) <> v_n then raise exception 'FAIL: B7 SALAMAT got a reply'; end if;

  -- B8. SCORE sets the opt-in and gives score_ack. STOP gives stop_ack and turns texts and the scoreboard off;
  --     after it nothing is sent (a new refusal, a MALI), until START gives start_ack and texts flow again.
  v_res := pg_temp.reply('P2-014', 'score');
  if v_res <> 'score_opt_in' or not (select scoreboard_opt_in from households where id = v_h) or pg_temp.queued('P2-014', 'score_ack') <> 1 then
    raise exception 'FAIL: B8 SCORE'; end if;
  if (select body from sms_outbox where household_id = v_h and kind = 'score_ack' and created_at = now()) <> 'Brgy Maliwanag: Salamat! Ite-text namin ang score ng purok ninyo tuwing Linggo ng gabi. Reply STOP para huminto.' then
    raise exception 'FAIL: B8 score_ack text is wrong'; end if;
  if pg_temp.reply('P2-014', 'Stop.') <> 'opted_out' or pg_temp.queued('P2-014', 'stop_ack') <> 1 then raise exception 'FAIL: B8 STOP'; end if;
  select * into r from households where id = v_h;
  if not r.sms_opt_out or r.scoreboard_opt_in then raise exception 'FAIL: B8 STOP left texts or the scoreboard on'; end if;
  if (select body from sms_outbox where household_id = v_h and kind = 'stop_ack' and created_at = now()) <> 'Brgy Maliwanag: Hindi na kayo makakatanggap ng text mula sa amin. Reply START para bumalik.' then
    raise exception 'FAIL: B8 stop_ack text is wrong'; end if;
  update oops set status = 'resolved', resolved_at = now() where id = t2;
  select count(*) into v_n from sms_outbox where household_id = v_h and created_at = now();
  a := pg_temp.crew_check('P2-014', now(), 'BENTA');
  select id into t3 from oops where check_id = a;
  v_res := pg_temp.reply('P2-014', 'MALI');
  if t3 is null or v_res <> 'dispute_opened' then raise exception 'FAIL: B8 refusal or MALI while opted out did not save'; end if;
  if (select count(*) from sms_outbox where household_id = v_h and created_at = now()) <> v_n then raise exception 'FAIL: B8 an SMS was queued after STOP'; end if;
  v_res := pg_temp.reply('P2-014', E'\t Start ');
  if v_res <> 'opted_in' or (select sms_opt_out from households where id = v_h) or pg_temp.queued('P2-014', 'start_ack') <> 1 then
    raise exception 'FAIL: B8 START'; end if;
  if (select body from sms_outbox where household_id = v_h and kind = 'start_ack' and created_at = now()) <> 'Brgy Maliwanag: Naka-on na ulit ang mga text. Reply STOP anumang oras para huminto.' then
    raise exception 'FAIL: B8 start_ack text is wrong'; end if;
  update oops set status = 'expired' where id = t3;
  a := pg_temp.crew_check('P2-014', now(), 'HALO');
  if (select count(*) from sms_outbox where dedupe_key = 'oops:' || a) <> 1 then raise exception 'FAIL: B8 texts did not come back after START'; end if;

  -- B9. Quiet hours: every reply kind above may go out at night, the oops text may not. claim_outbox decides
  --     by the real clock, so this checks its list, then claims (rolled back) and checks what was picked up.
  foreach v_kind in array array['ayos_ack', 'ayos_denied', 'mali_ack', 'help', 'stop_ack', 'start_ack', 'score_ack']::sms_kind[] loop
    if pg_temp.queued('P2-014', v_kind) = 0 then raise exception 'FAIL: B9 Part B queued no %', v_kind; end if;
    if position('''' || v_kind || '''' in pg_get_functiondef('claim_outbox(int,boolean)'::regprocedure)) = 0 then
      raise exception 'FAIL: B9 % is not allowed out during quiet hours', v_kind; end if;
  end loop;
  if position('''oops''' in pg_get_functiondef('claim_outbox(int,boolean)'::regprocedure)) > 0 then raise exception 'FAIL: B9 oops may go out during quiet hours'; end if;
  perform claim_outbox(100000, false);
  if exists (select 1 from sms_outbox where household_id = v_h and created_at = now() and status = 'queued'
               and kind in ('ayos_ack', 'ayos_denied', 'mali_ack', 'help', 'stop_ack', 'start_ack', 'score_ack')) then
    raise exception 'FAIL: B9 a reply was held back'; end if;
  if (select status from sms_outbox where dedupe_key = 'oops:' || a)
     <> (case when extract(hour from now() at time zone 'Asia/Manila') between 7 and 20 then 'sending' else 'queued' end)::sms_status then
    raise exception 'FAIL: B9 the oops text was claimed at the wrong hour'; end if;

  -- B10. Signed-in users can't call handle_inbound, and nothing went to app_errors
  if has_function_privilege('anon', 'handle_inbound(uuid)', 'execute') or has_function_privilege('authenticated', 'handle_inbound(uuid)', 'execute') then
    raise exception 'FAIL: B10 signed-in users can call handle_inbound'; end if;
  select count(*) - v_errors into v_n from app_errors;
  if v_n <> 0 then raise exception 'FAIL: B10 % new app_errors rows, first: %', v_n, (select context from app_errors order by id desc limit 1); end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Part C (J7): risk score and the nightly nudge
-- ---------------------------------------------------------------------------------------------
-- A first-pass refusal p_days_ago days before today (Manila) at 9:00 AM, on the household's own route.
-- Saved as postgres, so it works for TRUCK2 households too; the check triggers still run.
create function pg_temp.refuse(p_label text, p_days_ago int, p_reason reason_code) returns uuid
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  insert into checks (id, household_id, crew_id, route_id, checked_at, result, reason)
  select v_id, h.id, ro.crew_id, ro.id, ((manila_today() - p_days_ago) + time '09:00') at time zone 'Asia/Manila', 'refused', p_reason
    from households h join route_stops rs on rs.household_id = h.id join routes ro on ro.id = rs.route_id
   where h.label = p_label;
  if not found then raise exception 'FAIL: C setup, % is on no route', p_label; end if;
  return v_id;
end $$;

create function pg_temp.risk(p_label text) returns risk_scores language sql as $$
  select r.* from risk_scores r join households h on h.id = r.household_id where h.label = p_label $$;

create function pg_temp.nudges(p_label text) returns int language sql as $$
  select count(*)::int from sms_outbox o join households h on h.id = o.household_id where h.label = p_label and o.kind = 'nudge' $$;

-- The whole run happens in one transaction, so "tomorrow" is set by moving the routes' collection days
-- (rolled back): v_day is tomorrow's weekday, v_other is a day that isn't tomorrow.
create function pg_temp.collect(p_code text, p_day int) returns void language sql as $$
  update routes set collection_days = array[p_day] where crew_id = (select id from crews where code = p_code) $$;

do $$
declare
  v_tom date := manila_today() + 1; v_day int := extract(isodow from manila_today() + 1)::int; v_other int;
  v_brgy uuid; v_coord uuid; v_truck1 uuid; v_h14 uuid; v_h07 uuid; v_h31 uuid; v_houses uuid[]; v_none text;
  v_errors int; v_n int; v_q int; v_score numeric; v_text text; t uuid; r record;
begin
  -- enqueue_nudges() is always called in its own statement: a query in the same statement still sees
  -- the outbox from before it ran. pg_temp.nudges() is a separate function call, so it sees the new rows.
  -- Setup: P2-014 and P1-007 (TRUCK1, Mon/Thu) and P5-031 (TRUCK2, Tue/Fri) have phones; P1-001 (TRUCK1) has
  -- consent but no phone.
  -- Every earlier tag of these four is marked overturned, so only the refusals below count, and their
  -- earlier nudges are removed. No number is ever printed.
  v_other := v_day % 7 + 1;
  select h.barangay_id, h.id into v_brgy, v_h14 from households h where label = 'P2-014';
  select id into v_h07 from households where label = 'P1-007';
  select id into v_h31 from households where label = 'P5-031';
  select user_id into v_coord from profiles where role = 'coordinator' limit 1;
  select id into v_truck1 from auth.users where email = 'truck1@crew.example.com';
  select array_agg(id) into v_houses from households where label in ('P2-014', 'P1-007', 'P5-031', 'P1-001');
  select h.label into v_none from households h join route_stops rs on rs.household_id = h.id
   where h.phone is null and not exists (select 1 from checks c where c.household_id = h.id) order by h.label limit 1;
  select count(*) into v_n from households where label in ('P2-014', 'P1-007', 'P5-031') and phone is not null;
  if num_nulls(v_brgy, v_h07, v_h31, v_coord, v_truck1, v_none) > 0 or cardinality(v_houses) <> 4 or v_n <> 3
     or (select phone from households where label = 'P1-001') is not null then raise exception 'FAIL: C setup, seed data is missing'; end if;
  update households set consent_at = coalesce(consent_at, now()), sms_opt_out = false, language = 'fil'
   where label in ('P2-014', 'P1-007', 'P5-031', 'P1-001');   -- P1-001: consent but no phone
  update settings set nudge_top_share = 0.1, nudge_min_score = 0.3, nudge_cooldown_days = 7 where barangay_id = v_brgy;
  update oops set status = 'overturned' where household_id = any(v_houses);
  delete from sms_outbox where kind = 'nudge' and household_id = any(v_houses);
  select count(*) into v_errors from app_errors;

  -- C1. P2-014: HALO refused 60 (outside the 8 weeks), 32, 18 and 4 days ago.
  --     0.5 x min(3/4, 1) + 0.3 x e^(-4/14) + 0.2 x [same reason twice] = 0.800
  perform pg_temp.refuse('P2-014', 60, 'HALO');
  perform pg_temp.refuse('P2-014', 32, 'HALO');
  perform pg_temp.refuse('P2-014', 18, 'HALO');
  t := pg_temp.refuse('P2-014', 4, 'HALO');
  select * into r from pg_temp.risk('P2-014');
  if r.refusals_8w <> 3 or r.days_since_last <> 4 or not r.same_reason_twice or r.top_reason is distinct from 'HALO' or abs(r.score - 0.800) > 0.001 then
    raise exception 'FAIL: C1 P2-014 risk: %', r; end if;

  -- C2. An overturned tag doesn't count. No refusals scores 0, and so does a refusal 57 days ago; 56 days ago counts.
  update oops set status = 'overturned' where check_id = t;
  select * into r from pg_temp.risk('P2-014');
  if r.refusals_8w <> 2 or r.days_since_last <> 18 then raise exception 'FAIL: C2 an overturned tag still counts: %', r; end if;
  update oops set status = 'awaiting_reply' where check_id = t;
  select * into r from pg_temp.risk(v_none);
  if r.score <> 0 or r.refusals_8w <> 0 or r.days_since_last is not null or r.top_reason is not null or r.same_reason_twice then
    raise exception 'FAIL: C2 no refusals scores %', r.score; end if;
  t := pg_temp.refuse(v_none, 57, 'PANGANIB');
  if (select score from pg_temp.risk(v_none)) <> 0 then raise exception 'FAIL: C2 a refusal 57 days ago counts'; end if;
  update oops set status = 'expired' where check_id = t;
  perform pg_temp.refuse(v_none, 56, 'PANGANIB');
  if (select refusals_8w from pg_temp.risk(v_none)) <> 1 then raise exception 'FAIL: C2 a refusal 56 days ago does not count'; end if;

  -- Scores for the nudge steps: P1-007 and P1-001 0.942 (above P2-014), P5-031 0.660
  foreach v_n in array array[24, 17, 10, 3] loop
    perform pg_temp.refuse('P1-007', v_n, 'KULAY');
    perform pg_temp.refuse('P1-001', v_n, 'MATULIS');
  end loop;
  perform pg_temp.refuse('P5-031', 10, 'BENTA');
  perform pg_temp.refuse('P5-031', 5, 'BENTA');
  if (select score from pg_temp.risk('P1-007')) <> 0.942 or (select score from pg_temp.risk('P5-031')) <> 0.660 then
    raise exception 'FAIL: C setup scores % and %', (select score from pg_temp.risk('P1-007')), (select score from pg_temp.risk('P5-031')); end if;

  -- C3. Coordinators see the score, crew accounts see no rows, anon nothing; enqueue_nudges is internal
  perform pg_temp.sign_in(v_coord);
  set local role authenticated;
  select score into v_score from risk_scores where household_id = v_h14;
  reset role;
  perform pg_temp.sign_in(v_truck1);
  set local role authenticated;
  select count(*) into v_n from risk_scores;
  reset role;
  if v_score is distinct from 0.800 or v_n <> 0 then raise exception 'FAIL: C3 coordinator sees %, crew sees % rows', v_score, v_n; end if;
  if has_table_privilege('anon', 'risk_scores', 'select') or not has_table_privilege('authenticated', 'risk_scores', 'select')
     or has_function_privilege('anon', 'enqueue_nudges()', 'execute') or has_function_privilege('authenticated', 'enqueue_nudges()', 'execute') then
    raise exception 'FAIL: C3 grants on risk_scores or enqueue_nudges are wrong'; end if;

  -- C4. An evening before no collection day queues nothing
  perform pg_temp.collect('TRUCK1', v_other);
  perform pg_temp.collect('TRUCK2', v_other);
  v_q := enqueue_nudges();
  if v_q <> 0 or pg_temp.nudges('P2-014') + pg_temp.nudges('P1-007') + pg_temp.nudges('P1-001') + pg_temp.nudges('P5-031') <> 0 then
    raise exception 'FAIL: C4 a nudge was queued with no collection tomorrow'; end if;

  -- C5. TRUCK1 collects tomorrow. P1-007 (no consent) and P1-001 (no phone) outscore P2-014 but can't be texted,
  --     so they don't take its slot: one nudge for P2-014 naming HALO. Running it again queues nothing.
  update households set consent_at = null where label = 'P1-007';
  perform pg_temp.collect('TRUCK1', v_day);
  v_q := enqueue_nudges();
  if v_q <> 1 or pg_temp.nudges('P2-014') <> 1 or pg_temp.nudges('P1-007') + pg_temp.nudges('P1-001') + pg_temp.nudges('P5-031') <> 0 then
    raise exception 'FAIL: C5 queued %, % for P2-014', v_q, pg_temp.nudges('P2-014'); end if;
  if pg_temp.body('nudge:' || v_h14 || ':' || v_tom) is distinct from 'Brgy Maliwanag: Paalala, may kolekta bukas. Madalas na dahilan ng hindi pagkuha ng basura ninyo: halo ang basa at tuyo. Salamat po!' then
    raise exception 'FAIL: C5 nudge: %', pg_temp.body('nudge:' || v_h14 || ':' || v_tom); end if;
  v_q := enqueue_nudges();
  if v_q <> 0 or pg_temp.nudges('P2-014') <> 1 then raise exception 'FAIL: C5 a second run queued another nudge'; end if;

  -- C6. P1-007 has consent again but replied STOP: it still doesn't take P2-014's slot
  delete from sms_outbox where kind = 'nudge' and household_id = any(v_houses);
  update households set consent_at = now(), sms_opt_out = true where label = 'P1-007';
  v_q := enqueue_nudges();
  if v_q <> 1 or pg_temp.nudges('P2-014') <> 1 or pg_temp.nudges('P1-007') <> 0 then
    raise exception 'FAIL: C6 an opted-out household took the nudge slot'; end if;

  -- C7. Top 10% rounded up: TRUCK1 has 2 textable households, so 1 slot, and P1-007 (KULAY) outscores P2-014
  delete from sms_outbox where kind = 'nudge' and household_id = any(v_houses);
  update households set sms_opt_out = false where label = 'P1-007';
  v_q := enqueue_nudges();
  if v_q <> 1 or pg_temp.nudges('P1-007') <> 1 or pg_temp.nudges('P2-014') <> 0 then
    raise exception 'FAIL: C7 top share: P1-007 %, P2-014 %', pg_temp.nudges('P1-007'), pg_temp.nudges('P2-014'); end if;
  if position('mali ang kulay ng supot' in pg_temp.body('nudge:' || v_h07 || ':' || v_tom)) = 0 then raise exception 'FAIL: C7 P1-007 nudge names the wrong reason'; end if;

  -- C8. Cooldown: a nudge 6 days ago blocks a new one, one 8 days ago doesn't
  delete from sms_outbox where kind = 'nudge' and household_id = any(v_houses);
  update households set consent_at = null where label = 'P1-007';
  v_q := enqueue_nudges();
  if v_q <> 1 then raise exception 'FAIL: C8 setup'; end if;
  update sms_outbox set created_at = now() - interval '6 days', dedupe_key = 'smoke:old-nudge' where kind = 'nudge' and household_id = v_h14;
  v_q := enqueue_nudges();
  if v_q <> 0 then raise exception 'FAIL: C8 a nudge 6 days ago did not block a new one'; end if;
  update sms_outbox set created_at = now() - interval '8 days' where dedupe_key = 'smoke:old-nudge';
  v_q := enqueue_nudges();
  if v_q <> 1 or pg_temp.nudges('P2-014') <> 2 then raise exception 'FAIL: C8 a nudge 8 days ago blocked a new one'; end if;

  -- C9. Only TRUCK2 collects tomorrow: P5-031 (0.660) is nudged naming BENTA, but not while nudge_min_score
  --     is above its score. TRUCK1 households get nothing new.
  perform pg_temp.collect('TRUCK1', v_other);
  perform pg_temp.collect('TRUCK2', v_day);
  select pg_temp.nudges('P2-014') + pg_temp.nudges('P1-007') into v_n;
  update settings set nudge_min_score = 0.7 where barangay_id = v_brgy;
  v_q := enqueue_nudges();
  if v_q <> 0 then raise exception 'FAIL: C9 a score below nudge_min_score was nudged'; end if;
  update settings set nudge_min_score = 0.3 where barangay_id = v_brgy;
  v_q := enqueue_nudges();
  if v_q <> 1 or pg_temp.nudges('P5-031') <> 1 or pg_temp.nudges('P2-014') + pg_temp.nudges('P1-007') <> v_n then
    raise exception 'FAIL: C9 TRUCK2 run queued %, P5-031 has %', v_q, pg_temp.nudges('P5-031'); end if;
  if position('may mabebentang bote o lata' in pg_temp.body('nudge:' || v_h31 || ':' || v_tom)) = 0 then raise exception 'FAIL: C9 P5-031 nudge names the wrong reason'; end if;

  -- C10. The nudges job runs at 11:00 UTC = 7:00 PM Manila
  select string_agg(jobname || ' ' || schedule, ', ') into v_text from cron.job where active and jobname = 'nudges';
  if v_text is distinct from 'nudges 0 11 * * *' then raise exception 'FAIL: C10 cron job: %', v_text; end if;

  -- C11. Nothing went to app_errors
  select count(*) - v_errors into v_n from app_errors;
  if v_n <> 0 then raise exception 'FAIL: C11 % new app_errors rows, first: %', v_n, (select context from app_errors order by id desc limit 1); end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Part D (J8): the Sunday purok scoreboard
-- ---------------------------------------------------------------------------------------------
-- A first-pass check at 9:00 AM Manila on p_day for the p_n-th household without a phone in Purok p_purok,
-- saved as postgres on its own route. Phone-less households, so only the scoreboard can queue SMS here.
create function pg_temp.sb_check(p_purok text, p_n int, p_day date, p_reason reason_code default null) returns uuid
language plpgsql as $$
declare v_id uuid := gen_random_uuid(); v_h uuid; v_route uuid; v_crew uuid;
begin
  select h.id, ro.id, ro.crew_id into v_h, v_route, v_crew
    from households h join puroks p on p.id = h.purok_id join route_stops rs on rs.household_id = h.id join routes ro on ro.id = rs.route_id
   where p.name = p_purok and h.phone is null order by h.label offset p_n - 1 limit 1;
  if v_h is null then raise exception 'FAIL: D setup, Purok % has fewer than % phone-less households on a route', p_purok, p_n; end if;
  insert into checks (id, household_id, crew_id, route_id, checked_at, result, reason)
  values (v_id, v_h, v_crew, v_route, (p_day + time '09:00') at time zone 'Asia/Manila',
          case when p_reason is null then 'collected' else 'refused' end::check_result, p_reason);
  return v_id;
end $$;

-- Scoreboard SMS queued for the week starting p_week (all of them, or one household's)
create function pg_temp.sb(p_week date, p_house uuid default null) returns int language sql as $$
  select count(*)::int from sms_outbox
   where kind = 'scoreboard' and dedupe_key like '%:' || p_week and (p_house is null or household_id = p_house) $$;

create function pg_temp.sb_clear(p_week date) returns void language sql as $$
  delete from sms_outbox where kind = 'scoreboard' and dedupe_key like '%:' || p_week $$;

do $$
declare
  -- Two past weeks nobody has data for: A = Mon Oct 27 to Sun Nov 2, 2025 (a first Sunday, day 2),
  -- B = Mon Nov 3 to Sun Nov 9, 2025 (day 9). B's previous week is A; A's previous week is empty.
  v_a date := '2025-10-27'; v_b date := '2025-11-03';
  v_brgy uuid; v_coord uuid; v_truck1 uuid; v_p2 uuid; v_h07 uuid; v_h14 uuid; v_h31 uuid; v_lead text;
  v_errors int; v_n int; v_q int; v_text text; v_phone text; v_day date; t uuid;
begin
  -- enqueue_scoreboard() is always called in its own statement, as postgres with nobody signed in (like pg_cron).
  -- Setup: P1-007 (English), P2-014 (English) and P5-031 (Filipino) are the only phones; Purok 2's leader
  -- phone is P2-014's own number, set from the table here and rolled back. No number is ever printed.
  reset role;
  perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
  select h.barangay_id, h.id into v_brgy, v_h14 from households h join puroks p on p.id = h.purok_id where h.label = 'P2-014' and p.name = '2';
  select h.id into v_h07 from households h join puroks p on p.id = h.purok_id where h.label = 'P1-007' and p.name = '1';
  select h.id into v_h31 from households h join puroks p on p.id = h.purok_id where h.label = 'P5-031' and p.name = '5';
  select id into v_p2 from puroks where barangay_id = v_brgy and name = '2';
  select user_id into v_coord from profiles where role = 'coordinator' limit 1;
  select id into v_truck1 from auth.users where email = 'truck1@crew.example.com';
  select count(*) into v_n from households where barangay_id = v_brgy and phone is not null;
  if num_nulls(v_brgy, v_h07, v_h31, v_p2, v_coord, v_truck1) > 0 or v_n <> 3 then raise exception 'FAIL: D setup, seed data is missing'; end if;
  if exists (select 1 from checks where local_date between v_a - 7 and v_b + 6) then raise exception 'FAIL: D setup, the test weeks already have checks'; end if;
  update households set consent_at = coalesce(consent_at, now()), sms_opt_out = false, scoreboard_opt_in = false,
                        language = case when label = 'P5-031' then 'fil' else 'en' end::lang_code
   where id in (v_h07, v_h14, v_h31);
  update households set scoreboard_opt_in = true where id = v_h14;
  update puroks set leader_phone = null where barangay_id = v_brgy;
  update puroks set leader_phone = (select phone from households where id = v_h14) where id = v_p2;
  update settings set scoreboard_monthly_all = true where barangay_id = v_brgy;
  v_lead := 'scoreboard:leader:' || v_p2 || ':';
  select count(*) into v_errors from app_errors;

  -- Week A: P1 2 of 4 refused (50), P2 1 of 3 (67), P3 1 of 1 ok and P5 2 of 2 ok (100, tied: P3 is top by sort order)
  perform pg_temp.sb_check('1', 1, v_a, 'HALO');
  perform pg_temp.sb_check('1', 2, v_a, 'KULAY');
  perform pg_temp.sb_check('1', 3, v_a);
  perform pg_temp.sb_check('1', 4, v_a);
  perform pg_temp.sb_check('2', 1, v_a + 1, 'HALO');
  perform pg_temp.sb_check('2', 2, v_a + 1);
  perform pg_temp.sb_check('2', 3, v_a + 1);
  perform pg_temp.sb_check('3', 1, v_a + 2);
  perform pg_temp.sb_check('5', 1, v_a + 3);
  perform pg_temp.sb_check('5', 2, v_a + 3);
  -- Week B: P1 1 of 3 (67, +17). P2 2 of 3 (33): one refusal overturned still counts, a refused re-check
  -- doesn't; 33 - 67 = -34 (rounding the 1-decimal rates instead would give -33). P3 2 of 2 and P4 4 of 4
  -- (100, tied: P3 is top), P3 +0 against 100, P4 +0 with no week before. P5 only a re-check: skipped. P6 nothing.
  perform pg_temp.sb_check('1', 1, v_b, 'HALO');
  perform pg_temp.sb_check('1', 2, v_b);
  perform pg_temp.sb_check('1', 3, v_b);
  perform pg_temp.sb_check('2', 1, v_b + 1, 'HALO');
  t := pg_temp.sb_check('2', 2, v_b + 1, 'KULAY');
  update oops set status = 'overturned' where check_id = t;
  perform pg_temp.sb_check('2', 3, v_b + 1);
  t := pg_temp.sb_check('2', 4, v_b + 3, 'HALO');
  update checks set is_recheck = true where id = t;
  perform pg_temp.sb_check('3', 1, v_b + 2);
  perform pg_temp.sb_check('3', 2, v_b + 2);
  foreach v_n in array array[1, 2, 3, 4] loop perform pg_temp.sb_check('4', v_n, v_b + 2); end loop;
  t := pg_temp.sb_check('5', 1, v_b + 3);
  update checks set is_recheck = true where id = t;

  -- D1. Coordinators see these weeks in purok_weekly, crew accounts see no rows; enqueue_scoreboard is internal
  perform pg_temp.sign_in(v_coord);
  set local role authenticated;
  select string_agg(purok_name || ':' || first_pass_checks || '/' || first_pass_refusals, ' ' order by purok_name) into v_text
    from purok_weekly where week_start = v_b;
  reset role;
  perform pg_temp.sign_in(v_truck1);
  set local role authenticated;
  select count(*) into v_n from purok_weekly;
  reset role;
  perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
  if v_text is distinct from '1:3/1 2:3/2 3:2/0 4:4/0 5:0/0' or v_n <> 0 then raise exception 'FAIL: D1 coordinator sees %, crew sees % rows', v_text, v_n; end if;
  if has_function_privilege('anon', 'enqueue_scoreboard(date)', 'execute') or has_function_privilege('authenticated', 'enqueue_scoreboard(date)', 'execute')
     or not has_function_privilege('service_role', 'enqueue_scoreboard(date)', 'execute')
     or (select pg_get_function_arguments('enqueue_scoreboard(date)'::regprocedure)) <> 'p_today date DEFAULT manila_today()' then
    raise exception 'FAIL: D1 grants or signature of enqueue_scoreboard are wrong'; end if;

  -- D2. First Sunday (day 2) with scoreboard_monthly_all on: the leader (Filipino) and every consenting
  --     household with a phone in a purok with checks: P1-007 (English) and P5-031, neither opted in.
  --     P2-014 is opted in but has the leader's number, so it gets only the leader text. No week before: +0.
  v_q := enqueue_scoreboard(v_a + 6);
  if v_q <> 3 or pg_temp.sb(v_a) <> 3 or pg_temp.sb(v_a, v_h14) <> 0 then
    raise exception 'FAIL: D2 day-2 run queued % (% rows, % for P2-014), want 3', v_q, pg_temp.sb(v_a), pg_temp.sb(v_a, v_h14); end if;
  if pg_temp.body(v_lead || v_a) is distinct from 'Brgy Maliwanag: Purok 2 67% maayos ngayong linggo (+0 pts). Nangunguna: Purok 3 100%. Reply STOP para huminto.'
     or (select household_id is not null or to_phone is distinct from (select phone from households where id = v_h14) from sms_outbox where dedupe_key = v_lead || v_a) then
    raise exception 'FAIL: D2 leader text: %', pg_temp.body(v_lead || v_a); end if;
  if pg_temp.body('scoreboard:' || v_h07 || ':' || v_a) is distinct from 'Brgy Maliwanag: Purok 1 50% sorted right this week (+0 pts). Top: Purok 3 100%. Reply STOP to opt out.' then
    raise exception 'FAIL: D2 P1-007 text: %', pg_temp.body('scoreboard:' || v_h07 || ':' || v_a); end if;
  if pg_temp.body('scoreboard:' || v_h31 || ':' || v_a) is distinct from 'Brgy Maliwanag: Purok 5 100% maayos ngayong linggo (+0 pts). Nangunguna: Purok 3 100%. Reply STOP para huminto.' then
    raise exception 'FAIL: D2 P5-031 text: %', pg_temp.body('scoreboard:' || v_h31 || ':' || v_a); end if;

  -- D3. Same day with scoreboard_monthly_all off: only the leader; then P5-031 opts in and gets it too
  perform pg_temp.sb_clear(v_a);
  update settings set scoreboard_monthly_all = false where barangay_id = v_brgy;
  v_q := enqueue_scoreboard(v_a + 6);
  if v_q <> 1 or pg_temp.body(v_lead || v_a) is null then raise exception 'FAIL: D3 monthly off queued %, want only the leader', v_q; end if;
  update households set scoreboard_opt_in = true where id = v_h31;
  v_q := enqueue_scoreboard(v_a + 6);
  if v_q <> 1 or pg_temp.sb(v_a, v_h31) <> 1 or pg_temp.sb(v_a, v_h07) <> 0 then raise exception 'FAIL: D3 opted-in P5-031: queued %', v_q; end if;

  -- D4. Next week, Sunday Nov 9 (day 9), monthly on, P1-007 opted in: new texts for the leader and P1-007.
  --     Signed deltas against week A, top purok tie, and P5 (re-checks only) skipped although P5-031 opted in.
  update settings set scoreboard_monthly_all = true where barangay_id = v_brgy;
  update households set scoreboard_opt_in = true where id = v_h07;
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 2 or pg_temp.sb(v_b) <> 2 or pg_temp.sb(v_b, v_h31) <> 0 or pg_temp.sb(v_b, v_h14) <> 0 then
    raise exception 'FAIL: D4 week B queued % (% rows), want leader + P1-007', v_q, pg_temp.sb(v_b); end if;
  if pg_temp.body(v_lead || v_b) is distinct from 'Brgy Maliwanag: Purok 2 33% maayos ngayong linggo (-34 pts). Nangunguna: Purok 3 100%. Reply STOP para huminto.' then
    raise exception 'FAIL: D4 leader text: %', pg_temp.body(v_lead || v_b); end if;
  if pg_temp.body('scoreboard:' || v_h07 || ':' || v_b) is distinct from 'Brgy Maliwanag: Purok 1 67% sorted right this week (+17 pts). Top: Purok 3 100%. Reply STOP to opt out.' then
    raise exception 'FAIL: D4 P1-007 text: %', pg_temp.body('scoreboard:' || v_h07 || ':' || v_b); end if;

  -- D5. Running it again in the same week (Friday Nov 7) queues nothing new
  v_q := enqueue_scoreboard(v_b + 4);
  if v_q <> 0 or pg_temp.sb(v_b) <> 2 or pg_temp.sb(v_a) <> 2 then raise exception 'FAIL: D5 a second run queued %', v_q; end if;

  -- D6. Day 9 with monthly on: a consenting household that didn't opt in gets nothing
  perform pg_temp.sb_clear(v_b);
  update households set scoreboard_opt_in = false where id = v_h07;
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 1 or pg_temp.sb(v_b, v_h07) <> 0 then raise exception 'FAIL: D6 day 9 sent to a household that did not opt in'; end if;

  -- D7. Opted in but no consent, opted out, or no phone: nothing. Back to normal: one text.
  update households set scoreboard_opt_in = true, consent_at = null where id = v_h07;
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 0 then raise exception 'FAIL: D7 sent without consent'; end if;
  update households set consent_at = now(), sms_opt_out = true where id = v_h07;
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 0 then raise exception 'FAIL: D7 sent to an opted-out household'; end if;
  select phone into v_phone from households where id = v_h07;
  update households set sms_opt_out = false, phone = null where id = v_h07;
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 0 then raise exception 'FAIL: D7 queued % with no phone', v_q; end if;
  update households set phone = v_phone where id = v_h07;
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 1 or pg_temp.sb(v_b, v_h07) <> 1 then raise exception 'FAIL: D7 P1-007 back to normal queued %', v_q; end if;

  -- D8. A leader number whose household replied STOP gets nothing; a purok with no leader phone sends no leader text
  perform pg_temp.sb_clear(v_b);
  update households set sms_opt_out = true where id = v_h14;
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 1 or pg_temp.body(v_lead || v_b) is not null or pg_temp.sb(v_b, v_h14) <> 0 then raise exception 'FAIL: D8 leader who replied STOP: queued %', v_q; end if;
  update households set sms_opt_out = false where id = v_h14;
  update puroks set leader_phone = null where id = v_p2;
  perform pg_temp.sb_clear(v_b);
  v_q := enqueue_scoreboard(v_b + 6);
  if v_q <> 2 or pg_temp.body(v_lead || v_b) is not null
     or pg_temp.body('scoreboard:' || v_h14 || ':' || v_b) is distinct from 'Brgy Maliwanag: Purok 2 33% sorted right this week (-34 pts). Top: Purok 3 100%. Reply STOP to opt out.' then
    raise exception 'FAIL: D8 no leader phone: queued %, P2-014 %', v_q, pg_temp.body('scoreboard:' || v_h14 || ':' || v_b); end if;
  update puroks set leader_phone = (select phone from households where id = v_h14) where id = v_p2;

  -- D9. The scoreboard job runs Sunday 10:00 UTC = 6:00 PM Manila the same Sunday, so a run at that moment
  --     scores the Monday-to-Sunday week that just ended
  v_day := (timestamptz '2025-11-09 10:00+00' at time zone 'Asia/Manila')::date;
  perform pg_temp.sb_clear(v_b);
  v_q := enqueue_scoreboard(v_day);
  if v_day <> v_b + 6 or extract(isodow from v_day) <> 7 or v_q <> 2 or pg_temp.body(v_lead || v_b) is null then
    raise exception 'FAIL: D9 run at the cron time (%) queued %', v_day, v_q; end if;
  select string_agg(jobname || ' ' || schedule || ' ' || command, ', ') into v_text from cron.job where active and jobname = 'scoreboard';
  if v_text is distinct from 'scoreboard 0 10 * * 0  select enqueue_scoreboard() '
     or coalesce(current_setting('cron.timezone', true), 'GMT') not in ('GMT', 'UTC', 'Etc/UTC') then
    raise exception 'FAIL: D9 cron job: %, cron.timezone %', v_text, current_setting('cron.timezone', true); end if;

  -- D10. Worst case (14-character signature, 12-character purok names, 100%, -100 pts): 135 and 127 characters, GSM-7 only
  select string_agg(language || ' ' || char_length(render_sms('scoreboard', language, jsonb_build_object('brgy', repeat('B', 14),
           'purok', repeat('P', 12), 'top', repeat('T', 12), 'rate', '100', 'top_rate', '100', 'delta', '-100'))), ', ' order by language::text)
    into v_text from sms_templates where kind = 'scoreboard';
  if v_text is distinct from 'en 127, fil 135' then raise exception 'FAIL: D10 worst-case scoreboard lengths: %', v_text; end if;

  -- D11. Nothing went to app_errors
  select count(*) - v_errors into v_n from app_errors;
  if v_n <> 0 then raise exception 'FAIL: D11 % new app_errors rows, first: %', v_n, (select context from app_errors order by id desc limit 1); end if;
end $$;

rollback;
