# ARCHITECTURE.md — SegreGo

> Source-of-truth order: `PRD.md` (what and why) → `ARCHITECTURE.md` (how) → `BUILD_PLAN.md` (when and who) → `RULES.md` (how we work).
> If two files disagree, the earlier file in that list wins. Report the conflict instead of guessing.
> Product name: SegreGo. Code never types it; it uses the constant `APP_NAME` from `src/config.ts`.

---

## 1. System overview

SegreGo turns a refused garbage bag into a specific SMS reason and one second-chance pickup.
It has four moving parts:

```
┌────────────────────┐   sync (HTTPS, when online)   ┌───────────────────────────────────────────┐
│ Crew phone (PWA)   │ ─────────────────────────────▶│ Supabase (one project, free plan)          │
│ React + Dexie      │ ◀───────────── route ──────── │  • Postgres: tables, rules, triggers       │
└────────────────────┘                               │  • Edge Functions: send-sms, sms-webhook,  │
                                                     │    cleanup-photos                          │
┌────────────────────┐   reads views, decides        │  • pg_cron jobs: sweep, nudges,            │
│ Barangay dashboard │ ◀───────── disputes ────────▶ │    scoreboard, expiries                    │
│ same React app     │                               │  • Storage: private photo bucket           │
└────────────────────┘                               └───────────────┬────────────▲──────────────┘
                                                        send (REST)  │            │ webhooks (HTTPS, HMAC)
                                                                     ▼            │
                                                     ┌───────────────────────────────────────────┐
                                                     │ Gateway phone: SMS Gateway for Android     │
                                                     │ (cloud mode, prepaid SIM)                  │
                                                     └───────────────┬────────────▲──────────────┘
                                                                SMS  │            │ reply
                                                                     ▼            │
                                                     ┌───────────────────────────────────────────┐
                                                     │ Residents' phones (any phone, keypad OK)   │
                                                     └───────────────────────────────────────────┘
```

**Core design rule:** every outgoing SMS is a row in `sms_outbox` with a unique `dedupe_key`. Nothing else sends SMS. That is what makes "sent exactly once" true even when phones re-sync and the gateway retries webhooks.

**Second design rule:** business rules live in Postgres (triggers and functions), not in the browser. The phone only records what the crew saw. The server decides whether a check is a re-check, opens oops tags, adds strikes and queues SMS.

---

## 2. Tech stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Language | TypeScript, `strict: true` | Frontend and Edge Functions |
| Frontend build | Vite + React 18+ | Single-page app |
| Routing | `react-router-dom` | Admin routes lazy-loaded so the crew bundle stays small |
| Styling | Tailwind CSS | Install per Tailwind's current docs for Vite |
| PWA | `vite-plugin-pwa` (Workbox `generateSW`) | App shell precache, install prompt |
| Offline storage | `dexie` + `dexie-react-hooks` | IndexedDB wrapper |
| Backend | Supabase: Postgres 15+, Auth, Storage, Edge Functions (Deno), `pg_cron`, `pg_net`, Vault | Hosted project in the Singapore region |
| Charts | `recharts` | Admin only |
| Icons | `lucide-react` | Reason icons and UI |
| Validation | `zod` | Form and payload validation |
| Swipe | `react-swipeable` | Crew swipe gestures |
| Photo compression | `browser-image-compression` | Target about 100 KB |
| Tests | `vitest`, `@testing-library/react`, `jsdom`, `fake-indexeddb` | Plus one SQL smoke test |
| Scripts | `tsx`, `@supabase/supabase-js` in their own `scripts/package.json` | Seed, demo scenario and webhook registration. Kept separate from the app's `package.json` so backend and frontend work never touch the same file |
| Hosting | Vercel (static SPA) | HTTPS is required for the service worker |
| SMS | SMS Gateway for Android, cloud mode | Open-source app on a spare Android phone with a prepaid SIM |

No other runtime dependencies without asking (see `RULES.md`).

---

## 3. Repository layout

```
/
├── CLAUDE.md                     # imports RULES.md (see RULES.md §10)
├── RULES.md  PRD.md  ARCHITECTURE.md  BUILD_PLAN.md
├── README.md                     # written in task F8
├── .env.example                  # every variable name, no values
├── .gitignore                    # includes .env, .env.local, .env.*.local, dist, node_modules
├── .claude/settings.json         # permission rules from RULES.md §2
├── .github/workflows/keepalive.yml
├── vercel.json
├── package.json  tsconfig.json  vite.config.ts  index.html  eslint.config.js
├── public/
│   └── icons/ icon-192.png  icon-512.png  maskable-512.png
├── src/
│   ├── main.tsx                  # mounts <App/>, registers service worker
│   ├── App.tsx                   # router + auth gate
│   ├── config.ts                 # APP_NAME, constants (see §11)
│   ├── lib/
│   │   ├── supabase.ts           # createClient with VITE_ vars
│   │   ├── auth.ts               # signIn helpers, useProfile()
│   │   ├── phone.ts              # normalizePhone(), maskPhone()
│   │   ├── dates.ts              # manilaToday(), formatManila()
│   │   ├── types.ts              # shared TS types mirroring DB enums, RPC results and views
│   │   └── api/                  # the only place UI code talks to the backend (§11.3)
│   │       ├── index.ts          # picks real or mock by VITE_USE_MOCKS
│   │       ├── crew.ts           # CrewApi interface + Supabase implementation (Eiko)
│   │       ├── crewMock.ts       # in-memory CrewApi (Eiko)
│   │       ├── admin.ts          # AdminApi interface + Supabase implementation (Fiona)
│   │       ├── adminMock.ts      # in-memory AdminApi (Fiona)
│   │       └── mockData.ts       # deterministic fake demo barangay shared by both mocks
│   ├── shared/                   # Button, Card, Sheet, Banner, Spinner, ErrorBox
│   ├── crew/
│   │   ├── strings.ts            # Filipino UI strings (English in comments)
│   │   ├── reasons.ts            # reason codes → icon, color, label
│   │   ├── db.ts                 # Dexie schema (§8.1)
│   │   ├── sync.ts               # sync engine (§8.3)
│   │   ├── photo.ts              # capture + compress
│   │   ├── CrewLogin.tsx
│   │   ├── CrewToday.tsx         # route list + swipe
│   │   ├── StopCard.tsx
│   │   ├── ReasonSheet.tsx
│   │   ├── SyncBadge.tsx
│   │   └── SyncLog.tsx
│   └── admin/
│       ├── AdminLogin.tsx
│       ├── AdminLayout.tsx
│       ├── Overview.tsx
│       ├── Disputes.tsx
│       ├── Households.tsx
│       ├── SmsLog.tsx
│       ├── Settings.tsx
│       ├── PrintSummary.tsx
│       └── simulation/
│           ├── simulate.ts       # pure, seeded generator (§10)
│           ├── simulate.test.ts
│           └── SimulationPage.tsx
├── supabase/
│   ├── config.jsonc              # "functions": verify_jwt false for send-sms, sms-webhook, cleanup-photos
│   ├── migrations/               # see §3.1 for what goes in each file
│   │   ├── 0001_schema.sql
│   │   ├── 0002_helpers_rls.sql
│   │   ├── 0003_table_grants.sql
│   │   ├── 0004_crew_api.sql
│   │   ├── 0005_sms_content.sql
│   │   ├── 0006_loop.sql
│   │   ├── 0007_outbox.sql
│   │   ├── 0008_inbound.sql
│   │   ├── 0009_risk_nudges.sql
│   │   └── 0010_scoreboard.sql
│   ├── tests/loop_smoke.sql
│   └── functions/
│       ├── _shared/gateway.ts    # send via gateway API
│       ├── _shared/hmac.ts       # webhook signature check
│       ├── _shared/db.ts         # service-role client
│       ├── send-sms/index.ts
│       ├── sms-webhook/index.ts
│       └── cleanup-photos/index.ts
└── scripts/                      # its own small Node project (Jace)
    ├── package.json              # tsx + @supabase/supabase-js; scripts seed, demo:scenario, register-webhooks
    ├── seed.ts                   # demo barangay, puroks, households, crews, users
    ├── demo-scenario.ts          # §13
    └── register-webhooks.ts      # registers 4 webhooks on the gateway
```

