# SegreGo

When the garbage crew leaves a bag behind, SegreGo texts the household the exact reason and gives them one second chance, so the next bag is sorted right.

Our entry for ArbiterHacks v1, Track 2: Rethinking Waste.

- **Live app:** TODO(Fiona): Vercel URL (crew app at `/crew`, barangay dashboard at `/admin`)
- **Demo video:** TODO(Fiona): video link

> Everything in the demo is fictional. Barangay Maliwanag doesn't exist, and the only phone numbers in the system belong to our team.

## The problem

In a Philippine barangay, a collection crew that refuses an unsorted bag usually just leaves it. The household never learns which rule it broke: wet and dry waste mixed, the wrong bag color, sellable bottles thrown in, hazardous items, or unwrapped broken glass. So the same mistake comes back on the next collection day, the bag sits on the street, and the barangay has no record of which puroks keep failing or why.

Three things are missing:

1. **A specific reason, delivered to the household.** A sticker or a shout from the truck is easy to miss and doesn't say what to fix.
2. **A fair way back.** Households can't say "fixed it, please come back" or "that was a mistake".
3. **A record the barangay can act on.** Nobody counts refusals by reason and purok, so education campaigns are guesses.

TODO(Fiona): add the F1 survey summary here, labeled "informal survey (n = …)", with no names or numbers of respondents.

## How it works

```
Crew swipes "Hindi" (refused) + reason ──▶ phone stores it (offline OK) ──▶ syncs when signal returns
                                                                               │
              ┌────────────────────────── server opens an "oops tag" ◀────────┘
              │                            and queues ONE SMS with the reason
              ▼
Resident gets SMS: reason + next collection day + "Reply AYOS / MALI"
              │
   ┌──────────┼──────────────────────────────┬──────────────────────────────┐
   ▼          ▼                              ▼                              ▼
 AYOS      MALI                          no reply                     (any time)
   │         │                              │                         SALAMAT → thanks
   │         ▼                              ▼                         to the crew
   │   coordinator decides             next pass is a
   │   within 48 h (or auto)           normal pass
   ▼
second chance used? ── yes ──▶ "already used this month" SMS, next pass is a normal pass
   │ no
   ▼
next pass is a RE-CHECK (badge on the crew's list)
   ├── collected ──▶ tag RESOLVED
   └── refused   ──▶ RECHECK FAILED (+2 strike points) + SMS
```

