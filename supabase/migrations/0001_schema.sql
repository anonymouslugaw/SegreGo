-- 0001_schema.sql (J1): extensions, enums, all tables and indexes (ARCHITECTURE.md §4).
-- RLS for every table is enabled in 0002_helpers_rls.sql. Frozen once pushed (RULES.md §6).

-- Extensions (enable in Dashboard > Database > Extensions if the statements fail)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Enums
create type app_role     as enum ('crew', 'coordinator', 'admin');
create type lang_code    as enum ('fil', 'en');
create type check_result as enum ('collected', 'refused');
create type reason_code  as enum ('HALO', 'KULAY', 'BENTA', 'PANGANIB', 'MATULIS');
create type oops_status  as enum ('awaiting_reply', 'recheck_due', 'disputed', 'resolved',
                                  'recheck_failed', 'overturned', 'expired');
create type dispute_status as enum ('pending', 'upheld', 'overturned');
create type sms_kind     as enum ('oops', 'ayos_ack', 'ayos_denied', 'mali_ack', 'dispute_upheld',
                                  'dispute_overturned', 'recheck_failed', 'nudge', 'scoreboard',
                                  'help', 'stop_ack', 'start_ack', 'score_ack');
create type sms_status   as enum ('queued', 'sending', 'sent_to_gateway', 'sent', 'delivered',
                                  'failed', 'blocked_allowlist');

-- Barangays and their rules
create table barangays (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  slug          text not null unique,
  sms_signature text not null check (char_length(sms_signature) <= 14),  -- e.g. 'Brgy Maliwanag'
  created_at    timestamptz not null default now()
);

create table settings (
  barangay_id                  uuid primary key references barangays(id) on delete cascade,
  second_chances_per_month     int  not null default 1 check (second_chances_per_month between 0 and 4),
  refusal_strike_points        int  not null default 1 check (refusal_strike_points between 0 and 5),
  failed_recheck_strike_points int  not null default 2 check (failed_recheck_strike_points between 0 and 5),
  dispute_hours                int  not null default 48 check (dispute_hours between 1 and 168),
  dispute_timeout_action       text not null default 'overturn'
                               check (dispute_timeout_action in ('overturn', 'uphold', 'none')),
  nudge_top_share              numeric(4,3) not null default 0.100 check (nudge_top_share between 0 and 1),
  nudge_min_score              numeric(4,3) not null default 0.300 check (nudge_min_score between 0 and 1),
  nudge_cooldown_days          int  not null default 7 check (nudge_cooldown_days between 1 and 30),
  scoreboard_monthly_all       boolean not null default true,
  wet_bag_color                text not null default 'black' check (wet_bag_color in ('black', 'white', 'green')),
  dry_bag_color                text not null default 'white' check (dry_bag_color in ('black', 'white', 'green')),
  enabled_reasons              reason_code[] not null
                               default array['HALO','KULAY','BENTA','PANGANIB','MATULIS']::reason_code[],
  updated_at                   timestamptz not null default now(),
  check (wet_bag_color <> dry_bag_color)
);

create table puroks (
  id           uuid primary key default gen_random_uuid(),
  barangay_id  uuid not null references barangays(id) on delete cascade,
  name         text not null check (char_length(name) <= 12),   -- shown as "Purok {name}"
  leader_name  text,
  leader_phone text check (leader_phone ~ '^\+639[0-9]{9}$'),
  sort_order   int  not null default 0,
  unique (barangay_id, name)
);

create table households (
  id                uuid primary key default gen_random_uuid(),
  barangay_id       uuid not null references barangays(id) on delete cascade,
  purok_id          uuid not null references puroks(id),
  label             text not null,                -- e.g. 'P2-014'
  address_hint      text,                         -- e.g. 'Narra St., blue gate'
  phone             text check (phone ~ '^\+639[0-9]{9}$'),
  language          lang_code not null default 'fil',
  consent_at        timestamptz,                  -- SMS only when not null
  consent_source    text,                         -- e.g. 'paper form', 'demo team member'
  sms_opt_out       boolean not null default false,
  scoreboard_opt_in boolean not null default false,
  created_at        timestamptz not null default now(),
  unique (barangay_id, label)
);
create index households_phone_idx on households (phone);
create index households_purok_idx on households (purok_id);

create table crews (
  id          uuid primary key default gen_random_uuid(),
  barangay_id uuid not null references barangays(id) on delete cascade,
  code        text not null unique check (code ~ '^[A-Z0-9]{3,12}$'),  -- e.g. 'TRUCK1'
  name        text not null,
  created_at  timestamptz not null default now()
);

create table profiles (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  role         app_role not null,
  barangay_id  uuid not null references barangays(id),
  crew_id      uuid references crews(id),
  display_name text not null,
  check ((role = 'crew') = (crew_id is not null))
);