Also in the repo (from `RULES.md` §2–§3): `.claude/hooks/block-git-writes.mjs` and the git guard in `.githooks/` (`pre-commit`, `pre-push`, `reference-transaction`, `commit-msg`).

### 3.1 Migration files

Migrations follow the build order, so each task adds new files and never edits a file that has already been pushed to the shared Supabase project (`RULES.md` §6).

| File | Task | Contents |
| --- | --- | --- |
| `0001_schema.sql` | J1 | §4: extensions, enums, all tables and indexes |
| `0002_helpers_rls.sql` | J1 | Default-privilege lockdown (§5.9, first two statements), §5.1 helpers and their grants, §6 RLS, §7 storage bucket and policies |
| `0003_table_grants.sql` | J1 | Table privileges: `authenticated` gets only what the §6 policies need, `anon` none, `service_role` all (automatic grants are off in this project) |
| `0004_crew_api.sql` | J3 | §5.3 `checks_before_insert` and its trigger (sync needs `local_date` and `barangay_id` filled), §5.6 crew RPCs and their grants |
| `0005_sms_content.sql` | J4 (wording from PRD §7; changes from E10 go in a later migration) | §7 `sms_templates` and `reason_phrases` rows |
| `0006_loop.sql` | J4 | §5.2 render and enqueue, §5.3 `checks_after_insert` and its trigger, §5.5 disputes and `expire_stale_oops`, views `purok_weekly` and `resolution_weekly` from §5.8, cron jobs `expire-disputes` and `expire-oops`, grants |
| `0007_outbox.sql` | J5 | §5.7 outbox RPCs and the kick trigger, `call_function`, cron jobs `send-sms-sweep` and `cleanup-photos` |
| `0008_inbound.sql` | J6 | §5.4 `handle_inbound` |
| `0009_risk_nudges.sql` | J7 | View `risk_scores` and `enqueue_nudges` from §5.8, cron job `nudges` |
| `0010_scoreboard.sql` | J8 | `enqueue_scoreboard(date)` from §5.8, cron job `scoreboard` |

A fix to an already-pushed migration goes in a new file (`0011_fix_<what>.sql`, and so on).

---

## 4. Database schema (`supabase/migrations/0001_schema.sql`)

All timestamps are `timestamptz`. All "local" dates are Asia/Manila dates. Every table gets row-level security in `0002_helpers_rls.sql`.

```sql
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
```

---

## 5. Database functions and triggers (spread over migrations `0002`–`0010`, see §3.1)

Every function that bypasses RLS is `security definer` with `set search_path = public`. Execute grants are listed in §5.9.

### 5.1 Helpers

```sql
create or replace function manila_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Manila')::date $$;

create or replace function day_name(d date, l lang_code) returns text
language sql immutable as $$
  select case l
    when 'fil' then (array['Lunes','Martes','Miyerkules','Huwebes','Biyernes','Sabado','Linggo'])[extract(isodow from d)::int]
    else            (array['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])[extract(isodow from d)::int]
  end $$;

-- Next date after p_after that is a collection day of the route
create or replace function next_pass_date(p_route_id uuid, p_after date) returns date
language plpgsql stable as $$
declare v_days int[]; d date;
begin
  select collection_days into v_days from routes where id = p_route_id;
  for i in 1..7 loop
    d := p_after + i;
    if extract(isodow from d)::int = any(v_days) then return d; end if;
  end loop;
  return p_after + 7;
end $$;

create or replace function my_crew_id() returns uuid
language sql stable security definer set search_path = public as $$
  select crew_id from profiles where user_id = auth.uid() and role = 'crew' $$;

create or replace function my_barangay_id() returns uuid
language sql stable security definer set search_path = public as $$
  select barangay_id from profiles where user_id = auth.uid() $$;

create or replace function is_coordinator_of(p_barangay uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles
                 where user_id = auth.uid() and role in ('coordinator','admin') and barangay_id = p_barangay) $$;

create or replace function crew_can_check(p_route uuid, p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from routes r join route_stops rs on rs.route_id = r.id
                 where r.id = p_route and rs.household_id = p_household and r.crew_id = my_crew_id()) $$;

create or replace function ping() returns int language sql stable as $$ select 1 $$;
```

### 5.2 Rendering and queueing SMS

Templates use the placeholders `{brgy} {reason} {day} {hours} {purok} {rate} {delta} {top} {top_rate}`. Callers pass `reason_code` and `day_date`; `enqueue_sms` converts them into `{reason}` and `{day}` in the recipient's language.

```sql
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
```

### 5.3 Check triggers (the core loop)

```sql
create or replace function checks_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select barangay_id into new.barangay_id from households where id = new.household_id;
  new.checked_at := least(new.checked_at, now());   -- a phone with a clock set in the future can't create future checks
  new.local_date := (new.checked_at at time zone 'Asia/Manila')::date;
  new.is_recheck := exists (select 1 from oops o
                            where o.household_id = new.household_id
                              and o.status = 'recheck_due'
                              and o.next_pass_date <= new.local_date);
  new.synced_at := now();
  return new;
end $$;

create trigger checks_before_insert before insert on checks
for each row execute function checks_before_insert();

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
```

Because the phone inserts with `ON CONFLICT (id) DO NOTHING`, a re-synced check never fires the AFTER trigger a second time.

### 5.4 Inbound SMS handling

