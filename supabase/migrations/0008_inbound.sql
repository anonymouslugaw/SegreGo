-- 0008_inbound.sql (J6): what a resident's reply does (ARCHITECTURE.md §5.4, PRD §6.2-§6.9, §7.1).
-- sms-webhook stores each received SMS in sms_inbound, then calls handle_inbound, which is safe to repeat.
-- Frozen once pushed (RULES.md §6).

-- Keyword = first word (split on any whitespace, so a line break after AYOS still counts), upper-cased,
-- letters only. Accepted: AYOS, MALI, SALAMAT, SCORE, STOP, START. Anything else gets the help SMS
-- at most once per household per day.
create or replace function handle_inbound(p_inbound_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare m sms_inbound%rowtype; h households%rowtype; s settings%rowtype; o oops%rowtype;
        v_kw text; v_result text; v_used int; v_month_start timestamptz; v_crew uuid; v_day date;
begin
  select * into m from sms_inbound where id = p_inbound_id for update;
  if m.id is null then return 'not_found'; end if;
  if m.handled_at is not null then return m.result; end if;

  select * into h from households where phone = m.from_phone order by created_at limit 1;
  if h.id is null then
    update sms_inbound set handled_at = now(), result = 'unknown_sender' where id = m.id;
    return 'unknown_sender';
  end if;
  select * into s from settings where barangay_id = h.barangay_id;

  v_kw := regexp_replace(upper(coalesce(substring(m.body from '\S+'), '')), '[^A-Z]', '', 'g');
  select * into o from oops
   where household_id = h.id and status in ('awaiting_reply', 'recheck_due', 'disputed')
   order by created_at desc limit 1;

  if v_kw = 'AYOS' then
    if o.id is null then
      v_result := 'ayos_no_open_tag';
      perform enqueue_sms(h.id, 'help', '{}'::jsonb, 'help:' || h.id || ':' || manila_today());
    elsif o.status <> 'awaiting_reply' then
      v_result := 'ayos_duplicate';
    else
      -- The tag's pass can be over (the crew skipped the house); then name the route's next one, as
      -- apply_dispute_decision does. An accepted AYOS also moves the tag to that day, so the re-check
      -- and expire_stale_oops follow what the text promised.
      v_day := o.next_pass_date;
      if v_day < manila_today() then
        select next_pass_date(c.route_id, manila_today()) into v_day from checks c where c.id = o.check_id;
      end if;
      v_month_start := date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila';
      select count(*) into v_used from oops where household_id = h.id and ayos_at >= v_month_start;
      if v_used >= s.second_chances_per_month then
        v_result := 'ayos_denied';
        perform enqueue_sms(h.id, 'ayos_denied', jsonb_build_object('day_date', v_day), 'ayos_denied:' || o.id);
      else
        update oops set status = 'recheck_due', ayos_at = now(), next_pass_date = v_day where id = o.id;
        v_result := 'ayos_accepted';
        perform enqueue_sms(h.id, 'ayos_ack', jsonb_build_object('day_date', v_day), 'ayos_ack:' || o.id);
      end if;
    end if;

  elsif v_kw = 'MALI' then
    if o.id is null then
      v_result := 'mali_no_open_tag';
      perform enqueue_sms(h.id, 'help', '{}'::jsonb, 'help:' || h.id || ':' || manila_today());
    elsif o.status = 'disputed' or o.mali_at is not null then
      v_result := 'mali_duplicate';            -- one dispute per tag, even after it is decided
    else
      update oops set status = 'disputed', mali_at = now() where id = o.id;
      insert into disputes (oops_id, household_id, barangay_id, due_at)
      values (o.id, h.id, h.barangay_id, now() + make_interval(hours => s.dispute_hours))
      on conflict (oops_id) do nothing;
      v_result := 'dispute_opened';
      perform enqueue_sms(h.id, 'mali_ack', jsonb_build_object('hours', s.dispute_hours), 'mali_ack:' || o.id);
    end if;

  elsif v_kw = 'SALAMAT' then
    select crew_id into v_crew from checks where household_id = h.id order by checked_at desc limit 1;
    if v_crew is null then
      v_result := 'thanks_no_crew';
    else
      insert into thanks (inbound_id, household_id, crew_id) values (m.id, h.id, v_crew) on conflict do nothing;
      v_result := 'thanks_recorded';
    end if;

  elsif v_kw = 'SCORE' then
    update households set scoreboard_opt_in = true where id = h.id;
    v_result := 'score_opt_in';
    perform enqueue_sms(h.id, 'score_ack', '{}'::jsonb, 'score_ack:' || m.id);

  elsif v_kw = 'STOP' then
    perform enqueue_sms(h.id, 'stop_ack', '{}'::jsonb, 'stop_ack:' || m.id);   -- before opting out
    update households set sms_opt_out = true, scoreboard_opt_in = false where id = h.id;
    v_result := 'opted_out';

  elsif v_kw = 'START' then
    update households set sms_opt_out = false where id = h.id;
    v_result := 'opted_in';
    perform enqueue_sms(h.id, 'start_ack', '{}'::jsonb, 'start_ack:' || m.id);

  else
    v_result := 'unknown_keyword';
    perform enqueue_sms(h.id, 'help', '{}'::jsonb, 'help:' || h.id || ':' || manila_today());
  end if;

  update sms_inbound
     set barangay_id = h.barangay_id, household_id = h.id, keyword = nullif(v_kw, ''),
         result = v_result, handled_at = now()
   where id = m.id;
  return v_result;
end $$;

-- No grants: handle_inbound is for the service role (sms-webhook) only (§5.9).