create table routes (
  id              uuid primary key default gen_random_uuid(),
  barangay_id     uuid not null references barangays(id) on delete cascade,
  crew_id         uuid not null references crews(id),
  name            text not null,
  collection_days int[] not null check (collection_days <@ array[1,2,3,4,5,6,7] and cardinality(collection_days) > 0)
                  -- ISO weekday: 1 = Monday ... 7 = Sunday
);

create table route_stops (
  route_id     uuid not null references routes(id) on delete cascade,
  household_id uuid not null references households(id) on delete cascade,
  seq          int  not null,
  primary key (route_id, household_id),
  unique (route_id, seq)
);

-- What the crew saw. id is generated on the phone (crypto.randomUUID()).
create table checks (
  id           uuid primary key,
  barangay_id  uuid not null references barangays(id),       -- set by trigger
  household_id uuid not null references households(id),
  crew_id      uuid not null references crews(id),
  route_id     uuid not null references routes(id),
  checked_at   timestamptz not null,
  local_date   date not null,                                -- set by trigger (Asia/Manila)
  result       check_result not null,
  reason       reason_code,
  photo_path   text,
  is_recheck   boolean not null default false,               -- set by trigger
  device_id    text,
  synced_at    timestamptz not null default now(),
  constraint reason_matches_result check ((result = 'refused') = (reason is not null))
);
create index checks_household_idx on checks (household_id, checked_at desc);
create index checks_date_idx on checks (barangay_id, local_date);

-- One oops tag per first-pass refusal
create table oops (
  id               uuid primary key default gen_random_uuid(),
  check_id         uuid not null unique references checks(id),
  household_id     uuid not null references households(id),
  barangay_id      uuid not null references barangays(id),
  reason           reason_code not null,
  status           oops_status not null default 'awaiting_reply',
  refused_on       date not null,
  next_pass_date   date not null,
  ayos_at          timestamptz,
  mali_at          timestamptz,
  resolved_at      timestamptz,
  closing_check_id uuid references checks(id),
  created_at       timestamptz not null default now()
);
create index oops_household_status_idx on oops (household_id, status);

create table disputes (
  id           uuid primary key default gen_random_uuid(),
  oops_id      uuid not null unique references oops(id),
  household_id uuid not null references households(id),
  barangay_id  uuid not null references barangays(id),
  status       dispute_status not null default 'pending',
  opened_at    timestamptz not null default now(),
  due_at       timestamptz not null,
  decided_at   timestamptz,
  decided_by   uuid references auth.users(id),
  auto_decided boolean not null default false,
  note         text
);

-- Ledger, so an overturned strike can be deleted cleanly
create table strikes (
  id           uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id),
  oops_id      uuid not null references oops(id) on delete cascade,
  points       int  not null,
  kind         text not null check (kind in ('refusal', 'failed_recheck')),
  created_at   timestamptz not null default now()
);

-- Message text lives in data so the team can fix wording without code changes
create table sms_templates (
  kind     sms_kind  not null,
  language lang_code not null,
  body     text      not null,
  primary key (kind, language)
);

create table reason_phrases (
  reason     reason_code not null,
  language   lang_code   not null,
  sms_phrase text not null,
  crew_label text not null,
  primary key (reason, language),
  check ((language = 'fil' and char_length(sms_phrase) <= 27)
      or (language = 'en'  and char_length(sms_phrase) <= 28))
);

create table sms_outbox (
  id                 uuid primary key default gen_random_uuid(),
  barangay_id        uuid not null references barangays(id),
  household_id       uuid references households(id),     -- null for purok-leader messages
  to_phone           text not null check (to_phone ~ '^\+639[0-9]{9}$'),
  kind               sms_kind not null,
  body               text not null check (char_length(body) <= 160),
  dedupe_key         text not null unique,
  status             sms_status not null default 'queued',
  attempts           int  not null default 0,
  last_error         text,
  gateway_message_id text unique,          -- we send our own id (= this row's id) to the gateway
  created_at         timestamptz not null default now(),
  claimed_at         timestamptz,          -- set when the send worker picks the row up
  sent_at            timestamptz,
  delivered_at       timestamptz
);
create index sms_outbox_status_idx on sms_outbox (status, created_at);
create index sms_outbox_household_kind_idx on sms_outbox (household_id, kind, created_at desc);

create table sms_inbound (
  id                 uuid primary key default gen_random_uuid(),
  gateway_message_id text not null unique,
  from_phone         text not null,
  body               text not null,
  received_at        timestamptz not null,
  barangay_id        uuid references barangays(id),
  household_id       uuid references households(id),
  keyword            text,
  result             text,
  handled_at         timestamptz,
  created_at         timestamptz not null default now()
);

create table thanks (
  id           uuid primary key default gen_random_uuid(),
  inbound_id   uuid not null unique references sms_inbound(id),
  household_id uuid not null references households(id),
  crew_id      uuid not null references crews(id),
  created_at   timestamptz not null default now()
);

create table app_errors (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  context text not null,
  message text not null
);