Keyword = first whitespace-separated word of the message (spaces, tabs or line breaks), upper-cased, letters only. If an accepted AYOS arrives after the tag's pass date, the reply names the route's next pass and the tag moves to it. Accepted: `AYOS`, `MALI`, `SALAMAT`, `SCORE`, `STOP`, `START`. Anything else gets the help SMS at most once per household per day.

```sql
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
```

### 5.5 Disputes

Upheld returns the tag to the state it had before the dispute, so the resident can still reply AYOS or be re-checked.

Two functions: `apply_dispute_decision` does the work and is callable only by the service role and pg_cron; `decide_dispute` is the only one the dashboard can call, and it checks that the caller is a coordinator of that barangay.

```sql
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
```

### 5.6 Crew RPCs

```sql
create or replace function get_crew_route(p_date date default null, p_force boolean default false)
returns table (route_id uuid, household_id uuid, seq int, label text, address_hint text,
               purok_name text, is_recheck boolean, recheck_reason reason_code, last_result check_result)
language plpgsql stable security definer set search_path = public as $$
declare v_crew uuid := my_crew_id(); v_date date := coalesce(p_date, manila_today());
begin
  if v_crew is null then raise exception 'not a crew account'; end if;
  return query
  select r.id, h.id, rs.seq, h.label, h.address_hint, p.name,
         exists (select 1 from oops o where o.household_id = h.id and o.status = 'recheck_due' and o.next_pass_date <= v_date),
         (select o.reason from oops o where o.household_id = h.id and o.status = 'recheck_due' order by o.created_at desc limit 1),
         (select c.result from checks c where c.household_id = h.id and c.local_date = v_date order by c.checked_at desc limit 1)
    from routes r
    join route_stops rs on rs.route_id = r.id
    join households h  on h.id = rs.household_id
    join puroks p      on p.id = h.purok_id
   where r.crew_id = v_crew
     and (p_force or extract(isodow from v_date)::int = any(r.collection_days))
   order by r.name, rs.seq;
end $$;

create or replace function get_sync_receipts(p_ids uuid[])
returns table (check_id uuid, is_recheck boolean, oops_id uuid, sms_status sms_status)
language sql stable security definer set search_path = public as $$
  select c.id, c.is_recheck, o.id,
         (select so.status from sms_outbox so
           where so.dedupe_key in ('oops:' || c.id, 'recheck_failed:' || c.id) limit 1)
    from checks c left join oops o on o.check_id = c.id
   where c.id = any(p_ids) and c.crew_id = my_crew_id() $$;

create or replace function get_crew_thanks(p_days int default 7) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from thanks
   where crew_id = my_crew_id() and created_at >= now() - make_interval(days => p_days) $$;

create or replace function set_check_photo(p_check_id uuid, p_path text) returns void
language sql security definer set search_path = public as $$
  update checks set photo_path = p_path
   where id = p_check_id and crew_id = my_crew_id() and photo_path is null
     and p_path = my_crew_id()::text || '/' || p_check_id::text || '.jpg' $$;
```

### 5.7 Outbox worker RPCs (service role only)

```sql
-- Quiet hours (21:00-07:00 Manila): only replies to a text the resident just sent go out.
-- Everything else stays 'queued' and leaves at 07:00.
-- p_ignore_quiet = true only when the secret SMS_QUIET_HOURS is 'off' (late-night demo recording).
create or replace function claim_outbox(p_limit int default 20, p_ignore_quiet boolean default false)
returns setof sms_outbox
language sql security definer set search_path = public as $$
  update sms_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now()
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
```

### 5.8 Views, nudges and scoreboard

Each migration that creates a view also runs `grant select on <view> to authenticated;`, because automatic table grants are off in this project (`0003_table_grants.sql`).

```sql
-- Risk score: first-pass refusals only, overturned tags excluded, last 8 weeks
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
```

`p_today` exists so tests can run fixed past weeks. pg_cron calls `enqueue_scoreboard()` with no argument, and only pg_cron and the service role can call it (no grant). Each rate is rounded once, from the counts, and the delta is this week's whole-number rate minus last week's, so the numbers in two Sunday texts always add up. A household whose phone is its own purok's leader phone gets only the leader text, and no leader text goes to a number whose household replied STOP.

### 5.9 Execute grants

Postgres grants EXECUTE on new functions to PUBLIC, and Supabase also grants it to `anon` and `authenticated`. We turn that off once, at the top of `0002_helpers_rls.sql`, and then every migration grants exactly what it needs at its end.

```sql
-- Top of 0002_helpers_rls.sql (runs once). The PUBLIC default is global, so it is revoked
-- without "in schema"; Supabase's anon/authenticated defaults are per-schema.
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
alter default privileges in schema public grant  execute on functions to service_role;

-- End of 0002_helpers_rls.sql. RLS policies and views call these as the signed-in user:
grant execute on function ping() to anon, authenticated;
grant execute on function my_crew_id(), my_barangay_id(), is_coordinator_of(uuid),
                         crew_can_check(uuid, uuid), manila_today(), day_name(date, lang_code) to authenticated;

-- End of 0004_crew_api.sql:
grant execute on function get_crew_route(date, boolean), get_sync_receipts(uuid[]),
                         get_crew_thanks(int), set_check_photo(uuid, text) to authenticated;

-- End of 0006_loop.sql:
grant execute on function decide_dispute(uuid, dispute_status, text) to authenticated;

-- 0007 to 0010 grant nothing to anon or authenticated: apply_dispute_decision, claim_outbox,
-- requeue_stuck_outbox, handle_inbound, enqueue_*, expire_*, old_photo_paths, render_sms,
-- next_pass_date and call_function are for the service role, triggers and pg_cron only.
```

Check after `supabase db push --remote`: as an authenticated user, `rpc('claim_outbox')` and `rpc('apply_dispute_decision')` must fail with a permission error.

---

## 6. Row-level security (in `0002_helpers_rls.sql`)

