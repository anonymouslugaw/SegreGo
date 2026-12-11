-- 0006_loop.sql (J4): the rules engine. Rendering and queueing SMS (ARCHITECTURE.md §5.2) and
-- checks_after_insert with its trigger (§5.3): oops tags, strikes, SMS.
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
