-- 0010_scoreboard.sql (J8): the Sunday purok scoreboard SMS (PRD BR-22 to BR-24, ARCHITECTURE.md §5.8)
-- and its cron job (§12). Frozen once pushed (RULES.md §6). The SMS wording is data, loaded by 0005.
--
-- Differences from the §5.8 sketch, agreed with the team on Dec 18:
-- * p_today (default manila_today()) lets the smoke test run fixed past weeks. pg_cron calls it with no
--   argument, and only postgres and the service role can call it at all.
-- * Rates are rounded once, from the counts, and the delta is this week's whole number minus last week's,
--   so the numbers in two Sunday texts always add up.
-- * A household whose phone is its own purok's leader phone gets only the leader text (Filipino).
-- * No leader text to a number whose household replied STOP (BR-26).
create or replace function enqueue_scoreboard(p_today date default manila_today()) returns int
language plpgsql security definer set search_path = public as $$
declare v_this date := date_trunc('week', p_today)::date; v_prev date := v_this - 7;
        v_first_sunday boolean := extract(day from p_today) <= 7;
        r record; t record; hh record; v_vars jsonb; v_delta int; n int := 0;
begin
  for r in
    select p.id as purok_id, p.barangay_id, p.name, p.leader_phone, s.scoreboard_monthly_all,
           round(100.0 * (cw.first_pass_checks - cw.first_pass_refusals) / cw.first_pass_checks)::int as rate,
           round(100.0 * (pw.first_pass_checks - pw.first_pass_refusals) / pw.first_pass_checks)::int as prev_rate
      from puroks p
      join settings s on s.barangay_id = p.barangay_id
      join purok_weekly cw on cw.purok_id = p.id and cw.week_start = v_this and cw.first_pass_checks > 0
      left join purok_weekly pw on pw.purok_id = p.id and pw.week_start = v_prev and pw.first_pass_checks > 0
     order by p.barangay_id, p.sort_order
  loop
    select pr.name, round(100.0 * (x.first_pass_checks - x.first_pass_refusals) / x.first_pass_checks)::int as rate into t
      from purok_weekly x join puroks pr on pr.id = x.purok_id
     where x.barangay_id = r.barangay_id and x.week_start = v_this and x.first_pass_checks > 0
     order by x.first_pass_refusals::numeric / x.first_pass_checks, pr.sort_order limit 1;
    v_delta := coalesce(r.rate - r.prev_rate, 0);   -- no checks last week: +0
    v_vars := jsonb_build_object('purok', r.name, 'rate', r.rate,
                'delta', case when v_delta >= 0 then '+' || v_delta else v_delta::text end,
                'top', t.name, 'top_rate', t.rate);

    if r.leader_phone is not null
       and not exists (select 1 from households where phone = r.leader_phone and sms_opt_out) then
      if enqueue_sms(null, 'scoreboard', v_vars, 'scoreboard:leader:' || r.purok_id || ':' || v_this,
                     r.leader_phone, r.barangay_id, 'fil') is not null then n := n + 1; end if;
    end if;
    for hh in select id from households
               where purok_id = r.purok_id and consent_at is not null and not sms_opt_out and phone is not null
                 and phone is distinct from r.leader_phone
                 and (scoreboard_opt_in or (v_first_sunday and r.scoreboard_monthly_all))
    loop
      if enqueue_sms(hh.id, 'scoreboard', v_vars, 'scoreboard:' || hh.id || ':' || v_this) is not null then
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end $$;

-- Scheduled job. pg_cron runs in UTC: Sunday 10:00 UTC is Sunday 6:00 PM Manila, the same calendar date,
-- so p_today is that Sunday and the week is the Monday to Sunday that just ended.
select cron.schedule('scoreboard', '0 10 * * 0', $$ select enqueue_scoreboard() $$);

-- No grants (automatic ones are off, 0002 and 0003): enqueue_scoreboard is for pg_cron and the service
-- role only (§5.9). The dashboard already reads purok_weekly (granted in 0006).