```sql
alter table barangays      enable row level security;
alter table settings       enable row level security;
alter table puroks         enable row level security;
alter table households     enable row level security;
alter table crews          enable row level security;
alter table profiles       enable row level security;
alter table routes         enable row level security;
alter table route_stops    enable row level security;
alter table checks         enable row level security;
alter table oops           enable row level security;
alter table disputes       enable row level security;
alter table strikes        enable row level security;
alter table sms_templates  enable row level security;
alter table reason_phrases enable row level security;
alter table sms_outbox     enable row level security;
alter table sms_inbound    enable row level security;
alter table thanks         enable row level security;
alter table app_errors     enable row level security;

create policy own_profile on profiles for select to authenticated using (user_id = auth.uid());
create policy brgy_read   on barangays for select to authenticated using (id = my_barangay_id());

create policy settings_read  on settings for select to authenticated using (barangay_id = my_barangay_id());
create policy settings_write on settings for update to authenticated
  using (is_coordinator_of(barangay_id)) with check (is_coordinator_of(barangay_id));

create policy puroks_coord      on puroks      for all to authenticated using (is_coordinator_of(barangay_id)) with check (is_coordinator_of(barangay_id));
create policy households_coord  on households  for all to authenticated using (is_coordinator_of(barangay_id)) with check (is_coordinator_of(barangay_id));
create policy crews_coord       on crews       for select to authenticated using (is_coordinator_of(barangay_id));
create policy routes_coord      on routes      for select to authenticated using (is_coordinator_of(barangay_id));
create policy stops_coord       on route_stops for select to authenticated
  using (exists (select 1 from routes r where r.id = route_id and is_coordinator_of(r.barangay_id)));

-- Crew: insert own checks for households on their own routes; read own checks
create policy checks_crew_insert on checks for insert to authenticated
  with check (crew_id = my_crew_id() and crew_can_check(route_id, household_id));
create policy checks_crew_read   on checks for select to authenticated using (crew_id = my_crew_id());
create policy checks_coord_read  on checks for select to authenticated using (is_coordinator_of(barangay_id));

create policy oops_coord      on oops      for select to authenticated using (is_coordinator_of(barangay_id));
create policy disputes_coord  on disputes  for select to authenticated using (is_coordinator_of(barangay_id));
create policy strikes_coord   on strikes   for select to authenticated
  using (exists (select 1 from households h where h.id = household_id and is_coordinator_of(h.barangay_id)));
create policy thanks_coord    on thanks    for select to authenticated
  using (exists (select 1 from households h where h.id = household_id and is_coordinator_of(h.barangay_id)));
create policy outbox_coord    on sms_outbox  for select to authenticated using (is_coordinator_of(barangay_id));
create policy inbound_coord   on sms_inbound for select to authenticated using (is_coordinator_of(barangay_id));
create policy templates_read  on sms_templates  for select to authenticated using (true);
create policy phrases_read    on reason_phrases for select to authenticated using (true);
-- app_errors: no policy, so only the service role (dashboard SQL editor) can read it.
```

Notes:
- Crew accounts never read `households`. They get labels and purok names only through `get_crew_route`, which returns no phone numbers.
- Disputes are decided only through `decide_dispute`; there is no update policy on `disputes`, `oops` or `strikes`.

---

## 7. Static data (`0005_sms_content.sql`) and storage (in `0002_helpers_rls.sql`)

`0005_sms_content.sql` inserts every row of PRD §7.3 (`sms_templates`, 26 rows) and PRD §7.2 (`reason_phrases`, 10 rows: `sms_phrase` from the Filipino/English columns, `crew_label` = the Filipino crew label for both languages) **verbatim**, using `insert ... on conflict (kind, language) do update set body = excluded.body` (and the same for phrases) so a later wording fix is a new migration with the same statements.

Storage part of `0002_helpers_rls.sql`:

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('check-photos', 'check-photos', false, 307200, array['image/jpeg'])
on conflict (id) do nothing;

create policy "crew upload own photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'check-photos' and (storage.foldername(name))[1] = my_crew_id()::text);

-- objects.name must be qualified: crews also has a "name" column, and an unqualified
-- name inside the subquery would silently refer to crews.name.
create policy "coordinators read photos" on storage.objects for select to authenticated
  using (bucket_id = 'check-photos'
         and exists (select 1 from crews c
                      where c.id::text = (storage.foldername(objects.name))[1] and is_coordinator_of(c.barangay_id)));
```

Photo path format: `{crew_id}/{check_id}.jpg`. Coordinators view photos through signed URLs valid for 60 seconds.

---

## 8. Crew app (offline-first)

### 8.1 Dexie schema (`src/crew/db.ts`)

```ts
import Dexie, { type Table } from "dexie";

export interface RouteStop {            // cached copy of get_crew_route()
  householdId: string; routeId: string; seq: number; label: string; addressHint: string | null;
  purokName: string; isRecheck: boolean; recheckReason: ReasonCode | null;
  localResult: "collected" | "refused" | null;   // what this phone recorded today
}
export interface OutboxCheck {
  id: string;                            // crypto.randomUUID()
  householdId: string; routeId: string; crewId: string;
  checkedAt: string;                     // ISO string
  result: "collected" | "refused"; reason: ReasonCode | null;
  hasPhoto: boolean; photoPath: string | null;
  status: "pending" | "synced" | "error";
  attempts: number; lastError: string | null; createdAt: number;
}
export interface PhotoBlob { checkId: string; blob: Blob; }
export interface SyncLogEntry {
  logId?: number; at: number;
  type: "queued" | "synced" | "photo" | "error" | "receipt";
  checkId?: string; message: string;
}
export interface Meta { key: string; value: unknown; }   // routeDate, crewId, crewCode, deviceId, settings

export class CrewDB extends Dexie {
  route!: Table<RouteStop, string>;
  outbox!: Table<OutboxCheck, string>;
  photos!: Table<PhotoBlob, string>;
  syncLog!: Table<SyncLogEntry, number>;
  meta!: Table<Meta, string>;
  constructor() {
    super("crewdb");
    this.version(1).stores({
      route: "householdId, seq",
      outbox: "id, status, createdAt",
      photos: "checkId",
      syncLog: "++logId, at, type",
      meta: "key",
    });
  }
}
export const db = new CrewDB();
```

### 8.2 Logging a check

1. Crew swipes right (collected) or taps **Nakolekta**: write `OutboxCheck { result: "collected", reason: null, status: "pending" }` and set `localResult` on the stop. Target: under 3 seconds.
2. Crew swipes left or taps **Hindi**: open `ReasonSheet` with the enabled reasons (from cached `settings.enabled_reasons`). One tap picks a reason. Optional **Kunan ng litrato** takes a photo, compressed to about 100 KB (`maxSizeMB: 0.1`, `maxWidthOrHeight: 1024`, JPEG), stored in `photos`. Save writes the outbox row. Target: under 6 seconds.
3. Each write adds a `syncLog` entry of type `queued` and triggers `sync()` if online.
4. A stop already recorded today shows its result and an **Undo** button for 10 seconds; Undo deletes the outbox row only while it is still `pending` (never after sync).

### 8.3 Sync engine (`src/crew/sync.ts`)

Runs on: app start, `online` event, every 30 seconds while online, and the **I-sync ngayon** button. Only one run at a time (in-memory lock).

```
sync():
  if !navigator.onLine → return
  session = supabase.auth.getSession(); if none → log error "Mag-login ulit" → return
  pending = outbox where status in ('pending','error') order by createdAt limit 50
  for each item with hasPhoto && photoPath == null:
      upload photos[item.id] to check-photos/{crewId}/{item.id}.jpg (upsert: false)
      on success or "already exists" → item.photoPath = path; log 'photo'
      on failure → keep going without the photo (photo retried next run)
  upsert checks (id, household_id, crew_id, route_id, checked_at, result, reason, photo_path, device_id)
      with { onConflict: "id", ignoreDuplicates: true }      // INSERT ... ON CONFLICT DO NOTHING
  on network error → attempts += 1, status = 'error', backoff (5s, 10s, 20s, max 60s) → return
  on success → status = 'synced'; log 'synced'
  for items whose photo uploaded after the row was already synced → rpc set_check_photo
  receipts = rpc get_sync_receipts(ids) → log 'receipt' per check:
      "Naka-sync • HALO • SMS naka-queue (isang beses lang)"   // shown in Sync log screen
  delete photo blobs whose checks are synced and whose photoPath is set
  refresh route cache if routeDate != manilaToday()
