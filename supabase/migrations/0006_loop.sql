-- 0006_loop.sql (J4): the rules engine. Rendering and queueing SMS (ARCHITECTURE.md §5.2) and
-- checks_after_insert with its trigger (§5.3): oops tags, strikes, SMS. Disputes and expiry (§5.5),
-- views purok_weekly and resolution_weekly (§5.8), two cron jobs (§12), grants (§5.9).
-- Frozen once pushed (RULES.md §6). The SMS wording is data, loaded by 0005_sms_content.sql.

-- Rendering and queueing SMS
create or replace function render_sms(p_kind sms_kind, p_lang lang_code, p_vars jsonb) returns text
language plpgsql stable as $$
declare v_body text; k text; v text;
begin
  select body into v_body from sms_templates where kind = p_kind and language = p_lang;
  if v_body is null then raise exception 'missing template % %', p_kind, p_lang; end if;
  for k, v in select key, value from jsonb_each_text(p_vars) loop
    v_body := replace(v_body, '{' || k || '}', v);
  end loop;
  if v_body ~ '\{[a-z_]+\}' then raise exception 'unfilled placeholder: %', v_body; end if;
  if char_length(v_body) > 160 then raise exception 'sms too long (%): %', char_length(v_body), v_body; end if;
  -- One non-GSM character (curly quote, em dash, emoji) turns the SMS into UCS-2 and the limit drops to 70.
  if v_body ~ '[^A-Za-z0-9ñÑ .,:;!?''()%+/@&#*=<>-]' then
    raise exception 'non-GSM character in sms: %', v_body;
  end if;
  return v_body;
end $$;