- **Crew app (Filipino):** an installable web app for the truck helper. One swipe marks a stop collected; swiping the other way opens one-tap reasons, each with an icon, a color and a word. It works with no signal and syncs when the phone is back online.
- **Resident SMS (Filipino or English):** works on any phone, keypad phones included. Residents reply with one word: `AYOS` (fixed it, please re-check), `MALI` (that's wrong), `SALAMAT` (thank the crew), `SCORE` (weekly purok score), `STOP` / `START`.
- **Barangay dashboard (English):** refusal rate by purok and reason, resolution rate, the SMS log with masked numbers, a dispute queue with Uphold / Overturn, households and consent, settings, and a printable summary.
- **Nudges and scoreboard:** the evening before collection, the households most likely to be refused get a reminder naming their usual mistake. Opted-in households and purok leaders get a weekly purok score every Sunday at 6:00 PM.

Built-in rules for fairness and privacy:

- Strike points are information for the barangay. The app never fines anyone.
- No SMS without consent; `STOP` opts out at any time; no non-reply texts between 9:00 PM and 7:00 AM.
- Phone numbers are masked everywhere in the dashboard, and crew accounts can never read them.
- Crew photos are of garbage bags only and are deleted after 30 days.
- The bag-color rule (which color is wet, which is dry) is a **setting**, not a fixed rule. A real pilot must confirm it with the city's environment office (CENRO) first.

## Screenshots

TODO(Fiona): screenshots from the **live** app, never mock mode. Suggested set:

1. Crew Today list with a RE-CHECK badge
2. Reason sheet (the five reasons)
3. The `oops` SMS on a keypad or Android phone, number cropped out
4. Dashboard Overview
5. Dispute queue
6. Simulation page, with its SIMULATED label visible

## Architecture

```
Crew phone (PWA) ──sync──▶ Supabase (Postgres + Edge Functions + pg_cron + Storage)
Dashboard (same app) ◀───▶        │ send (REST)          ▲ webhooks (signed)
                                  ▼                      │
                     Gateway phone: SMS Gateway for Android (prepaid SIM)
                                  │ SMS                  ▲ replies
                                  ▼                      │
                          Residents' phones (any phone)
```

- **Frontend:** React + TypeScript + Vite in one single-page app. The crew app and the dashboard share the build, and dashboard code is lazy-loaded so the crew bundle stays small. The crew app keeps its outbox in IndexedDB (Dexie) and syncs in batches, retrying when it fails.
- **Rules live in the database.** Postgres triggers and functions decide what a check means: re-check or not, open a tag, add strike points, queue an SMS. The phone only records what the crew saw.
- **Every SMS is sent exactly once.** Each outgoing text is a row in `sms_outbox` with a unique dedupe key, and nothing else sends SMS. Re-syncs and webhook retries can't send a second copy.
- **SMS gateway:** [SMS Gateway for Android](https://sms-gate.app) in cloud mode, on a spare Android phone with a prepaid SIM. Delivery reports and replies come back as signed webhooks.
- **Scheduled jobs (pg_cron):** the outbox sweep, dispute and tag expiry, nightly nudges, the Sunday scoreboard and photo cleanup.

The full design is in [`ARCHITECTURE.md`](ARCHITECTURE.md), the product spec in [`PRD.md`](PRD.md), and the task plan in [`BUILD_PLAN.md`](BUILD_PLAN.md).

## What's real and what's simulated

| Part | Status |
| --- | --- |
| Crew app, offline sync, SMS out and replies in, re-checks, disputes, nudges, scoreboard | **Real.** Runs end to end on our own phones. |
| Barangay, puroks and 1,200 households | **Fictional** demo data (Barangay Maliwanag). |
| Phone numbers | Only our team's three phones. The server refuses to text any other number. |
| Dashboard activity in the demo | Real test runs plus our demo scenario script, which back-dates a few refusals so the "next collection day" scenes can be filmed. No made-up history. |
| Simulation page (8 weeks, whole barangay) | **SIMULATED.** A seeded model with its assumptions on screen. It never mixes into live numbers. |
| SMS cost | Uses ₱0.56 per SMS as a reference price. |
| Crew speed (collected under 3 s, refused under 6 s) | **Targets**, not measured. We didn't run the stopwatch field test. |

## Run it locally

You need Node 20 or newer.

### Mock mode: no backend, about 2 minutes

```bash
npm install
cp .env.example .env.local   # VITE_USE_MOCKS=true is already set
npm run dev
```

- Crew app: <http://localhost:5173/crew>. Log in as `TRUCK1` or `TRUCK2` with PIN `000000`.
- Dashboard: <http://localhost:5173/admin>. Log in as `coordinator@example.com` with password `mock`.

Every page shows a red **MOCK DATA** banner in this mode.

### With your own Supabase project

1. Create a Supabase project and enable the `pg_cron` and `pg_net` extensions.
2. Fill in `.env.local` from `.env.example` and set `VITE_USE_MOCKS=false`. [`ARCHITECTURE.md` §11.2](ARCHITECTURE.md) explains every variable.
3. Create the Vault secrets `project_url` and `cron_secret` ([`ARCHITECTURE.md` §12](ARCHITECTURE.md)).
4. Apply the migrations and load the fictional barangay:
   ```bash
   supabase link --project-ref <your-ref>
   supabase db push --remote
   npm --prefix scripts install
   npm --prefix scripts run seed
   ```
5. For real SMS: set up SMS Gateway for Android in cloud mode, set the Supabase secrets ([`ARCHITECTURE.md` §11.2](ARCHITECTURE.md)), deploy the functions with `supabase functions deploy send-sms`, `sms-webhook` and `cleanup-photos`, then run `npm --prefix scripts run register-webhooks`. Keep `SMS_LIVE_MODE=false` and list only your own numbers in `SMS_ALLOWLIST`.

### Checks

```bash
npm run typecheck
npm run lint
npm test
```

The database rules have a smoke test in `supabase/tests/loop_smoke.sql`. Paste it into the SQL editor; it rolls everything back and sends no SMS.

## Working on this repo (team)

Run this once after cloning (Claude Code won't run anything until you do):

    git config core.hooksPath .githooks

Then follow `BUILD_PLAN.md` §3 and §4. `RULES.md` holds the rules for Claude Code in this repo.

## Team

- **Jace**: backend (database, rules, SMS)
- **Eiko**: crew app, app shell, SMS wording
- **Fiona**: gateway phone, dashboard, story

## Credits

- [Supabase](https://supabase.com): Postgres, Auth, Storage, Edge Functions, pg_cron, pg_net, Vault
- [SMS Gateway for Android](https://sms-gate.app): turns an Android phone into the SMS gateway
- [Vercel](https://vercel.com): hosting
- App libraries: [React](https://www.npmjs.com/package/react), [React Router](https://www.npmjs.com/package/react-router-dom), [Vite](https://www.npmjs.com/package/vite), [vite-plugin-pwa](https://www.npmjs.com/package/vite-plugin-pwa), [Tailwind CSS](https://www.npmjs.com/package/tailwindcss), [Dexie](https://www.npmjs.com/package/dexie) + [dexie-react-hooks](https://www.npmjs.com/package/dexie-react-hooks), [supabase-js](https://www.npmjs.com/package/@supabase/supabase-js), [Recharts](https://www.npmjs.com/package/recharts), [Lucide](https://www.npmjs.com/package/lucide-react) icons, [Zod](https://www.npmjs.com/package/zod), [react-swipeable](https://www.npmjs.com/package/react-swipeable), [browser-image-compression](https://www.npmjs.com/package/browser-image-compression)
- Tooling: [TypeScript](https://www.npmjs.com/package/typescript), [ESLint](https://www.npmjs.com/package/eslint) with [typescript-eslint](https://www.npmjs.com/package/typescript-eslint), [Vitest](https://www.npmjs.com/package/vitest), [Testing Library](https://www.npmjs.com/package/@testing-library/react), [jsdom](https://www.npmjs.com/package/jsdom), [fake-indexeddb](https://www.npmjs.com/package/fake-indexeddb), [tsx](https://www.npmjs.com/package/tsx)

App icons are our own placeholders.