```

### 8.4 Route cache

- On login and on each app start while online: `rpc('get_crew_route', { p_date: manilaToday(), p_force: forceRoute })`, replace the `route` table, store `meta.routeDate`.
- `forceRoute` is a hidden toggle (long-press the date) for demos on non-collection days.
- Offline with `routeDate == today`: use the cache. Offline with a stale cache: show "I-download muna ang ruta habang may signal" and disable logging.

### 8.5 Crew screens

| Route | Screen | Contents |
| --- | --- | --- |
| `/crew/login` | Login | Crew code (e.g. `TRUCK1`) + 6-digit PIN on a numeric keypad. Email used for Supabase Auth: `${code.toLowerCase()}@crew.example.com`. |
| `/crew` | Today | Header: date, bag rule banner ("Basa: itim · Tuyo: puti" from settings), `SyncBadge` ("3 naghihintay ipadala"), thanks banner ("2 salamat ngayong linggo"). Body: next unrecorded stop first, then the list; re-check stops show a **RE-CHECK** badge and the earlier reason. |
| `/crew/sync` | Sync log | Newest first: queued, synced, receipts, errors; button **I-sync ngayon**. |

UI rules: tap targets at least 56 px, body text at least 18 px, dark text on white, every reason shown as icon + color + word, works one-handed with gloves.

---

## 9. Edge Functions

All three are deployed with JWT verification off (`"verify_jwt": false` in `supabase/config.jsonc`) and protect themselves.

### 9.1 `send-sms`

- Auth: header `x-cron-secret` must equal secret `CRON_SECRET`, else 403.
- Steps: `rpc requeue_stuck_outbox` → `rpc claim_outbox({ p_limit: 20, p_ignore_quiet: Deno.env.get("SMS_QUIET_HOURS") === "off" })` (quiet hours are applied inside it) → for each row:
  - If `SMS_LIVE_MODE !== "true"` and `to_phone` is not in `SMS_ALLOWLIST` (comma-separated E.164) → set `status = 'blocked_allowlist'`, continue.
  - `POST ${SMSGATE_BASE_URL}/messages` with HTTP Basic auth (`SMSGATE_USERNAME:SMSGATE_PASSWORD`) and body `{ "id": row.id, "textMessage": { "text": row.body }, "phoneNumbers": [row.to_phone] }`. The gateway accepts an optional caller-chosen message `id`; sending our outbox id means every later webhook (`sms:sent`, `sms:delivered`, `sms:failed`) carries a `messageId` we can match directly. Retries reuse the same `id`, so the gateway can recognise a repeat; if it answers a retry with an error saying the id already exists, mark the row `sent_to_gateway` instead of counting a failure.
  - 2xx → `status = 'sent_to_gateway'`, `gateway_message_id = response.id ?? row.id`, `sent_at = now()`.
  - Non-2xx or network error → `last_error = "<status> <first 200 chars of body>"`; `status = attempts >= 5 ? 'failed' : 'queued'`.
  - Timeout for the gateway call: 15 seconds (`AbortSignal.timeout(15000)`).
  - Wait 1.5 seconds between messages to pace the phone.
- Response: `{ processed, sent, failed, blocked }`.

### 9.2 `sms-webhook`

- Read the raw body as text first.
- Verify `X-Signature` = hex HMAC-SHA256 of `rawBody + X-Timestamp` with `SMSGATE_WEBHOOK_SIGNING_KEY`, compared in constant time. On mismatch return 401. If `X-Timestamp` parses as Unix seconds and is more than 300 seconds old, return 401. (Confirm the encoding against the gateway's webhook docs the first time you test; if real requests fail verification, log the received header and compare.)
- Parse `{ event, payload }`:
  - `sms:received` → `normalizePhone(payload.sender)`; insert into `sms_inbound (gateway_message_id = payload.messageId, from_phone, body = payload.message, received_at = payload.receivedAt ?? now())` with `on conflict (gateway_message_id) do nothing`; then select its id and call `rpc handle_inbound(id)` (safe to repeat). A sender that isn't a PH mobile number is stored as sent (trimmed) and marked `unknown_sender`.
  - `sms:sent` → `update sms_outbox set status = 'sent' where gateway_message_id = payload.messageId and status in ('sending', 'sent_to_gateway')`.
  - `sms:delivered` → `update ... set status = 'delivered', delivered_at = now() where gateway_message_id = payload.messageId and status <> 'failed'`.
  - `sms:failed` → `update ... set status = 'failed', last_error = payload.reason where gateway_message_id = payload.messageId`.
  - Webhooks can arrive out of order; the `where` clauses above make sure a late `sms:sent` never downgrades a `delivered` row.
  - Anything else → ignore.
- Always return 200 after storing, within 30 seconds, so the gateway stops retrying.

### 9.3 `cleanup-photos`

- Auth: `x-cron-secret`.
- `rpc old_photo_paths(30)` → `storage.from('check-photos').remove(paths)` in batches of 100 → `update checks set photo_path = null where photo_path = any(paths)`.

### 9.4 Shared helpers

`_shared/hmac.ts`:

```ts
export async function verifySignature(raw: string, ts: string, sig: string, key: string): Promise<boolean> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(raw + ts)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(hex, sig.trim().toLowerCase());
}
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
```

`normalizePhone` (shared logic in `src/lib/phone.ts` and copied into `_shared/`): strip spaces and dashes; `09XXXXXXXXX` → `+639XXXXXXXXX`; `639XXXXXXXXX` → `+639XXXXXXXXX`; `+639XXXXXXXXX` unchanged; anything else returns `null`.

---

## 10. Admin dashboard

All admin routes are lazy-loaded (`React.lazy`) and require a profile with role `coordinator` or `admin`.

| Route | Screen | Data | Actions |
| --- | --- | --- | --- |
| `/admin/login` | Login | Supabase email + password | — |
| `/admin` | Overview | KPI cards: resolution rate (last 4 weeks, `resolution_weekly`), first-pass refusal rate this week vs last (`purok_weekly`), open disputes with overdue count, SMS sent and delivered this week, households that cannot get SMS, refusals by reason this week. Charts: refusal rate by purok per week (line), resolution rate per week (bar). Label on every chart: "Live data · demo barangay (fictional)". | — |
| `/admin/disputes` | Disputes | Pending first, sorted by `due_at`; household label, purok, reason, crew, refused date, reply time, due countdown (red when overdue), photo via signed URL | **Uphold** / **Overturn** with optional note → `rpc decide_dispute` |
| `/admin/households` | Households | Search by label; purok; phone masked `+63 9** *** 1234`; consent; opt-out; scoreboard opt-in; strike points this month; risk score with one-line explanation ("3 refusals in 8 weeks · last 4 days ago · same mistake twice · usually HALO") | Add and edit household (label, purok, address hint, phone, language, consent checkbox + source) |
| `/admin/sms` | SMS log | `sms_outbox` newest first: time, kind, masked number, status, dedupe key; and `sms_inbound`: time, masked sender, keyword, result | — |
| `/admin/settings` | Settings | All `settings` columns | Save (zod-validated) |
| `/admin/simulation` | Simulation | §10.1 | Sliders |
| `/admin/print` | Weekly summary | Overview numbers + purok table, print CSS | Browser print |

### 10.1 Simulation mode (`src/admin/simulation/simulate.ts`)

Pure function, no database, seeded so the same inputs always give the same charts. Every chart on the page carries the label **SIMULATED — assumptions shown at left**.

Inputs and defaults: households 1,200; puroks 6 (Puroks 1–3 receive SMS from week 1; Puroks 4–6 are log-only until week 5, then receive SMS); weeks 8; collection days per week 2; baseline first-pass refusal rate 15%; reply rate 50%; share of replies that are AYOS 85%; re-check pass rate 80%; reduction in refusals for puroks receiving SMS 20% (slider 0–40%), reached linearly by their 4th week of SMS; seed 42.

Model:
- PRNG: mulberry32(seed).
- Household factor: 20% of households ×2.5, the rest ×0.625 (mean 1.0).
- Per visit: `p = baseline × factor × (1 − effect(week))`; refused if `rand < p`.
- Refused in an SMS purok: reply with probability 0.5; AYOS with 0.85 of replies; AYOS households pass the re-check with probability 0.8. Everyone else counts as resolved if their next visit is collected.
- Refused in a log-only purok: resolved if the next visit is collected.
- Outputs per week and group (SMS vs log-only): first-pass refusal rate, resolution rate, SMS count, SMS cost at ₱0.56 each (reference price).

---

## 11. Configuration

### 11.1 `src/config.ts`

```ts
// "?." because vite.config.ts also imports this file, and import.meta.env is undefined there
export const APP_NAME = import.meta.env?.VITE_APP_NAME ?? "SegreGo";
export const TIMEZONE = "Asia/Manila";
export const CREW_EMAIL_DOMAIN = "crew.example.com";
export const SYNC_INTERVAL_MS = 30_000;
export const SYNC_BATCH_SIZE = 50;
export const PHOTO_MAX_MB = 0.1;
export const PHOTO_MAX_DIMENSION = 1024;
export const UNDO_WINDOW_MS = 10_000;
export const SMS_REFERENCE_PRICE_PHP = 0.56;
```

### 11.2 Environment variables

| Variable | Where it is set | Used by | Example |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | `.env.local`, Vercel | Frontend | `https://<ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | `.env.local`, Vercel | Frontend | publishable/anon key |
| `VITE_USE_MOCKS` | `.env.local` only | Frontend | `true` while building screens before the backend is ready (§11.3); unset or `false` everywhere else. Never set on Vercel. |
| `SUPABASE_URL` | `.env.local` | Scripts | same as above |
| `SUPABASE_SERVICE_ROLE_KEY` | `.env.local` only | Scripts | secret key, never in frontend |
| `DEMO_COORDINATOR_EMAIL`, `DEMO_COORDINATOR_PASSWORD` | `.env.local` | `seed.ts` | team-chosen |
| `DEMO_CREW_PIN_TRUCK1`, `DEMO_CREW_PIN_TRUCK2` | `.env.local` | `seed.ts` | 6 digits |
| `DEMO_RESIDENT_PHONES` | `.env.local` | `seed.ts` | `+639xxxxxxxxx,+639xxxxxxxxx` (team phones only) |
| `DEMO_LEADER_PHONE` | `.env.local` | `seed.ts` | optional, a team phone |
| `SMSGATE_BASE_URL` | Supabase secrets, `.env.local` | `send-sms`, `register-webhooks.ts` | `https://api.sms-gate.app/3rdparty/v1` |
| `SMSGATE_USERNAME`, `SMSGATE_PASSWORD` | Supabase secrets, `.env.local` | same | from the app's Home tab |
| `SMSGATE_WEBHOOK_SIGNING_KEY` | Supabase secrets | `sms-webhook` | from the app's Settings → Webhooks |
| `SMS_LIVE_MODE` | Supabase secrets | `send-sms` | `false` for the whole hackathon |
| `SMS_ALLOWLIST` | Supabase secrets | `send-sms` | the team's phone numbers |
| `SMS_QUIET_HOURS` | Supabase secrets | `send-sms` | `on` (default); set `off` only while recording the demo at night, then back to `on` |
| `CRON_SECRET` | Supabase secrets + Vault `cron_secret` | all functions | long random string |
| Vault `project_url` | Vault | `kick_send_sms`, cron | `https://<ref>.supabase.co` |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are available to Edge Functions automatically.