-- Returns the outbox id, or null when nothing was queued (no consent, no phone, opted out, duplicate, error).
-- Never raises: a template problem must not block a crew sync.
create or replace function enqueue_sms(
  p_household uuid, p_kind sms_kind, p_vars jsonb, p_dedupe text,
  p_to_phone text default null, p_barangay uuid default null, p_lang lang_code default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare h households%rowtype; v_phone text; v_lang lang_code; v_brgy uuid; v_sig text;
        v_vars jsonb := coalesce(p_vars, '{}'::jsonb); v_body text; v_id uuid;
begin
  if p_household is not null then
    select * into h from households where id = p_household;
    if h.id is null or h.phone is null or h.consent_at is null then return null; end if;
    if h.sms_opt_out and p_kind <> 'stop_ack' then return null; end if;
    v_phone := h.phone; v_lang := h.language; v_brgy := h.barangay_id;
  else
    v_phone := p_to_phone; v_lang := coalesce(p_lang, 'fil'); v_brgy := p_barangay;
    if v_phone is null or v_brgy is null then return null; end if;
  end if;

  select sms_signature into v_sig from barangays where id = v_brgy;
  if v_vars ? 'reason_code' then
    v_vars := v_vars || jsonb_build_object('reason',
      (select sms_phrase from reason_phrases
        where reason = (v_vars->>'reason_code')::reason_code and language = v_lang));
  end if;
  if v_vars ? 'day_date' then
    v_vars := v_vars || jsonb_build_object('day', day_name((v_vars->>'day_date')::date, v_lang));
  end if;
  v_vars := (v_vars - 'reason_code' - 'day_date') || jsonb_build_object('brgy', v_sig);

  v_body := render_sms(p_kind, v_lang, v_vars);
  insert into sms_outbox (barangay_id, household_id, to_phone, kind, body, dedupe_key)
  values (v_brgy, p_household, v_phone, p_kind, v_body, p_dedupe)
  on conflict (dedupe_key) do nothing
  returning id into v_id;
  return v_id;
exception when others then
  insert into app_errors (context, message)
  values ('enqueue_sms ' || p_kind || ' ' || coalesce(p_dedupe, ''), sqlerrm);
  return null;
end $$;

-- The core loop. checks_before_insert (0004) has already set local_date, barangay_id and is_recheck.
create or replace function checks_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare s settings%rowtype; o oops%rowtype; v_next date; v_oops uuid;
begin
  select * into s from settings where barangay_id = new.barangay_id;

  -- 1. Close open tags whose next pass has arrived
  for o in select * from oops
           where household_id = new.household_id
             and status in ('awaiting_reply', 'recheck_due')
             and next_pass_date <= new.local_date
           order by created_at
  loop
    if new.result = 'collected' then
      update oops set status = 'resolved', resolved_at = now(), closing_check_id = new.id where id = o.id;
    elsif o.status = 'recheck_due' then
      update oops set status = 'recheck_failed', resolved_at = now(), closing_check_id = new.id where id = o.id;
      insert into strikes (household_id, oops_id, points, kind)
      values (new.household_id, o.id, s.failed_recheck_strike_points, 'failed_recheck');
      perform enqueue_sms(new.household_id, 'recheck_failed',
        jsonb_build_object('reason_code', new.reason, 'day_date', next_pass_date(new.route_id, new.local_date)),
        'recheck_failed:' || new.id);
    else
      update oops set status = 'expired', resolved_at = now(), closing_check_id = new.id where id = o.id;
    end if;
  end loop;

  -- 2. A first-pass refusal opens a new oops tag. A failed re-check does not open another.
  if new.result = 'refused' and not new.is_recheck then
    v_next := next_pass_date(new.route_id, new.local_date);
    insert into oops (check_id, household_id, barangay_id, reason, refused_on, next_pass_date)
    values (new.id, new.household_id, new.barangay_id, new.reason, new.local_date, v_next)
    returning id into v_oops;
    insert into strikes (household_id, oops_id, points, kind)
    values (new.household_id, v_oops, s.refusal_strike_points, 'refusal');
    perform enqueue_sms(new.household_id, 'oops',
      jsonb_build_object('reason_code', new.reason, 'day_date', v_next), 'oops:' || new.id);
  end if;
  return null;
end $$;

create trigger checks_after_insert after insert on checks
for each row execute function checks_after_insert();

-- Disputes and expiry. Upheld returns the tag to the state it had before the dispute.
-- Internal. Not granted to anon or authenticated (see §5.9).
create or replace function apply_dispute_decision(p_dispute_id uuid, p_decision dispute_status,
                                                  p_note text, p_auto boolean, p_actor uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d disputes%rowtype; o oops%rowtype; v_day date;
begin
  if p_decision not in ('upheld', 'overturned') then raise exception 'decision must be upheld or overturned'; end if;
  select * into d from disputes where id = p_dispute_id for update;
  if d.id is null then raise exception 'dispute not found'; end if;
  if d.status <> 'pending' then return; end if;   -- already decided: do nothing, send nothing

  select * into o from oops where id = d.oops_id for update;
  update disputes
     set status = p_decision, decided_at = now(), decided_by = p_actor,
         auto_decided = p_auto, note = p_note
   where id = d.id;

  -- The tag's pass can be over by the time the dispute is decided; then name the route's next one.
  v_day := o.next_pass_date;
  if v_day < manila_today() then
    select next_pass_date(c.route_id, manila_today()) into v_day from checks c where c.id = o.check_id;
  end if;

  if p_decision = 'overturned' then
    delete from strikes where oops_id = o.id;
    update oops set status = 'overturned', resolved_at = now() where id = o.id;
    perform enqueue_sms(o.household_id, 'dispute_overturned',
      jsonb_build_object('day_date', v_day), 'dispute_overturned:' || d.id);
  else
    update oops set status = case when o.ayos_at is not null then 'recheck_due' else 'awaiting_reply' end::oops_status
     where id = o.id;
    perform enqueue_sms(o.household_id, 'dispute_upheld',
      jsonb_build_object('reason_code', o.reason, 'day_date', v_day), 'dispute_upheld:' || d.id);
  end if;
end $$;

-- Called by the dashboard (Disputes screen)
create or replace function decide_dispute(p_dispute_id uuid, p_decision dispute_status, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_brgy uuid;
begin
  select barangay_id into v_brgy from disputes where id = p_dispute_id;
  if v_brgy is null then raise exception 'dispute not found'; end if;
  if not is_coordinator_of(v_brgy) then raise exception 'not allowed'; end if;
  perform apply_dispute_decision(p_dispute_id, p_decision, p_note, false, auth.uid());
end $$;

create or replace function expire_disputes() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select di.id, s.dispute_timeout_action
             from disputes di join settings s on s.barangay_id = di.barangay_id
            where di.status = 'pending' and di.due_at < now()
  loop
    continue when r.dispute_timeout_action = 'none';
    perform apply_dispute_decision(r.id,
      (case r.dispute_timeout_action when 'uphold' then 'upheld' else 'overturned' end)::dispute_status,
      'Auto-decided: the dispute window passed', true, null);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Tags that never saw a next pass (crew skipped the house) expire after 7 days
create or replace function expire_stale_oops() returns int
language sql security definer set search_path = public as $$
  with x as (
    update oops set status = 'expired', resolved_at = now()
     where status in ('awaiting_reply', 'recheck_due') and next_pass_date < manila_today() - 7
    returning 1)
  select count(*)::int from x $$;

-- Dashboard views. security_invoker: the caller's RLS applies, so crew accounts see no rows.
create or replace view purok_weekly with (security_invoker = true) as
select c.barangay_id, h.purok_id, p.name as purok_name,
       date_trunc('week', c.local_date)::date as week_start,
       count(*) filter (where not c.is_recheck) as first_pass_checks,
       count(*) filter (where not c.is_recheck and c.result = 'refused') as first_pass_refusals,
       round(100.0 * count(*) filter (where not c.is_recheck and c.result = 'refused')
             / nullif(count(*) filter (where not c.is_recheck), 0), 1) as refusal_rate_pct
  from checks c join households h on h.id = c.household_id join puroks p on p.id = h.purok_id
 group by 1, 2, 3, 4;

create or replace view resolution_weekly with (security_invoker = true) as
select barangay_id, date_trunc('week', refused_on)::date as week_start,
       count(*) filter (where status <> 'overturned') as tags,
       count(*) filter (where status = 'resolved') as resolved,
       count(*) filter (where status in ('resolved', 'recheck_failed', 'expired')) as closed,
       count(*) filter (where status in ('awaiting_reply', 'recheck_due', 'disputed')) as still_open,
       round(100.0 * count(*) filter (where status = 'resolved')
             / nullif(count(*) filter (where status in ('resolved', 'recheck_failed', 'expired')), 0), 1)
         as resolution_rate_pct
  from oops group by 1, 2;

-- Scheduled jobs. pg_cron runs in UTC: hourly at :05, and 12:10 AM Manila daily.
select cron.schedule('expire-disputes', '5 * * * *',   $$ select expire_disputes() $$);
select cron.schedule('expire-oops',     '10 16 * * *', $$ select expire_stale_oops() $$);

-- Grants (0002 turned off the automatic ones for functions, 0003 for tables and views).
-- Every other function here is for triggers, pg_cron and the service role only.
grant execute on function decide_dispute(uuid, dispute_status, text) to authenticated;
grant select on purok_weekly, resolution_weekly to authenticated;
