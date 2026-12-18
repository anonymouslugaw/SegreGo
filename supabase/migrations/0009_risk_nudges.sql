-- 0009_risk_nudges.sql (J7): risk score view and the nightly nudge (ARCHITECTURE.md §5.8, PRD §6.6),
-- cron job nudges (§12), grants (§5.9). Frozen once pushed (RULES.md §6).

-- Risk score: first-pass refusals only, overturned tags excluded, last 8 weeks.
-- security_invoker: the caller's RLS applies, so crew accounts see no rows.
create or replace view risk_scores with (security_invoker = true) as
with fp as (
  select c.household_id, c.local_date, c.reason,
         row_number() over (partition by c.household_id order by c.checked_at desc) as rn
    from checks c join oops o on o.check_id = c.id
   where c.result = 'refused' and not c.is_recheck and o.status <> 'overturned'
     and c.local_date >= manila_today() - 56
), agg as (
  select household_id,
         count(*)::int as refusals_8w,
         (manila_today() - max(local_date))::int as days_since_last,
         max(reason::text) filter (where rn = 1) as last_reason,
         max(reason::text) filter (where rn = 2) as prev_reason,
         mode() within group (order by reason) as top_reason
    from fp group by household_id
)
select h.id as household_id, h.barangay_id, h.purok_id,
       coalesce(a.refusals_8w, 0) as refusals_8w,
       a.days_since_last,
       coalesce(a.last_reason = a.prev_reason, false) as same_reason_twice,
       a.top_reason,
       round((0.5 * least(coalesce(a.refusals_8w, 0) / 4.0, 1)
            + 0.3 * coalesce(exp(-a.days_since_last / 14.0), 0)
            + 0.2 * case when a.last_reason = a.prev_reason then 1 else 0 end)::numeric, 3) as score
  from households h left join agg a on a.household_id = h.id;

-- Runs at 7:00 PM Manila. For each route collecting tomorrow: the top nudge_top_share of the households
-- that can receive SMS (rounded up), with score >= nudge_min_score and no nudge in nudge_cooldown_days.
create or replace function enqueue_nudges() returns int
language plpgsql security definer set search_path = public as $$
declare v_tomorrow date := manila_today() + 1; n int := 0; r record;
begin
  for r in
    with eligible as (
      select h.id as household_id, rk.score, rk.top_reason,
             s.nudge_top_share, s.nudge_min_score, s.nudge_cooldown_days,
             row_number() over (partition by ro.id order by rk.score desc) as rnk,
             count(*) over (partition by ro.id) as route_size
        from routes ro
        join route_stops rs on rs.route_id = ro.id
        join households h   on h.id = rs.household_id
        join settings s     on s.barangay_id = h.barangay_id
        join risk_scores rk on rk.household_id = h.id
       where extract(isodow from v_tomorrow)::int = any(ro.collection_days)
         and h.consent_at is not null and not h.sms_opt_out and h.phone is not null
    )
    select * from eligible e
     where e.rnk <= ceil(e.route_size * e.nudge_top_share)
       and e.score >= e.nudge_min_score and e.top_reason is not null
       and not exists (select 1 from sms_outbox so
                        where so.household_id = e.household_id and so.kind = 'nudge'
                          and so.created_at > now() - make_interval(days => e.nudge_cooldown_days))
  loop
    if enqueue_sms(r.household_id, 'nudge', jsonb_build_object('reason_code', r.top_reason),
                   'nudge:' || r.household_id || ':' || v_tomorrow) is not null then
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- Scheduled job. pg_cron runs in UTC: 11:00 UTC is 7:00 PM Manila, the same calendar date.
select cron.schedule('nudges', '0 11 * * *', $$ select enqueue_nudges() $$);

-- Grants (automatic ones are off, 0002 and 0003). The dashboard reads the view; enqueue_nudges is
-- for pg_cron and the service role only (§5.9).
grant select on risk_scores to authenticated;