### 11.3 Mock mode (so nobody waits for anyone)

All UI code reaches the backend only through `src/lib/api/`. Each area has an interface with two implementations: the real one (thin supabase-js calls matching §5.6, §5.5 and §5.8 exactly) and an in-memory mock. `src/lib/api/index.ts` exports `crewApi` and `adminApi`, picking the mock when `import.meta.env.VITE_USE_MOCKS === "true"`.

```ts
// src/lib/api/crew.ts
export interface CrewApi {
  signIn(code: string, pin: string): Promise<{ crewId: string; crewCode: string }>;
  signOut(): Promise<void>;
  getSettings(): Promise<BarangaySettings>;                       // settings row of my barangay
  getCrewRoute(date: string, force?: boolean): Promise<RouteStopRow[]>;   // rpc get_crew_route
  pushChecks(rows: CheckInsert[]): Promise<void>;                 // upsert, onConflict id, ignoreDuplicates
  getSyncReceipts(ids: string[]): Promise<SyncReceipt[]>;         // rpc get_sync_receipts
  getCrewThanks(days?: number): Promise<number>;                  // rpc get_crew_thanks
  uploadPhoto(path: string, blob: Blob): Promise<void>;           // storage check-photos, upsert false
  setCheckPhoto(checkId: string, path: string): Promise<void>;    // rpc set_check_photo
}

// src/lib/api/admin.ts
export interface AdminApi {
  signIn(email: string, password: string): Promise<{ role: "coordinator" | "admin" }>;
  signOut(): Promise<void>;
  getMyRole(): Promise<"coordinator" | "admin" | null>; // who is signed in after a reload
  listPuroks(): Promise<{ id: string; name: string }[]>; // purok picker for the household form
  getPurokWeekly(weeks: number): Promise<PurokWeeklyRow[]>;       // view purok_weekly
  getResolutionWeekly(weeks: number): Promise<ResolutionWeeklyRow[]>; // view resolution_weekly
  getRefusalsByReason(fromDate: string): Promise<{ reason: ReasonCode; count: number }[]>;
  getKpis(): Promise<OverviewKpis>;                               // counts from oops, disputes, sms_outbox, households
  listDisputes(status: "pending" | "decided"): Promise<DisputeRow[]>;
  decideDispute(id: string, decision: "upheld" | "overturned", note?: string): Promise<void>; // rpc decide_dispute
  getPhotoUrl(path: string): Promise<string>;                     // signed URL, 60 s
  listHouseholds(query: string, page: number): Promise<HouseholdRow[]>;  // joined with risk_scores
  saveHousehold(h: HouseholdInput): Promise<void>;
  listSms(direction: "out" | "in", page: number): Promise<SmsLogRow[]>;
  getSettings(): Promise<BarangaySettings>;
  saveSettings(s: BarangaySettings): Promise<void>;
}
```

