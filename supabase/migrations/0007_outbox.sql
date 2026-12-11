-- 0007_outbox.sql (J5): the outbox worker's database side. Claiming and requeueing rows, old photo
-- paths and the kick trigger (ARCHITECTURE.md §5.7), call_function and two cron jobs (§12).
-- Frozen once pushed (RULES.md §6). Deploy the Edge Functions first: the sweep calls send-sms every minute.

-- Quiet hours (21:00-07:00 Manila): only replies to a text the resident just sent go out.
-- Everything else stays 'queued' and leaves at 07:00.
-- p_ignore_quiet = true only when the secret SMS_QUIET_HOURS is 'off' (late-night demo recording).
-- gateway_message_id is set here, not after the send: we send our own id to the gateway, so a webhook
-- that arrives before the worker has saved the gateway's answer still finds its row.
create or replace function claim_outbox(p_limit int default 20, p_ignore_quiet boolean default false)
returns setof sms_outbox
language sql security definer set search_path = public as $$
  update sms_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(),
                        gateway_message_id = id::text
   where id in (select id from sms_outbox
                 where status = 'queued'
                   and (p_ignore_quiet
                        or extract(hour from now() at time zone 'Asia/Manila') between 7 and 20
                        or kind in ('ayos_ack', 'ayos_denied', 'mali_ack', 'help',
                                    'stop_ack', 'start_ack', 'score_ack'))
                 order by created_at limit p_limit for update skip locked)
  returning * $$;

-- A worker that crashed mid-batch leaves rows in 'sending'; put them back after 10 minutes
create or replace function requeue_stuck_outbox() returns int
language sql security definer set search_path = public as $$
  with x as (
    update sms_outbox set status = case when attempts >= 5 then 'failed' else 'queued' end::sms_status,
                          last_error = coalesce(last_error, 'stuck in sending')
     where status = 'sending' and claimed_at < now() - interval '10 minutes'
    returning 1)
  select count(*)::int from x $$;

create or replace function old_photo_paths(p_days int default 30) returns table (name text)
language sql stable security definer set search_path = public, storage as $$
  select o.name from storage.objects o
   where o.bucket_id = 'check-photos' and o.created_at < now() - make_interval(days => p_days) $$;

-- Wakes send-sms right after new rows are queued (the 1-minute cron is the backup).
-- Must never fail: an error here would roll back the outbox insert and lose the SMS.
create or replace function kick_send_sms() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url    from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  if v_url is null or v_secret is null then return null; end if;   -- local dev / tests: cron picks it up
  perform net.http_post(
    url     := v_url || '/functions/v1/send-sms',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body    := '{}'::jsonb);
  return null;
exception when others then
  return null;
end $$;

create trigger sms_outbox_kick after insert on sms_outbox
for each statement execute function kick_send_sms();

-- Calls one of our Edge Functions with the shared cron secret
create or replace function call_function(p_name text) returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body    := '{}'::jsonb) $$;

-- Scheduled jobs. pg_cron runs in UTC: every minute, and 2:00 AM Manila daily.
select cron.schedule('send-sms-sweep',  '* * * * *',   $$ select call_function('send-sms') $$);
select cron.schedule('cleanup-photos',  '0 18 * * *',  $$ select call_function('cleanup-photos') $$);

-- No grants: everything here is for the service role, triggers and pg_cron only (§5.9).