Where the types live: table, enum, RPC-result and view types (`BarangaySettings`, `RouteStopRow`, `CheckInsert`, `SyncReceipt`, `PurokWeeklyRow`, `ResolutionWeeklyRow`, `ReasonCode`) are in `src/lib/types.ts` (Eiko, E1). Dashboard-only shapes (`OverviewKpis`, `DisputeRow`, `HouseholdRow`, `HouseholdInput`, `SmsLogRow`) are defined next to the interface in `admin.ts` (Fiona, F4).

Rules for the mocks:

- `mockData.ts` builds the same fictional barangay as `scripts/seed.ts` (§13): 6 puroks, 1,200 households labeled `P1-001` … `P6-200`, TRUCK1 (Mon/Thu, Puroks 1–3) and TRUCK2 (Tue/Fri, Puroks 4–6), a fixed random seed so every run looks the same. Phone numbers in mock data are already masked (`+63 9** *** 0001`); no real numbers anywhere.
- Mock sign-in accepts `TRUCK1` / `TRUCK2` with PIN `000000`, and `coordinator@example.com` with password `mock`.
- `crewMock` keeps pushed checks in memory, returns receipts with `sms_status = 'queued'` for refusals, and can be told to fail the next N calls (`failNext(n)`) so sync retries can be tested.
- `adminMock` returns 4 weeks of generated weekly rows, about 10 disputes (some overdue), and SMS log rows; `decideDispute` updates the in-memory dispute.
- When mocks are on, every screen shows a fixed red banner **MOCK DATA**. Mock screens must never appear in the video, screenshots or the write-up.
- Mock and real implementations must return the same shapes. When a real call is written, run the same screen in both modes and compare.

---

## 12. Scheduled jobs (each scheduled in the migration that creates its function)

pg_cron runs in UTC. Manila is UTC+8.

| Job name | Cron (UTC) | Manila time | What it runs | Migration |
| --- | --- | --- | --- | --- |
| `expire-disputes` | `5 * * * *` | hourly at :05 | `select expire_disputes()` | `0006_loop.sql` |
| `expire-oops` | `10 16 * * *` | 12:10 AM daily | `select expire_stale_oops()` | `0006_loop.sql` |
| `send-sms-sweep` | `* * * * *` | every minute | HTTP POST to `send-sms` | `0007_outbox.sql` |
| `cleanup-photos` | `0 18 * * *` | 2:00 AM daily | HTTP POST to `cleanup-photos` | `0007_outbox.sql` |
| `nudges` | `0 11 * * *` | 7:00 PM daily | `select enqueue_nudges()` | `0009_risk_nudges.sql` |
| `scoreboard` | `0 10 * * 0` | 6:00 PM Sunday | `select enqueue_scoreboard()` | `0010_scoreboard.sql` |

```sql
-- Run once by a human in the SQL editor (values are secrets, never committed):
-- select vault.create_secret('https://<ref>.supabase.co', 'project_url');
-- select vault.create_secret('<long random string>', 'cron_secret');

create or replace function call_function(p_name text) returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/' || p_name,
    headers := jsonb_build_object('Content-Type', 'application/json',
                 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body    := '{}'::jsonb) $$;

-- 0006_loop.sql
select cron.schedule('expire-disputes', '5 * * * *',   $$ select expire_disputes() $$);
select cron.schedule('expire-oops',     '10 16 * * *', $$ select expire_stale_oops() $$);
-- 0007_outbox.sql (call_function above also lives here)
select cron.schedule('send-sms-sweep',  '* * * * *',   $$ select call_function('send-sms') $$);
select cron.schedule('cleanup-photos',  '0 18 * * *',  $$ select call_function('cleanup-photos') $$);
-- 0009_risk_nudges.sql
select cron.schedule('nudges',          '0 11 * * *',  $$ select enqueue_nudges() $$);
-- 0010_scoreboard.sql
select cron.schedule('scoreboard',      '0 10 * * 0',  $$ select enqueue_scoreboard() $$);
```

`cron.schedule` with an existing job name updates that job, so re-running this migration is safe.

Keep-alive outside Supabase (`.github/workflows/keepalive.yml`), because free projects with low activity over a week are paused:

```yaml
name: keepalive
on:
  schedule:
    - cron: "0 0 */3 * *"
  workflow_dispatch:
jobs:
  ping:
    runs-on: ubuntu-latest
    steps:
      - run: |
          curl -sf -X POST "$SUPABASE_URL/rest/v1/rpc/ping" \
            -H "apikey: $SUPABASE_ANON_KEY" -H "Content-Type: application/json" -d '{}'
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_ANON_KEY: ${{ secrets.SUPABASE_ANON_KEY }}
```

---

## 13. Seed data (`scripts/seed.ts`)

Run from the repo root with `npm --prefix scripts run seed`. `scripts/package.json` defines each script as `tsx --env-file=../.env.local <file>.ts`, so the scripts read the root `.env.local` without extra packages (Node 20.6+). Idempotent: upserts by slug, label and code.

- Barangay: name `Barangay Maliwanag` (fictional), slug `maliwanag`, signature `Brgy Maliwanag`; default `settings` row.
- Puroks: names `1`–`6`, sort order 1–6; Purok 2 leader phone = `DEMO_LEADER_PHONE` if set.
- Households: 200 per purok, labels `P{purok}-{001..200}`, address hints rotating through `Narra St.`, `Molave St.`, `Acacia St.`, `Sampaguita St.`, `Ilang-Ilang St.`, `Kamagong St.` plus a house number. No phone numbers except the demo residents: the numbers in `DEMO_RESIDENT_PHONES` go to `P2-014`, `P5-031` and `P1-007` in that order, with `consent_at = now()` and `consent_source = 'demo team member'`. Every other household has `phone = null`.
- Crews and routes: `TRUCK1` serves Puroks 1–3 on Monday and Thursday (`{1,4}`); `TRUCK2` serves Puroks 4–6 on Tuesday and Friday (`{2,5}`). Stops ordered by purok, then label.
- Users (Supabase Admin API, `email_confirm: true`): `truck1@crew.example.com` and `truck2@crew.example.com` with their PINs as passwords; the coordinator from `DEMO_COORDINATOR_EMAIL`. Matching `profiles` rows.

`npm --prefix scripts run seed -- --reset-activity` deletes all rows from `thanks`, `strikes`, `disputes`, `oops`, `sms_outbox`, `sms_inbound` and `checks` (in that order, because of foreign keys) and empties the `check-photos` bucket. Barangay, settings, puroks, households, crews, routes and users stay.

`scripts/demo-scenario.ts` (`npm --prefix scripts run demo:scenario`) prepares the "next collection day" scene without sending any SMS:

1. Run the same reset as `--reset-activity`. The reset code is copied into the script, because importing `seed.ts` would run the whole seed.
2. Remember `consent_at` of `P5-031` and `P1-007` and print it (so a human can put it back by hand if the run is cut off), then set it to null for both (so `enqueue_sms` queues nothing).
3. `P5-031` (TRUCK2): insert a refused `KULAY` check with `checked_at = now() − 3 days` on the TRUCK2 route; then update its tag to `status = 'recheck_due'`, `ayos_at = now() − 2 days`, `next_pass_date = manila_today()`. Today's TRUCK2 list now shows it as a re-check.
4. `P1-007` (TRUCK1): insert refused `HALO` checks at `now() − 16 days` and `now() − 9 days`, oldest first; then set any of its open tags to `expired` with `resolved_at = now()`. Its risk score is then about 0.61 (0.608), and about 0.57–0.60 by the nudge evening, so it is nudged the evening before the next TRUCK1 day, then every 7 days (the cooldown) while its score stays at or above `nudge_min_score`.
5. Restore both `consent_at` values, even if a step above failed. A household that had no consent stays without it, and step 2 says so. Delete any `sms_outbox` rows for these two households (step 1 emptied the outbox, so there should be none).
6. Print what it did: labels, counts and scores only, never phone numbers. `P2-014` stays clean for the live refusal.

Side effects to plan for:

- `P5-031` is the only TRUCK2 household that can receive SMS, so its single refusal (score about 0.32–0.37 within 7 days of the check) also earns it a nudge the evening before the next TRUCK2 day. Both nudges go to team phones.
- The reset deletes the current week's real checks, so that Sunday's scoreboard and the following nudges are computed from the scenario only (a purok with no first-pass checks that week gets no scoreboard text). Run it when losing the week's data is fine, and never on a Sunday between 6 PM and 9 PM, when those texts may still be waiting in the outbox.
- Running it again is safe: it resets first. Run it on the day of the demo, since every date in it is relative to now.

`scripts/register-webhooks.ts` registers four webhooks (`sms:received`, `sms:sent`, `sms:delivered`, `sms:failed`) by POSTing `{ "url": "<project>/functions/v1/sms-webhook", "event": "<event>" }` to `${SMSGATE_BASE_URL}/webhooks` with Basic auth, after deleting existing webhooks with the same URL (`GET` then `DELETE /webhooks/{id}`).

---

## 14. Deployment

| Piece | How | Who runs it |
| --- | --- | --- |
| Database | `supabase link --project-ref <ref>` then `supabase db push --remote` | Jace (human) |
| Edge Functions | `supabase functions deploy send-sms`, `sms-webhook`, `cleanup-photos` (JWT verification off via `config.jsonc`) | Jace (human) |
| Secrets | `supabase secrets set KEY=value` for every secret in §11.2 | Jace (human) |
| Frontend | Vercel project from the GitHub repo; build `npm run build`; output `dist`; env vars from §11.2 | Fiona (human) |
| Gateway | SMS Gateway for Android on Phone 1, cloud mode; then Jace runs `npm --prefix scripts run register-webhooks` | Fiona, Jace (humans) |

`vercel.json`:

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

`vite.config.ts` PWA block:

```ts
VitePWA({
  registerType: "autoUpdate",
  includeAssets: ["icons/*.png"],
  manifest: {
    name: `${APP_NAME} Crew`, short_name: APP_NAME, start_url: "/crew", display: "standalone",
    background_color: "#ffffff", theme_color: "#0f766e",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  },
  workbox: { navigateFallback: "/index.html", globPatterns: ["**/*.{js,css,html,svg,png,woff2}"] },
})
```

---

## 15. Testing

| Test | Location | What it proves |
| --- | --- | --- |
| Phone normalization | `src/lib/phone.test.ts` | All formats in §9.4, including rejects |
| Outbox and sync | `src/crew/sync.test.ts` with `fake-indexeddb` and a mocked Supabase client | Pending rows sync once; a failed upload retries; duplicates are harmless; photo-later path calls `set_check_photo` |
| Simulation | `src/admin/simulation/simulate.test.ts` | Same seed gives identical output; 0% effect gives equal groups within 2 points; output shape |
| Loop smoke test | `supabase/tests/loop_smoke.sql` | Runs inside `begin; ... rollback;` with `raise exception` on any failed assertion. Part A (J4): refusal → tag + strike + oops SMS; duplicate insert changes nothing; re-check collected → `resolved`; re-check refused → `recheck_failed` + 2 points; overturn → strikes removed + apology; upheld → earlier state; no consent → no SMS; every template renders at most 160 GSM-7 characters with the longest values (signature 14, reason 27/28, day `Miyerkules`/`Wednesday`, hours `168`, purok and top 12 characters, rate `100`, delta `+100`). Part B (J6): every keyword case in BUILD_PLAN J6. Part C (J7): risk score value and nudge dedupe. Part D (J8): scoreboard recipients and dedupe |
| End-to-end | BUILD_PLAN task A2 | The full loop on three real phones |

Scripts in `package.json`: `dev`, `build`, `preview`, `typecheck` (`tsc --noEmit`), `lint` (`eslint .`), `test` (`vitest run`). Backend scripts live in `scripts/package.json`: `seed`, `demo:scenario`, `register-webhooks`, each run as `npm --prefix scripts run <name>`.
