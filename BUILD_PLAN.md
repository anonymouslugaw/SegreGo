# BUILD_PLAN.md — SegreGo

> Who builds what, in which order, and how we know it's done.
> Today: **Mon Dec 7**. Feature freeze: **Thu Dec 17**. We submit: **Sun Dec 20**. Hard deadline: **Mon Dec 21, 1:00 PM Manila** (Sun Dec 20, 9:00 PM PST).
> Each of us has 1–2 hours a day. Every task below has an owner, hours, a due date, the files it touches, a checklist for "done", and a starter prompt for Claude Code.
> Specs live in `PRD.md` (what) and `ARCHITECTURE.md` (how). Working rules for Claude Code live in `RULES.md`.

---

## 1. Team and load

| Person | Role | Tasks | Planned hours | Available (Dec 7–20) |
| --- | --- | --- | --- | --- |
| Jace | Backend: database, rules, SMS | J1–J9 + A1, A2 | 20.5 + 4.5 = 25 | 14–28 |
| Eiko | Frontend: crew app, app shell, SMS wording | E1–E10 + A1, A2 | 20 + 4.5 = 24.5 | 14–28 |
| Fiona | All-around: gateway, dashboard, story | F1, F2, F4–F8 + A1, A2 | 22 + 4.5 = 26.5 | 14–28 |

The plan is tight on purpose. If anyone falls behind, use the cut list (§8) before working past 2 hours a day.

Each person's tasks can be finished without waiting for the others' code (§4.2). The only shared moments are the two test calls, where we switch from mock data to the real backend.

## 2. Milestones

| Date | Milestone | Proof |
| --- | --- | --- |
| Tue Dec 8 | Decisions made (A1) and setup done (§3) | Name picked (SegreGo, done); every setting value confirmed; everyone can run the app locally |
| Mon Dec 14 | **M1: loop works end to end** | On team phones: offline refusal → sync → SMS → AYOS reply → ack SMS → re-check → resolved |
| Thu Dec 17 | **M2: feature freeze** | Only bug fixes, demo data and story after this |
| Sat Dec 19 | **M3: video done** | Uploaded, link works in a private window |
| Sun Dec 20 | **M4: submitted** | Devpost shows "Submitted"; every checklist item in §10 ticked |

## 3. Setup (human-only, before any Claude Code session)

Claude Code must not create accounts, set real secrets, or touch git history (`RULES.md`). These steps are done by people.

| # | Step | Owner | Due |
| --- | --- | --- | --- |
| S1 | Create an empty **private** GitHub repo (no README, no .gitignore, no license); add Eiko and Fiona as collaborators. Unzip `segrego-starter.zip`, which already holds the four docs, `CLAUDE.md`, `.claude/settings.json`, `.claude/hooks/block-git-writes.mjs`, the four git guard hooks in `.githooks/`, `.gitignore`, `.env.example` and a short `README.md`. Make the first commit and push it yourself, from Git Bash inside the folder: `git init -b main`, `git config core.hooksPath .githooks`, `git add .`, `git update-index --chmod=+x .githooks/*`, `git commit -m "chore: project docs and Claude Code rules"`, `git remote add origin <repo URL>`, `git push -u origin main`. To require pull requests on `main` in a private repo you need GitHub Pro, which students get free through GitHub Education; without it, agree as a team that everything goes through a pull request. | Jace | Dec 8 |
| S2 | Every teammate, once per clone: `git config core.hooksPath .githooks`. This turns on the git guard (`RULES.md` §3), and Claude Code refuses to run any command in a clone where it's off. If you use the Claude Code extension in VS Code, do your own git commands in a separate Git Bash window (`RULES.md` §3.1). | All | Dec 8 |
| S3 | Create the Supabase project (free plan, region Southeast Asia / Singapore). Save the project ref, URL, anon key, service-role key and database password in a password manager, never in chat or in the repo. In Dashboard → Database → Extensions, enable `pg_cron` and `pg_net`. | Jace | Dec 8 |
| S4 | In the Supabase SQL editor, create the two Vault secrets from `ARCHITECTURE.md` §12 (`project_url`, `cron_secret`). Generate `cron_secret` with `openssl rand -hex 32`. | Jace | Dec 8 |
| S5 | Install the Supabase CLI; in the repo run `supabase init` (if `supabase/` doesn't exist yet) and `supabase link --project-ref <ref>` | Jace | Dec 8 |
| S6 | Each teammate: Node 20+, `npm install` (after E1), copy `.env.example` to `.env.local` and fill in the values Jace shares privately | All | Dec 9 |
| S7 | Create the Vercel project from the GitHub repo (framework Vite, build `npm run build`, output `dist`), add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_NAME=SegreGo` | Fiona | Dec 9 |
| S8 | Each teammate: install Claude Code, open the repo, accept the trust prompt, and run `/permissions` to see the deny rules from `RULES.md` §2.2. Then ask Claude Code to run each of these and check the result: `git status` (works); `git commit -m test`, `git push`, `git pull`, `git merge main`, `bash -c "git push"` (all blocked). Post the result in the GC. If anything goes through, stop and tell the team before using Claude Code. | All | Dec 9 |

## 4. How we use Claude Code on a task

Every task card in §6 is split into **phases**. A phase fits in one sitting (about 30 to 75 minutes) and ends with a **save point**: you check it, commit it and push it. So every work session ends with your progress on GitHub, even if your laptop dies the next day.

1. **You** start the task: create its branch (commands in §4.1).
2. Start Claude Code in the repo folder. `CLAUDE.md` loads `RULES.md` automatically.
3. Paste the task's starter prompt from §6. Claude Code reads the sections it names, plans all the phases, then does **only phase 1** and stops with a handover (`RULES.md` §11, §13).
4. **You** run the phase's check (written on the card), look at `git diff`, and save: commit with the message on the card, then push (§4.1).
5. Type **"next phase"**. Claude Code does phase 2 and stops again. Repeat until the last phase. Same session is fine; if a session gets long or confused, `/clear` and paste the starter prompt again with "continue from phase N".
6. After the last phase, tick the card's "Done when" list and open a pull request (§4.1). A teammate reviews and merges.
7. Deploy commands (`supabase db push --remote`, `supabase functions deploy`, `supabase secrets set`) need your approval each time Claude Code proposes one (`RULES.md` §2.2 "ask" list). Prefer running them yourself.

Claude Code never commits or pushes; that's always you. If Claude Code asks a question the specs answer, point it to the section instead of answering from memory.

### 4.1 Saving and pushing (Git Bash commands)

**Starting a task** (once per task):

```
git switch main
git pull
git switch -c eiko/e2-login
```

Branch names: `<name>/<task-id>-<short-slug>`, all lowercase, for example `jace/j1-schema`, `fiona/f4-dashboard`.

**At every save point** (end of each phase):

```
git status
git add .
git commit -m "feat(e2): p1 local db and strings"
git push -u origin eiko/e2-login
```

Use `git push -u origin <branch>` the first time on a branch; after that just `git push`. Copy the commit message from the phase on the card. Prefixes: `feat` new code, `fix` bug fix, `test` tests only, `docs` docs only, `chore` setup.

**Stopping in the middle of a phase?** Save anyway, so nothing is lost: `git commit -m "wip(e2): p2 login keypad half done"` and push. Finish the phase next session.

**After the last phase:**

1. On GitHub, open a pull request from your branch into `main`. Title: `E2 · Crew PIN login and route download`. In the description, list the phases and paste the "Done when" list with the boxes you ticked.
2. Reviewer: Eiko reviews Jace's pull requests, Fiona reviews Eiko's, Jace reviews Fiona's. Review within 12 hours; the reviewer clicks **Merge**.
3. Everyone pulls `main` before starting their next task (first block above).

**A few cards open the pull request before their last phase** (E1, E5, F4) so teammates can use the work sooner. Later phases just push to the same branch; if the pull request was already merged, put the fix on a new branch such as `eiko/e5-fix` and open a new one.

**If your next task needs your own task that isn't merged yet**, start the new branch from your current branch instead of `main` (skip `git switch main` and `git pull`), and say so in the new pull request.

**Never** push straight to `main`, and never commit `.env.local` (the `.gitignore` already blocks it). Before every commit, check `git status` for files you didn't mean to add.

**Database phases: dry run before `supabase db push --remote`.** Once a migration is pushed to Supabase it can't be edited (`RULES.md` §6), so test it first. Ask Claude Code for a dry-run script that runs the new migration files and the smoke test inside one transaction ending in `ROLLBACK`, paste it into the Supabase SQL editor, and only run `supabase db push --remote` when it finishes with no errors. With Supabase CLI 3.x, always pass `--remote`: without it the CLI targets a local Docker database and fails with "connection refused".

### 4.2 Working in parallel without waiting

Three lanes run side by side. Nobody's task needs another person's code to be finished first.

- **The contract is already written.** ARCHITECTURE.md lists every RPC, column, view and setting, so each of us knows exactly what the other side will return before it exists.
- **The frontend builds against mocks.** With `VITE_USE_MOCKS=true` in your `.env.local`, the app uses in-memory fake data instead of Supabase (ARCHITECTURE.md §11.3). Eiko writes the crew API and its mock in E1; Fiona writes the dashboard API and its mock in F4. Both switch to the real backend at the test calls.
- **The backend checks itself.** Jace proves each task with the SQL smoke test and with `curl` using sample webhook payloads. No screens needed.
- **The gateway works from anywhere.** In cloud mode, Fiona's gateway phone can stay at her home while Jace sends through the cloud API. If F2 runs late, Jace installs the gateway app on his own spare phone for development and switches later.
- **SMS wording never blocks.** Eiko reviews it first (E10, Dec 8); Jace loads whatever PRD §7 says when he starts J4, and any later change goes in a new migration.
- **One owner per area**, so we don't edit the same files:

| Files | Owner | Everyone else |
| --- | --- | --- |
| `supabase/**`, `scripts/**`, `.github/**` | Jace | read only |
| App setup (`package.json`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `index.html`, `vercel.json`, `public/**`), `src/main.tsx`, `src/App.tsx`, `src/config.ts`, `src/shared/**`, `src/lib/*.ts`, `src/lib/api/index.ts`, `src/lib/api/crew*.ts`, `src/lib/api/mockData.ts`, `src/crew/**` | Eiko | ask in the GC first; small additions by pull request |
| `src/admin/**`, `src/lib/api/admin*.ts` | Fiona | read only |
| The four docs, `CLAUDE.md`, `.claude/**`, `.githooks/**` | whole team | change only after agreeing in the GC |
| `.env.example` | whole team | add variable names only (never values) |

**The only real dependencies left:**

1. Fiona's dashboard code (F4) starts after Eiko's app shell (E1) is merged on Dec 9. Fiona's first frontend work is on Dec 11, so nobody waits.
2. **Swap 1, test call 1 (Sun Dec 13):** the crew app runs against the real backend for login and route download.
3. **Swap 2, test call 2 (Wed Dec 16):** everything runs against the real backend; mocks are only for unit tests after this.
4. The video (F7) needs the feature freeze.

### 4.3 Session starter prompts

Paste your own prompt at the start of **every** Claude Code session. It works out from git where you left off, tells you what's next, and waits for your "go". The task cards' starter prompts (§6) are still the detailed instructions; this prompt finds the right one.

**Jace**

```
I'm Jace, the backend developer on our ArbiterHacks team. My tasks are the J cards
(J1-J9) in BUILD_PLAN.md §6, plus the team tasks A1 and A2.

Before doing anything:
1. Read BUILD_PLAN.md §1-§4 and my J cards in §6. RULES.md is already loaded.
2. Run `git branch --show-current` and `git log --oneline -20`. Commit messages show
   task and phase, e.g. "feat(j1): p2 ..." means J1 phase 2 is saved.
3. Tell me in 3 short lines: which task and phase I'm on, what the next phase is, and
   anything the card says I must do myself first (accounts, secrets, a db push).

Then wait for my "go". On "go", follow that task card's starter prompt and do only the
next phase, then stop at its save point with the RULES.md §13 handover.

My lane is supabase/, scripts/ and .github/. Don't touch src/. Test database work with
a dry run and the smoke test, and never run db push, functions deploy or secrets
commands without asking me.
```

**Eiko**

```
I'm Eiko, the frontend developer for the crew app on our ArbiterHacks team. My tasks
are the E cards (E1-E10) in BUILD_PLAN.md §6, plus the team tasks A1 and A2.

Before doing anything:
1. Read BUILD_PLAN.md §1-§4 and my E cards in §6. RULES.md is already loaded.
2. Run `git branch --show-current` and `git log --oneline -20`. Commit messages show
   task and phase, e.g. "feat(e2): p1 ..." means E2 phase 1 is saved.
3. Tell me in 3 short lines: which task and phase I'm on, what the next phase is, and
   anything the card says I must do myself first. If nothing is started yet, my order
   is E10 (wording review, no code) then E1.

Then wait for my "go". On "go", follow that task card's starter prompt and do only the
next phase, then stop at its save point with the RULES.md §13 handover.

My lane is the app setup files, src/main.tsx, src/App.tsx, src/config.ts, src/shared/,
src/lib/ (except src/lib/api/admin*.ts) and src/crew/. Don't touch supabase/, scripts/
or src/admin/. Work in mock mode (VITE_USE_MOCKS=true) until test call 1 on Dec 13,
unless I say otherwise.
```

**Fiona**

```
I'm Fiona, the all-around member of our ArbiterHacks team: gateway phone, barangay
dashboard, simulation, video and write-up. My tasks are F1, F2 and F4-F8 in
BUILD_PLAN.md §6, plus the team tasks A1 and A2.

Before doing anything:
1. Read BUILD_PLAN.md §1-§4 and my F cards in §6. RULES.md is already loaded.
2. Run `git branch --show-current` and `git log --oneline -20`. Commit messages show
   task and phase, e.g. "feat(f4): p3 ..." means F4 phase 3 is saved.
3. Tell me in 3 short lines: which task and phase I'm on, what the next phase is, and
   anything the card says I must do myself first. Before F4, check that Eiko's E1 is
   on main (src/lib/api/index.ts exists); if not, tell me to pull or wait.

Then wait for my "go". On "go", follow that task card's starter prompt and do only the
next phase, then stop at its save point with the RULES.md §13 handover. F1, F2 and F7
have no code: for those, only help with text or steps when I ask.

My lane is src/admin/ and src/lib/api/admin*.ts (README.md in F8). Don't touch
supabase/, scripts/ or src/crew/. Work in mock mode (VITE_USE_MOCKS=true) until test
call 2 on Dec 16, unless I say otherwise.
```

## 5. Order of work

```
Jace   J1 ─ J2 ─ J3 ─ J4 ─ J5 ─ J6 ─ J7 ─ J8 ─ J9            (checks with SQL and curl)
Eiko   E10 ─ E1 ─ E2 ─ E3 ─ E4 ─ E5 ─ E6 ─ E7 ─ E8 ─ E9      (mock mode until swap 1)
Fiona  F1 ─ F2 ─ F4 ─ F5 ─ F6 ─ F7 ─ F8                      (mock mode until swap 2)
                         │                        │
All    A1 Dec 8      swap 1: test call 1 Dec 13   swap 2: test call 2 Dec 16
```

### Calendar

| Date | Due that day |
| --- | --- |
| Mon Dec 7 | Read all four docs; start S1–S5 |
| Tue Dec 8 | A1 team vote; S1–S5 done; E10 |
| Wed Dec 9 | J1, J2, E1 (merge it today: Fiona's dashboard builds on it); S6–S8 |
| Thu Dec 10 | J3, E2, F1, F2 |
| Fri Dec 11 | Catch-up day (nothing due) |
| Sat Dec 12 | J4, E3, E4 |
| Sun Dec 13 | J5; **test call 1** (A2) |
| Mon Dec 14 | J6, E5; **M1 loop works** |
| Tue Dec 15 | F4 |
| Wed Dec 16 | J7, J8, E6, E7, E8, F5; **test call 2** (A2) |
| Thu Dec 17 | E9, F6; **M2 feature freeze** |
| Fri Dec 18 | Bug fixes; survey summary to Fiona |
| Sat Dec 19 | J9, F7; **M3 video done** |
| Sun Dec 20 | F8; **M4 submit** |
| Mon Dec 21 | Buffer only. Deadline 1:00 PM. |

## 6. Task cards

Every card's checklist must be ticked before its pull request is merged. Every card also needs the §9 definition of done.

---

### A1 · Team vote: settings (name done)
- **Owner:** all · **1.5 h** · **Due Tue Dec 8**
- **Decide:** every ⚑ setting in `PRD.md` §13. (The name is done: **SegreGo**, chosen Dec 8.)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Vote** (1.5 h, team call): Decide every ⚑ setting in PRD.md §13; post the results in the GC. *Save:* nothing to commit.
  2. **P2 · Record it** (15 min, Jace, only if a setting changed): Edit the decided values into PRD.md §13. *Check:* Read the diff. *Save:* `docs(a1): p2 record team decisions`
- **Done when:**
  - [x] Name chosen: **SegreGo**
  - [ ] Each ⚑ value confirmed or changed, and written in the GC
  - [x] Name written into the docs, `.env.example` and `README.md` (already done in the starter kit); Fiona sets `VITE_APP_NAME=SegreGo` on Vercel in S7
- **No Claude Code needed.**

---

### J1 · Schema, RLS, settings
- **Owner:** Jace · **3 h** · **Due Wed Dec 9** · **Needs:** S1–S5
- **Files:** `supabase/migrations/0001_schema.sql`, `supabase/migrations/0002_helpers_rls.sql`, `supabase/migrations/0003_table_grants.sql`, `supabase/config.jsonc`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Tables** (1 h): Extensions, enums, all tables and indexes in `0001_schema.sql`. *Check:* Dry run of the file in the SQL editor (§4.1): no errors. *Save:* `feat(j1): p1 schema tables`
  2. **P2 · Helpers and security** (1.25 h): Default-privilege lockdown, helper functions, RLS policies and the storage bucket in `0002_helpers_rls.sql`. *Check:* Dry run of both files together: no errors. *Save:* `feat(j1): p2 helpers and RLS`
  3. **P3 · Push and verify** (45 min): `"verify_jwt": false` entries in `supabase/config.jsonc`, and table privileges in `0003_table_grants.sql` (automatic grants are off in this project); you run `supabase db push --remote`, then the J1 checks below. From now on these three migration files are frozen. *Check:* Every J1 box below ticked. *Save:* `feat(j1): p3 config, table grants and checks`
- **Done when:**
  - [ ] `supabase db push --remote` applies all three migration files with no errors
  - [ ] `select tablename from pg_tables where schemaname = 'public' and not rowsecurity;` returns no rows
  - [ ] Bucket `check-photos` exists and is private
  - [ ] `config.jsonc` has `"verify_jwt": false` for `send-sms`, `sms-webhook` and `cleanup-photos`
  - [ ] Signed in as a crew user (made by hand in Auth for this test, then deleted), `select * from households` returns 0 rows
- **Starter prompt:**
  > Read RULES.md and task card J1 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §3.1, §4, §5.1, §5.9 (the parts for 0002), §6 and §7 (storage). Create `supabase/migrations/0001_schema.sql` and `supabase/migrations/0002_helpers_rls.sql` exactly as specified, in that file split. Add `"verify_jwt": false` entries for the three functions in `supabase/config.jsonc`. Do not create other migration files. When done, list the files, then give me the `supabase db push --remote` command and the SQL checks from BUILD_PLAN.md task J1 so I can run them.

---

### J2 · Seed data
- **Owner:** Jace · **1.5 h** · **Due Wed Dec 9** · **Needs:** J1
- **Files:** `scripts/package.json` (dev dependencies `tsx`, `@supabase/supabase-js`; script `seed`), `scripts/seed.ts`, `.env.example`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Places and routes** (45 min): `scripts/package.json` and the first half of `scripts/seed.ts`: barangay, settings, puroks, 1,200 households, crews, routes, stops. *Check:* `npm --prefix scripts run seed` twice gives the same counts. *Save:* `feat(j2): p1 seed places and routes`
  2. **P2 · Users and reset** (45 min): Auth users and profiles, demo phones from `.env.local`, the `--reset-activity` flag, variable names in `.env.example`. *Check:* Every J2 box below ticked. *Save:* `feat(j2): p2 seed users and reset`
- **Done when:**
  - [ ] `npm --prefix scripts run seed` twice in a row leaves the same counts: 1 barangay, 1 settings row, 6 puroks, 1,200 households, exactly 3 households with phones (all team numbers from `DEMO_RESIDENT_PHONES`), 2 crews, 2 routes with 600 stops each, 3 auth users with matching profiles
  - [ ] `npm --prefix scripts run seed -- --reset-activity` empties `thanks`, `strikes`, `disputes`, `oops`, `sms_outbox`, `sms_inbound`, `checks` (in that order) and the `check-photos` bucket, and keeps everything else
  - [ ] No phone number, password or PIN appears in the code or in git; they come from `.env.local`
- **Starter prompt:**
  > Read RULES.md and task card J2 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §4 and §13. Write `scripts/seed.ts` (run with tsx) that is idempotent and uses the Supabase service-role key from `.env.local`. Add the `--reset-activity` flag described in BUILD_PLAN.md task J2. Make `scripts/` its own small Node project per ARCHITECTURE.md §3 and §13 (don't touch the root `package.json`), add the `seed` script there, and add any missing variable names (no values) to `.env.example`. Never hard-code phone numbers, passwords or PINs.

---

### J3 · Sync API (database side)
- **Owner:** Jace · **1.5 h** · **Due Thu Dec 10** · **Needs:** J2
- **Files:** `supabase/migrations/0004_crew_api.sql`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Crew API SQL** (45 min): `0004_crew_api.sql`: `checks_before_insert`, the four RPCs and their grants. *Check:* Dry run: no errors. *Save:* `feat(j3): p1 crew api sql`
  2. **P2 · Push and verify** (45 min): You run `supabase db push --remote`; save the check queries as `supabase/tests/j3_checks.sql` and run them. *Check:* Every J3 box below ticked. *Save:* `feat(j3): p2 crew api checks`
- **Done when:**
  - [ ] As TRUCK1: `get_crew_route('<a Monday>')` returns 600 rows with no phone column; `get_crew_route('<a Tuesday>')` returns 0 rows; with `p_force => true` it returns 600
  - [ ] Inserting the same check twice with `on conflict do nothing` leaves one row; its `local_date` and `barangay_id` are filled by the trigger
  - [ ] As TRUCK1, inserting a check for a TRUCK2 household fails (RLS)
  - [ ] Column names and types of every RPC result match ARCHITECTURE.md §5.6 exactly (Eiko's real `crewApi` is written against that section)
- **Starter prompt:**
  > Read RULES.md and task card J3 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §3.1, §5.3 (only `checks_before_insert` and its trigger), §5.6 and §5.9 (0004 grants). Create `supabase/migrations/0004_crew_api.sql`. Don't write any frontend code. Give me SQL I can run in the SQL editor, with `set local role authenticated` and a fake `request.jwt.claim.sub`, to tick the J3 checklist.

---

### J4 · Rules engine
- **Owner:** Jace · **4 h** · **Due Sat Dec 12** · **Needs:** J3 (load whatever PRD §7 says when you start; E10 is due Dec 8, and any later wording change goes in a new migration)
- **Files:** `supabase/migrations/0005_sms_content.sql`, `supabase/migrations/0006_loop.sql`, `supabase/tests/loop_smoke.sql` (part A)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · SMS wording** (30 min): `0005_sms_content.sql` with all 26 templates and 10 phrases from PRD.md §7 (including E10's changes). *Check:* Row counts 26 and 10 in a dry run. *Save:* `feat(j4): p1 sms content`
  2. **P2 · Rendering and the check trigger** (1 h): First part of `0006_loop.sql`: `render_sms`, `enqueue_sms`, `checks_after_insert` and its trigger. *Check:* Dry run: no errors. *Save:* `feat(j4): p2 sms queue and check trigger`
  3. **P3 · Disputes, expiry, views, jobs** (1 h): Rest of `0006_loop.sql`: dispute functions, `expire_stale_oops`, views `purok_weekly` and `resolution_weekly`, two cron jobs, grants. *Check:* Dry run: no errors. *Save:* `feat(j4): p3 disputes views and jobs`
  4. **P4 · Smoke test and push** (1.5 h): Part A of `supabase/tests/loop_smoke.sql`; dry run of 0005 + 0006 + smoke until green; then you run `supabase db push --remote`. *Check:* Every J4 box below ticked. *Save:* `test(j4): p4 smoke test part A`
- **Done when:**
  - [ ] `loop_smoke.sql` part A passes inside `begin; … rollback;`: refusal → one tag, 1 strike point, one `oops` SMS row with the exact expected body; same check again → nothing new; next-pass collected → `resolved`; tag set to `recheck_due` then refused → `recheck_failed`, 2 more points, one `recheck_failed` SMS; dispute overturned → strikes for that tag gone, apology SMS; upheld → back to the earlier state; every one of the 26 templates renders at ≤ 160 characters with the longest values from ARCHITECTURE.md §15
  - [ ] A household without consent gets no SMS row, and the check still saves
  - [ ] `expire_disputes()` auto-overturns a dispute whose `due_at` is in the past
  - [ ] Cron jobs `expire-disputes` and `expire-oops` show in `cron.job`
- **Starter prompt:**
  > Read RULES.md and task card J4 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §6 and §7, then ARCHITECTURE.md §3.1, §5.2, §5.3 (`checks_after_insert`), §5.5, §5.8 (views `purok_weekly` and `resolution_weekly` only), §5.9, §7 and §12. Create `0005_sms_content.sql` with all 26 templates and 10 reason phrases copied verbatim from PRD.md §7.2–§7.3, and `0006_loop.sql`. Then write part A of `supabase/tests/loop_smoke.sql` as described in BUILD_PLAN.md task J4: it must run inside a transaction that rolls back and must `raise exception` on the first failed assertion.

---

### J5 · Send worker and delivery webhooks
- **Owner:** Jace · **3 h** · **Due Sun Dec 13** · **Needs:** J4. Gateway: use Fiona's phone from F2 through cloud mode; if it isn't ready, install the gateway app on your own spare phone for now and swap the credentials later.
- **Files:** `supabase/migrations/0007_outbox.sql`, `supabase/functions/_shared/{db,gateway,hmac}.ts`, `supabase/functions/send-sms/index.ts`, `supabase/functions/sms-webhook/index.ts` (delivery events only), `supabase/functions/cleanup-photos/index.ts`, `scripts/register-webhooks.ts`
- **Human steps:** `supabase secrets set` for every Edge Function secret in ARCHITECTURE.md §11.2 (`SMS_LIVE_MODE=false`, `SMS_QUIET_HOURS=on`, `SMS_ALLOWLIST` = team numbers); deploy the three functions; run `npm --prefix scripts run register-webhooks`.
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Outbox SQL and shared helpers** (45 min): `0007_outbox.sql`, `_shared/db.ts`, `_shared/gateway.ts`, `_shared/hmac.ts`. *Check:* Dry run of 0007: no errors. *Save:* `feat(j5): p1 outbox sql and helpers`
  2. **P2 · Send and cleanup functions** (45 min): `send-sms` and `cleanup-photos`, `config.jsonc` entries. *Check:* Read both against ARCHITECTURE.md §9.1 and §9.3 (allowlist, quiet hours, 5 attempts, pacing). *Save:* `feat(j5): p2 send-sms and cleanup`
  3. **P3 · Delivery webhooks and registration** (45 min): `sms-webhook` with the signature check and the sent / delivered / failed events; `scripts/register-webhooks.ts`. *Check:* A request with a wrong signature returns 401 (Claude Code can write a tiny local test). *Save:* `feat(j5): p3 delivery webhooks`
  4. **P4 · Go live with the allowlist** (45 min, you run the commands): Set secrets, `supabase db push --remote`, deploy the three functions, register webhooks. *Check:* Every J5 box below ticked. *Save:* `fix(j5): p4 fixes from live test (only if anything changed)`
- **Done when:**
  - [x] A refusal for `P2-014` (team phone) produces an SMS on that phone within 60 seconds of the check syncing
  - [x] A row queued for a number not in the allowlist ends as `blocked_allowlist` and nothing is sent
  - [x] When the gateway refuses or can't be reached, rows retry and end as `failed` after 5 attempts with `last_error` set
  - [x] `sms:sent` and `sms:delivered` webhooks move the row to `sent` then `delivered`; a request with a wrong signature gets 401
  - [x] During quiet hours (or with a test that fakes the hour) an `oops` row stays `queued` while a `help` row is sent
  - [x] Cron jobs `send-sms-sweep` and `cleanup-photos` show in `cron.job`
- **Starter prompt:**
  > Read RULES.md and task card J5 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §5.7, §9.1, §9.2 (only `sms:sent`, `sms:delivered`, `sms:failed` for now; return 200 and ignore `sms:received`), §9.3, §9.4, §11.2, §12 and §13 (`register-webhooks.ts`). Create `0007_outbox.sql`, the three Edge Functions and the shared helpers, and `scripts/register-webhooks.ts` with a `register-webhooks` script in `scripts/package.json`. Never log message bodies with full phone numbers; mask them like `+63 9** *** 1234`. Don't run deploy or secrets commands; list them for me.

---

### J6 · Inbound webhook
- **Owner:** Jace · **3 h** · **Due Mon Dec 14** · **Needs:** J5
- **Files:** `supabase/migrations/0008_inbound.sql`, `supabase/functions/sms-webhook/index.ts` (add `sms:received`), `supabase/tests/loop_smoke.sql` (part B)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Inbound rules** (1 h): `0008_inbound.sql` with `handle_inbound`. *Check:* Dry run: no errors. *Save:* `feat(j6): p1 handle inbound`
  2. **P2 · Webhook branch** (45 min): `sms:received` branch in `sms-webhook`. *Check:* Read against ARCHITECTURE.md §9.2. *Save:* `feat(j6): p2 received webhook`
  3. **P3 · Test and deploy** (1.25 h): Part B of the smoke test; dry run; you run `supabase db push --remote` and deploy `sms-webhook`; real-phone checks. *Check:* Every J6 box below ticked. *Save:* `test(j6): p3 smoke test part B`
- **Done when:**
  - [x] Replying `ayos po` from the team phone gives an `ayos_ack` SMS and the tag becomes `recheck_due`
  - [x] A second accepted AYOS in the same month (on a new tag) gets `ayos_denied`
  - [x] `MALI` gives `mali_ack` and a pending dispute due in 48 hours; a second `MALI` changes nothing
  - [x] `hello` gives `help` once; a second unknown text the same day gives nothing
  - [x] `STOP` gives `stop_ack` and nothing more is sent until `START` (which gives `start_ack`); `SCORE` sets the opt-in and gives `score_ack`
  - [x] Sending the same signed webhook request twice (a script signs one request and sends it twice; an old timestamp gets 401) leaves one `sms_inbound` row and one reply
  - [x] Smoke test part B (the above in SQL, calling `handle_inbound` directly) passes
- **Starter prompt:**
  > Read RULES.md and task card J6 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §6.2–§6.9 and §7.1, then ARCHITECTURE.md §5.4, §9.2 (`sms:received`) and §9.4. Create `0008_inbound.sql` with `handle_inbound`, add the `sms:received` branch to `sms-webhook`, and add part B to `supabase/tests/loop_smoke.sql` covering every case in BUILD_PLAN.md task J6.

---

### J7 · Risk score and nightly nudges
- **Owner:** Jace · **2 h** · **Due Wed Dec 16** · **Needs:** J6
- **Files:** `supabase/migrations/0009_risk_nudges.sql`, `supabase/tests/loop_smoke.sql` (part C)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Risk score and nudges** (1.25 h): `0009_risk_nudges.sql` and part C of the smoke test. *Check:* Dry run: score 0.800 ± 0.001; second `enqueue_nudges()` queues nothing. *Save:* `feat(j7): p1 risk score and nudges`
  2. **P2 · Push and check** (45 min): You run `supabase db push --remote`; check the cron job and one real nudge on a team phone if tomorrow is a collection day. *Check:* Every J7 box below ticked. *Save:* `test(j7): p2 nudge checks`
- **Done when:**
  - [x] Smoke test part C: a household with 3 HALO refusals in the last 8 weeks (last one 4 days ago, last two the same reason) scores `0.5×0.75 + 0.3×e^(−4/14) + 0.2 = 0.800` (± 0.001); a household with none scores 0
  - [x] `enqueue_nudges()` run the evening before a collection day queues one `nudge` for that household naming HALO; running it again queues nothing
  - [x] Households without consent are never nudged
  - [x] Cron job `nudges` shows in `cron.job`
- **Starter prompt:**
  > Read RULES.md and task card J7 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §6.6, then ARCHITECTURE.md §5.8 (`risk_scores` and `enqueue_nudges`) and §12. Create `0009_risk_nudges.sql` and add part C to `supabase/tests/loop_smoke.sql` with the exact score check in BUILD_PLAN.md task J7.

---

### J8 · Purok scoreboard
- **Owner:** Jace · **1.5 h** · **Due Wed Dec 16** · **Needs:** J7
- **Files:** `supabase/migrations/0010_scoreboard.sql`, `supabase/tests/loop_smoke.sql` (part D)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Scoreboard** (1 h): `0010_scoreboard.sql` and part D of the smoke test. *Check:* Dry run: recipients and dedupe as in the J8 boxes. *Save:* `feat(j8): p1 scoreboard`
  2. **P2 · Push and check** (30 min): You run `supabase db push --remote`; check the cron job. *Check:* Every J8 box below ticked. *Save:* `test(j8): p2 scoreboard checks`
- **Done when:**
  - [ ] With checks this week in Puroks 1 and 2, `enqueue_scoreboard()` queues one leader SMS (Filipino) and one SMS per opted-in household, with the right rate, signed delta and top purok
  - [ ] Running it twice in the same week queues nothing new
  - [ ] On a day-1-to-7 date with `scoreboard_monthly_all = true`, every consenting household in those puroks gets it
  - [ ] Cron job `scoreboard` shows in `cron.job`
- **Starter prompt:**
  > Read RULES.md and task card J8 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §6.7, then ARCHITECTURE.md §5.8 (`enqueue_scoreboard`) and §12. Create `0010_scoreboard.sql` and add part D to `supabase/tests/loop_smoke.sql` covering BUILD_PLAN.md task J8.

---

### J9 · Keep-alive and demo scenario
- **Owner:** Jace · **1 h** · **Due Sat Dec 19** · **Needs:** J8
- **Files:** `.github/workflows/keepalive.yml`, `scripts/demo-scenario.ts`, `scripts/package.json` (script `demo:scenario`)
- **Human steps:** add repo secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY` in GitHub → Settings → Secrets → Actions; run the workflow once by hand.
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Keep-alive** (30 min): `.github/workflows/keepalive.yml`; you add the two GitHub secrets and run the workflow once. GitHub shows "Run workflow" (and runs the schedule) only once the file is on `main`, so the manual run happens after the J9 pull request merges; before that, Claude Code checks the same `ping` request returns HTTP 200. *Check:* The manual run is green. *Save:* `chore(j9): p1 keep-alive workflow`
  2. **P2 · Demo scenario** (30 min): `scripts/demo-scenario.ts` and its script in `scripts/package.json`. *Check:* Run it; no SMS queued; `P5-031` shows RE-CHECK. *Save:* `feat(j9): p2 demo scenario`
- **Done when:**
  - [ ] The workflow's manual run is green (after the merge to `main`)
  - [ ] `npm --prefix scripts run demo:scenario` resets activity and sets up the scenario in ARCHITECTURE.md §13 without sending any SMS
  - [ ] Today's TRUCK2 route then shows `P5-031` with a **RE-CHECK** badge (on any weekday, using the hidden force-route toggle)
- **Starter prompt:**
  > Read RULES.md and task card J9 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §12 (keep-alive) and §13 (demo scenario). Create `.github/workflows/keepalive.yml` and `scripts/demo-scenario.ts` with a `demo:scenario` script in `scripts/package.json`. The scenario must not queue any SMS: turn consent off for the affected households while inserting back-dated checks, then turn it back on.

---

### E1 · App shell, shared types and crew API with mock
- **Owner:** Eiko · **3 h** · **Due Wed Dec 9** (merge the same day; Fiona builds on it) · **Needs:** S1 only
- **Files:** `package.json`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `index.html`, `vercel.json`, `public/icons/*`, `src/main.tsx`, `src/App.tsx`, `src/config.ts`, `src/lib/supabase.ts`, `src/lib/dates.ts`, `src/lib/phone.ts` (+ `phone.test.ts`), `src/lib/types.ts`, `src/lib/api/index.ts`, `src/lib/api/crew.ts`, `src/lib/api/crewMock.ts`, `src/lib/api/mockData.ts`, `src/shared/*` (including the MOCK DATA banner), placeholder pages for every crew and admin route in ARCHITECTURE.md §8.5 and §10
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Scaffold** (1 h): Vite + React + TypeScript with the exact dependencies, Tailwind, ESLint, Vitest, router with placeholder pages for every crew and admin route (admin lazy-loaded), `src/config.ts`. *Check:* `npm run build`, `typecheck`, `lint`, `test` pass. *Save:* `chore(e1): p1 scaffold`
  2. **P2 · Installable app** (30 min): vite-plugin-pwa, manifest, placeholder icons, `vercel.json`. *Check:* Open your branch's Vercel preview link on a phone: "Install app" shows and it opens at `/crew`. (If Fiona hasn't set up Vercel yet, check `npm run build` now and do the phone check after P4.) *Save:* `feat(e1): p2 pwa`
  3. **P3 · Shared helpers and types** (45 min): `supabase.ts`, `dates.ts`, `phone.ts` with tests, `types.ts`. *Check:* Tests pass. *Save:* `feat(e1): p3 helpers and types`
  4. **P4 · API layer and mocks** (45 min): `src/lib/api/` (`index.ts`, `crew.ts`, `crewMock.ts`, `mockData.ts`) with a mock test; the MOCK DATA banner. *Check:* Every E1 box below ticked. Open the pull request and get it merged today: Fiona builds on it. *Save:* `feat(e1): p4 api layer and mocks`
- **Done when:**
  - [ ] `npm run build`, `npm run typecheck`, `npm run lint`, `npm test` all pass
  - [ ] Deployed on Vercel; Chrome on an Android phone offers "Install app"; the installed app opens at `/crew`
  - [ ] After one visit, `/crew` loads with the phone in airplane mode
  - [ ] Visiting `/admin` loads a separate JS chunk (check the network tab)
  - [ ] `src/lib/types.ts` has types for every table, enum, RPC result and view in ARCHITECTURE.md §4, §5.6 and §5.8 (Fiona uses the view types too)
  - [ ] `crew.ts` has the `CrewApi` interface and a real implementation written from ARCHITECTURE.md §5.6; `crewMock.ts` passes a small test (sign in, get route, push the same check twice, get receipts, `failNext`)
  - [ ] With `VITE_USE_MOCKS=true` every page shows the red **MOCK DATA** banner; without it, no banner
  - [ ] Icons are simple placeholders made by us (a colored square with a white "S" is fine), not copied from anywhere
- **Starter prompt:**
  > Read RULES.md and task card E1 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §2, §3, §4, §5.6, §5.8, §8.5, §10 (route list only), §11 (all of it, including §11.3 mock mode), §13 (demo barangay shape) and §14 (`vercel.json`, PWA block). Scaffold the Vite + React + TypeScript app with the exact dependencies in §2 (nothing else), Tailwind, react-router with admin routes lazy-loaded, vite-plugin-pwa, Vitest with jsdom. Create `src/lib/phone.ts` with `normalizePhone` and `maskPhone` per §9.4 and tests. Create `src/lib/types.ts`, and `src/lib/api/` with `index.ts`, `crew.ts` (interface + real implementation), `crewMock.ts` and `mockData.ts` exactly as §11.3 describes, plus a test for the mock. Add the MOCK DATA banner. Make placeholder pages for every crew and admin route. Generate simple placeholder PNG icons. Use `APP_NAME` from `src/config.ts` everywhere the name appears.

---

### E2 · Crew PIN login and route download
- **Owner:** Eiko · **2 h** · **Due Thu Dec 10** · **Needs:** E1 (mock mode; the real backend is checked at swap 1)
- **Files:** `src/lib/auth.ts`, `src/crew/CrewLogin.tsx`, `src/crew/db.ts`, `src/crew/strings.ts`, route caching code in `src/crew/sync.ts` (route part only)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Local database and strings** (30 min): `src/crew/db.ts` and `src/crew/strings.ts`. *Check:* Typecheck passes. *Save:* `feat(e2): p1 local db and strings`
  2. **P2 · Login** (45 min): `src/lib/auth.ts` and `CrewLogin.tsx` with the PIN keypad. *Check:* Mock login works; wrong PIN shows "Mali ang PIN". *Save:* `feat(e2): p2 crew login`
  3. **P3 · Route download** (45 min): Download and cache the route, list grouped by purok, force toggle, stale-route message, logout clears data. *Check:* Every mock-mode E2 box below ticked. *Save:* `feat(e2): p3 route download and cache`
- **Done when (mock mode):**
  - [ ] TRUCK1 + PIN `000000` logs in; a wrong PIN shows "Mali ang PIN" and nothing else
  - [ ] On a Monday or Thursday (or with the hidden force toggle: long-press the date), the list shows 600 stops grouped by purok
  - [ ] Airplane mode + reload: the list still shows; with a stale cache it shows `today.staleRoute`
  - [ ] Logging out clears the Dexie database
- **Done when (real backend, at swap 1 on Dec 13):**
  - [ ] TRUCK1 with its real PIN logs in and downloads the real route
- **Starter prompt:**
  > Read RULES.md and task card E2 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §9 (crew strings), then ARCHITECTURE.md §8.1, §8.4, §8.5 (Login row) and §11.3. Build the crew login (code + 6-digit PIN keypad), `src/crew/db.ts` exactly as in §8.1, all crew strings from PRD §9 in `src/crew/strings.ts`, and route download/caching per §8.4. Call the backend only through `crewApi` from `src/lib/api`. Test in mock mode.

---

### E3 · Swipe list
- **Owner:** Eiko · **3 h** · **Due Sat Dec 12** · **Needs:** E2
- **Files:** `src/crew/CrewToday.tsx`, `src/crew/StopCard.tsx`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Stop card** (1 h): `StopCard.tsx` with **Nakolekta** / **Hindi** buttons and the RE-CHECK badge; logging writes an `OutboxCheck`; `requestSync()` stub. *Check:* Tapping logs a check in Dexie (browser dev tools → Application → IndexedDB). *Save:* `feat(e3): p1 stop card`
  2. **P2 · Today list** (1 h): `CrewToday.tsx`: next stop on top, recorded results, 50 at a time with **Ipakita pa**. *Check:* Works with the 600-stop mock route. *Save:* `feat(e3): p2 today list`
  3. **P3 · Swipe and undo** (1 h): Swipe gestures and the 10-second **I-undo**. *Check:* Every E3 box below ticked. *Save:* `feat(e3): p3 swipe and undo`
- **Done when:**
  - [ ] Swipe right or tap **Nakolekta** logs collected in under 3 seconds (stopwatch, 5 tries)
  - [ ] Swipe left or tap **Hindi** opens the reason sheet (E4)
  - [ ] Both buttons work without swiping (gloves); tap targets ≥ 56 px
  - [ ] The next unrecorded stop is on top; recorded stops show their result; RE-CHECK stops show the badge and earlier reason
  - [ ] **I-undo** works for 10 seconds and only while the check is unsynced
  - [ ] Only the first 50 unrecorded stops render, with "Ipakita pa" to load more (keeps cheap phones fast)
- **Starter prompt:**
  > Read RULES.md and task card E3 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §8.1 and §9, then ARCHITECTURE.md §8.2 and §8.5 (Today row). Build `CrewToday` and `StopCard` with react-swipeable and button fallbacks. Logging writes an `OutboxCheck` to Dexie (`id = crypto.randomUUID()`) and calls `requestSync()` from `src/crew/sync.ts` (create a no-op stub if E5 isn't merged yet). Render at most 50 unrecorded stops with a "load more" button.

---

### E4 · Reason picker
- **Owner:** Eiko · **1.5 h** · **Due Sat Dec 12** · **Needs:** E3
- **Files:** `src/crew/ReasonSheet.tsx`, `src/crew/reasons.ts`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Reason sheet** (1 h): `reasons.ts` and `ReasonSheet.tsx` with the five chips, **I-save** and **Kanselahin**. *Check:* Saving a reason logs a refusal. *Save:* `feat(e4): p1 reason sheet`
  2. **P2 · Settings** (30 min): Settings cached at login; only enabled reasons; bag rule on the KULAY chip and the banner. *Check:* Every E4 box below ticked. *Save:* `feat(e4): p2 settings and bag rule`
- **Done when:**
  - [ ] Five chips exactly as PRD.md §7.2 (icon, color, Filipino label), white text on the chip color
  - [ ] Only reasons in `settings.enabled_reasons` show (settings cached in Dexie `meta`)
  - [ ] The KULAY chip shows the bag rule from settings
  - [ ] One tap selects; **I-save** saves; **Kanselahin** saves nothing
- **Starter prompt:**
  > Read RULES.md and task card E4 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §7.2 and §9, then ARCHITECTURE.md §8.2 step 2. Build `reasons.ts` (code → icon, hex color, Filipino label) and `ReasonSheet` as a bottom sheet. Cache the barangay settings row in Dexie `meta` under key `settings` at login and read it here.

---

### E5 · Offline outbox and sync
- **Owner:** Eiko · **4 h** · **Due Mon Dec 14** · **Needs:** E3 (mock mode; the real backend is checked right after J6 lands for M1)
- **Files:** `src/crew/sync.ts`, `src/crew/SyncBadge.tsx`, `src/crew/sync.test.ts`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Sync core** (1 h): `sync.ts`: one-run lock, batch of 50, push through `crewApi`, status updates, log entries. *Check:* Manual sync in mock mode sends pending checks once. *Save:* `feat(e5): p1 sync core`
  2. **P2 · When to sync** (1 h): Triggers (start, online, every 30 s, button), backoff 5 to 60 s, expired session. *Check:* With `failNext(3)` it recovers by itself. *Save:* `feat(e5): p2 sync triggers and backoff`
  3. **P3 · Receipts, photos, badge** (45 min): Receipts into the sync log, photo steps, `SyncBadge.tsx`. *Check:* Badge counts down to "Lahat naipadala na". *Save:* `feat(e5): p3 receipts and badge`
  4. **P4 · Tests** (45 min): `sync.test.ts` with fake-indexeddb and the mock. *Check:* Every mock-mode E5 box below ticked. Open the pull request. *Save:* `test(e5): p4 sync tests`
  5. **P5 · Real check** (30 min, Dec 14): `VITE_USE_MOCKS=false`; three syncs against the real backend. *Check:* The real-backend E5 box below ticked. *Save:* `fix(e5): p5 fixes from real backend (only if anything changed)`
- **Done when (mock mode):**
  - [ ] Offline: log 10 stops → badge shows "10 naghihintay ipadala"
  - [ ] Back online: everything syncs within 30 seconds without touching anything
  - [ ] With `failNext(3)` the first syncs fail, the badge shows the error, and it recovers by itself with backoff
  - [ ] Closing the app mid-sync and reopening loses nothing
  - [ ] Expired session shows "Mag-login ulit" in the badge, and logging in again resumes sync
  - [ ] `sync.test.ts` covers: syncs once, retries with backoff after a network error, duplicate push is harmless, photo uploaded after the row calls `setCheckPhoto`
- **Done when (real backend, Dec 14 for M1):**
  - [ ] Pressing **I-sync ngayon** 3 times in a row leaves exactly 10 checks on the server and one `oops` SMS row per refusal
- **Starter prompt:**
  > Read RULES.md and task card E5 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §8.1–§8.3, §11.3 and §15 (sync tests). Implement `src/crew/sync.ts` exactly as the §8.3 pseudo-code (single-run lock, triggers on start/online/30 s/button, batch of 50, backoff 5→60 s, receipts to `syncLog`), `SyncBadge`, and `sync.test.ts` with fake-indexeddb and `crewMock`. Call the backend only through `crewApi`.

---

### E6 · Sync log screen
- **Owner:** Eiko · **2 h** · **Due Wed Dec 16** · **Needs:** E5
- **Files:** `src/crew/SyncLog.tsx`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Log list** (1 h): `SyncLog.tsx`: newest first, receipts, errors in red, **I-sync ngayon** at the top. *Check:* Entries appear while syncing in mock mode. *Save:* `feat(e6): p1 sync log list`
  2. **P2 · Pruning and polish** (1 h): Keep only the newest 200 entries; readable layout on a small phone. *Check:* Every E6 box below ticked. *Save:* `feat(e6): p2 sync log pruning`
- **Done when:**
  - [ ] Newest first: queued, synced, receipts (`sync.receipt` string), errors in red with `sync.error`
  - [ ] **I-sync ngayon** button at the top
  - [ ] Keeps the last 200 entries; older ones are deleted
- **Starter prompt:**
  > Read RULES.md and task card E6 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §9 and ARCHITECTURE.md §8.3 and §8.5 (Sync log row). Build `SyncLog.tsx` reading Dexie `syncLog` with `useLiveQuery`, and prune to the newest 200 entries after each sync.

---

### E7 · Photo capture (should; first to cut)
- **Owner:** Eiko · **1.5 h** · **Due Wed Dec 16** · **Needs:** E5
- **Files:** `src/crew/photo.ts`, `src/crew/ReasonSheet.tsx`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Compression** (45 min): `photo.ts` with browser-image-compression. *Check:* A phone photo comes out at about 100 KB or less, max 1024 px. *Save:* `feat(e7): p1 photo compression`
  2. **P2 · Camera button and upload** (45 min): **Kunan ng litrato** in the reason sheet with the "Litrato ng basura lang po" note; photo saved for the next sync. *Check:* Every E7 box below ticked. *Save:* `feat(e7): p2 camera button`
- **Done when:**
  - [ ] **Kunan ng litrato** opens the rear camera (`<input type="file" accept="image/*" capture="environment">`)
  - [ ] Saved photo is a JPEG of about 100 KB or less, max 1024 px
  - [ ] Photo uploads with the next sync; the coordinator sees it in Disputes
- **Starter prompt:**
  > Read RULES.md and task card E7 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read ARCHITECTURE.md §7 (storage), §8.2 step 2 and §8.3 (photo steps). Implement `photo.ts` with browser-image-compression (maxSizeMB 0.1, maxWidthOrHeight 1024, JPEG) and add the photo button to `ReasonSheet`.

---

### E8 · SALAMAT count
- **Owner:** Eiko · **1 h** · **Due Wed Dec 16** · **Needs:** E5 (mock mode; the real SALAMAT text is checked at swap 2)
- **Files:** `src/crew/CrewToday.tsx` (banner)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Thanks banner** (1 h): Banner from `crewApi.getCrewThanks(7)`, cached for offline. *Check:* Mock count 2 shows; 0 hides it. *Save:* `feat(e8): p1 thanks banner`
- **Done when:**
  - [ ] Banner shows "{n} salamat ngayong linggo" from `crewApi.getCrewThanks(7)` after each sync; hidden when 0 (mock: set the mock count to 2)
  - [ ] At swap 2: a SALAMAT text from a team phone shows up within one sync
- **Starter prompt:**
  > Read RULES.md and task card E8 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §6.9 and ARCHITECTURE.md §11.3. Add the thanks banner to `CrewToday` using `crewApi.getCrewThanks`, refreshed after each successful sync and cached in Dexie `meta` for offline display.

---

### E9 · Field test
- **Owner:** Eiko (+ anyone free) · **1 h** · **Due Thu Dec 17** · **Needs:** E5
- **Do:** install the PWA on all three phones; airplane mode on; log 20 stops (12 collected, 8 refused, mixed reasons) walking at normal pace; time each with a stopwatch; turn data on; time until the first SMS arrives.
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Field test** (1 h): Run the test described above on all three phones. *Check:* Timings and bugs posted in the GC. *Save:* nothing to commit.
  2. **P2 · Fixes** (as needed): One small fix per bug found, each on its own save point. *Check:* The bug no longer happens. *Save:* `fix(e9): <what you fixed>`
- **Done when:**
  - [ ] Median collected < 3 s, refused < 6 s, written in the GC with all 20 timings
  - [ ] First SMS within 60 s of data coming back
  - [ ] Bugs found are filed in the GC with steps to reproduce
- **No Claude Code needed** (except for fixing bugs found).

---

### E10 · SMS wording review
- **Owner:** Eiko · **1 h** · **Due Tue Dec 8** (early, so Jace can load the final wording in J4) · **Needs:** nothing
- **Do:** read every template in PRD.md §7.3 and phrase in §7.2 aloud with a native Filipino speaker (family counts). Fix anything unnatural; keep the placeholders and the SMS rules in PRD.md §7.4.
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Review** (45 min): Read every template and phrase aloud with a native speaker; note changes. *Check:* Changes listed in the GC. *Save:* nothing to commit.
  2. **P2 · Write it down** (15 min): A human edits PRD.md §7.2–§7.3. *Check:* Placeholders unchanged; Jace has seen it. *Save:* `docs(e10): p2 sms wording`
- **Done when:**
  - [ ] Changes are written into PRD.md §7.2–§7.3 by a human and posted in the GC for Jace
  - [ ] Jace adds them as a new migration (or in `0005_sms_content.sql` if it isn't pushed yet), and the smoke test confirms every template is still ≤ 160 GSM-7 characters
- **No Claude Code needed** (Claude Code may count lengths if asked).

---

### F1 · Resident survey
- **Owner:** Fiona · **2 h** · **Due Thu Dec 10**
- **Do:** a Google Form of 8–10 questions in Filipino and English for people in Angeles City / Pampanga (family and friends): how they learn their bag was refused, whether they'd reply to an SMS, what phone they use, which mistakes are common. Collect no names, numbers or addresses. Share it in our networks; close it on Dec 17.
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Build the form** (1 h): Google Form, 8 to 10 questions in Filipino and English, consent line, no names or numbers. *Check:* A teammate fills it in once as a test. *Save:* nothing to commit.
  2. **P2 · Share** (30 min): Post it in your networks by Dec 10. *Check:* At least one real response. *Save:* nothing to commit.
  3. **P3 · Summary** (30 min, Dec 18): Counts and 3 to 5 unnamed quotes into the GC. *Check:* Every F1 box below ticked. *Save:* nothing to commit.
- **Done when:**
  - [ ] Form live and shared by Dec 10; consent line at the top ("anonymous, for a student hackathon project")
  - [ ] Dec 18: a short summary (counts and 3–5 quotes without names) in the GC for the write-up and video
  - [ ] Raw responses stay in Google Forms; only the summary goes in the repo or the write-up
- **No Claude Code needed.**

---

### F2 · Gateway phone setup
- **Owner:** Fiona · **2 h** · **Due Thu Dec 10**
- **Do:** spare Android phone (5.0+) with a prepaid SIM that has load and a text promo. Install SMS Gateway for Android. Turn on Cloud server mode; note the username and password from the Home tab; open Settings → Webhooks and copy the signing key. Turn off battery optimization for the app, keep it on a charger and on Wi-Fi. Send the credentials to Jace privately (password manager share, not the GC).
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Install and configure** (1 h): SMS Gateway for Android in cloud mode, battery optimization off, credentials and signing key shared privately with Jace. *Check:* The app shows it's connected. *Save:* nothing to commit.
  2. **P2 · Test send** (30 min): Run the curl command below from Git Bash. *Check:* The SMS arrives on another team phone. *Save:* nothing to commit.
  3. **P3 · Overnight check** (30 min, next morning): Leave it idle overnight, then send again. *Check:* Every F2 box below ticked. *Save:* nothing to commit.
- **Done when:**
  - [ ] You send a test SMS from Git Bash and it arrives on another team phone:
    `curl -u "USERNAME:PASSWORD" -H "Content-Type: application/json" -d '{"textMessage":{"text":"test"},"phoneNumbers":["+639XXXXXXXXX"]}' https://api.sms-gate.app/3rdparty/v1/messages`
  - [ ] The phone survives a night idle and still sends in the morning
- **No Claude Code needed.** Jace doesn't need to be online for this.

---

### F4 · Dashboard and admin API with mock
- **Owner:** Fiona · **6 h** · **Due Tue Dec 15** · **Needs:** E1 merged (mock mode; the real backend is checked at swap 2)
- **Files:** `src/lib/api/admin.ts`, `src/lib/api/adminMock.ts`, `src/admin/AdminLogin.tsx`, `AdminLayout.tsx`, `Overview.tsx`, `SmsLog.tsx`, `Settings.tsx`, `Households.tsx` (could), `PrintSummary.tsx` (could)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Admin API** (1 h): `src/lib/api/admin.ts`: the `AdminApi` interface, dashboard-only types, the real implementation. *Check:* Typecheck passes. *Save:* `feat(f4): p1 admin api`
  2. **P2 · Admin mock** (1 h): `adminMock.ts` using `mockData.ts`. *Check:* Each mock call returns data in the same shape as the real one. *Save:* `feat(f4): p2 admin mock`
  3. **P3 · Login and layout** (1 h): `AdminLogin.tsx`, `AdminLayout.tsx` with sidebar, coordinator-only guard. *Check:* Mock coordinator gets in; a crew account is refused. *Save:* `feat(f4): p3 admin login and layout`
  4. **P4 · Overview** (1.5 h): KPI cards and the two Recharts charts. *Check:* Charts render from mock data with the banner showing. *Save:* `feat(f4): p4 overview`
  5. **P5 · SMS log and settings** (1 h): `SmsLog.tsx` (masked numbers) and `Settings.tsx` (zod validation). *Check:* Every mock-mode F4 box below ticked. Open the pull request. *Save:* `feat(f4): p5 sms log and settings`
  6. **P6 · Households and print (could)** (30 min, only if time): `Households.tsx`, `PrintSummary.tsx`. *Check:* They open and show mock data. *Save:* `feat(f4): p6 households and print`
- **Done when (mock mode):**
  - [ ] `admin.ts` has the `AdminApi` interface and a real implementation written from ARCHITECTURE.md §5.5, §5.8 and §10; `adminMock.ts` returns the same shapes
  - [ ] Coordinator logs in (`coordinator@example.com` / `mock`); a crew account is refused with "Not a coordinator account"
  - [ ] Overview KPIs and two charts per ARCHITECTURE.md §10 render from the API, with the MOCK DATA banner showing
  - [ ] SMS log shows outgoing and incoming with masked numbers only
  - [ ] Settings saves every field with zod validation (wet and dry colors must differ, numbers within the database limits)
  - [ ] Recharts loads only on admin routes
- **Done when (real backend, at swap 2 on Dec 16):**
  - [ ] The same screens show real data, labeled "Live data · demo barangay (fictional)", and no MOCK DATA banner
- **Starter prompt:**
  > Read RULES.md and task card F4 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §8.3, §9 and §10, then ARCHITECTURE.md §5.5, §5.8, §6, §10 and §11.3. Create `src/lib/api/admin.ts` (the `AdminApi` interface and a real implementation) and `adminMock.ts` (in-memory, using `mockData.ts`). Then build the admin login, a layout with a sidebar, Overview (KPI cards + Recharts line chart of refusal rate by purok per week + bar chart of resolution rate per week), SMS log and Settings, calling the backend only through `adminApi`. Use `maskPhone` everywhere a number appears. If time allows, add Households and PrintSummary as specified. Test in mock mode.

---

### F5 · Dispute queue
- **Owner:** Fiona · **2 h** · **Due Wed Dec 16** · **Needs:** F4 (mock mode; the real loop is checked at swap 2)
- **Files:** `src/admin/Disputes.tsx`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Dispute list** (1 h): Pending and decided tabs, oldest due first, live countdown, photo link. *Check:* Mock disputes show, overdue ones in red. *Save:* `feat(f5): p1 dispute list`
  2. **P2 · Decisions** (1 h): **Uphold** / **Overturn** with a note through `adminApi.decideDispute`. *Check:* Every mock-mode F5 box below ticked. *Save:* `feat(f5): p2 dispute decisions`
- **Done when (mock mode):**
  - [ ] Pending disputes, oldest due first, with live countdown (red when overdue), reason, crew, refused date, reply time
  - [ ] Photo opens through `adminApi.getPhotoUrl` when present
  - [ ] **Uphold** / **Overturn** with optional note calls `adminApi.decideDispute` and the row moves to the decided tab
  - [ ] Decided disputes show who decided or "auto"
- **Done when (real backend, at swap 2):**
  - [ ] Overturning a real dispute sends the apology SMS to the team phone
- **Starter prompt:**
  > Read RULES.md and task card F5 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §6.5, then ARCHITECTURE.md §5.5, §10 (Disputes row) and §11.3. Build `Disputes.tsx` with pending and decided tabs, a countdown, photo links and Uphold/Overturn buttons, calling only `adminApi.listDisputes`, `adminApi.decideDispute` and `adminApi.getPhotoUrl`. Test in mock mode.

---

### F6 · Simulation mode
- **Owner:** Fiona · **3 h** · **Due Thu Dec 17** · **Needs:** F4
- **Files:** `src/admin/simulation/simulate.ts`, `simulate.test.ts`, `SimulationPage.tsx`
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Model and tests** (1.25 h): `simulate.ts` and `simulate.test.ts`. *Check:* Both tests pass. *Save:* `feat(f6): p1 simulation model`
  2. **P2 · Page and labels** (1 h): `SimulationPage.tsx` with charts, the assumptions panel and SIMULATED labels, fixed default inputs. *Check:* Every SIMULATED label in place. *Save:* `feat(f6): p2 simulation page`
  3. **P3 · Sliders (cut #4)** (45 min): A slider for each input. *Check:* Every F6 box below ticked. *Save:* `feat(f6): p3 simulation sliders`
- **Done when:**
  - [ ] Same inputs and seed give identical output (test)
  - [ ] Effect slider at 0% gives SMS and log-only groups within 2 points of each other (test)
  - [ ] Every chart and the page header say **SIMULATED**, and the assumptions panel lists every input
  - [ ] Shows refusal rate, resolution rate, SMS count and SMS cost per week for both groups
- **Starter prompt:**
  > Read RULES.md and task card F6 in BUILD_PLAN.md §6, and work through its phases one at a time, stopping at each save point. Then read PRD.md §3 (G5), then ARCHITECTURE.md §10.1. Implement `simulate.ts` as a pure seeded function exactly per the model, `simulate.test.ts`, and `SimulationPage.tsx` with sliders for each input and the SIMULATED labels.

---

### F7 · Demo video
- **Owner:** Fiona (+ all for filming) · **5 h** · **Due Sat Dec 19** · **Needs:** M2
- **Do:** follow the storyboard in §11. Before filming: `npm --prefix scripts run demo:scenario`; if filming after 9 PM set `SMS_QUIET_HOURS=off` and set it back to `on` right after.
- **Real activity for the dashboard scene:** during the filming session, the crew logs about 30 real stops across several puroks (off camera is fine), so the Overview shows this week's activity. Never insert made-up history to fill the charts.
- **Nudge and scoreboard SMS:** the nudge arrives on its own at 7:00 PM the evening before a TRUCK1 day (for example Wed Dec 16, if J7 is deployed); screenshot it then. For the scoreboard, Jace runs `select enqueue_scoreboard();` in the SQL editor during filming (the same function the Sunday job runs).
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · Script and shot list** (1 h): Voice-over and shot list from the storyboard in §11. *Check:* Teammates read it in the GC. *Save:* nothing to commit.
  2. **P2 · Filming** (2 h, all): Run the demo scenario, film every scene on real phones. *Check:* Every scene recorded. *Save:* nothing to commit.
  3. **P3 · Editing** (1.5 h): Cut to the rules' length; titles, SIMULATED labels. *Check:* No full phone numbers on screen. *Save:* nothing to commit.
  4. **P4 · Upload** (30 min): Upload with the visibility the rules ask for. *Check:* Every F7 box below ticked. *Save:* nothing to commit.
- **Done when:**
  - [ ] Video length and format match the ArbiterHacks rules (check §10 first)
  - [ ] Every simulated number on screen is labeled SIMULATED; nothing shows a full phone number
  - [ ] Uploaded with the visibility the rules ask for; link works logged out
- **No Claude Code needed.**

---

### F8 · Write-up and README
- **Owner:** Fiona · **2 h** · **Due Sun Dec 20** · **Needs:** F7
- **Files:** `README.md`; Devpost story (pasted into Devpost by a human)
- **Phases** (save and push at the end of each one, §4.1):
  1. **P1 · README** (1 h): Write `README.md` (Claude Code may draft it from the docs; check every claim). *Check:* Every number has a source or a SIMULATED label. *Save:* `docs(f8): p1 readme`
  2. **P2 · Devpost story** (1 h): Write the story in Devpost. *Check:* Every F8 box below ticked. *Save:* nothing to commit.
- **Done when:**
  - [ ] README: what it is, screenshots, how to run locally, architecture summary, the honest list of what's simulated, credits for every library
  - [ ] Devpost story: problem, how it works, how we built it, challenges, what's next; every number has a source link; survey numbers labeled as an informal survey
  - [ ] The bag-color rule is described as a setting that a real pilot must confirm with CENRO
- **Claude Code may draft README.md** from the four docs; a human edits and checks every claim.

---

### A2 · Test calls
- **Owner:** all · **1.5 h each** · **Sun Dec 13** and **Wed Dec 16**
- **Test call 1 (Dec 13) = swap 1, crew app goes real:** Eiko sets `VITE_USE_MOCKS=false` and logs in as TRUCK1 on a phone with the real PIN; the real route downloads (E2). Jace inserts a refusal for `P2-014` in the SQL editor and the SMS arrives on the team phone (J5). If E5 is already merged, also run T1–T4 below; otherwise T1–T4 move to Dec 14 for M1. Every difference between mock and real results gets a fix owner.
- **Test call 2 (Dec 16) = swap 2, everything goes real:** Fiona sets `VITE_USE_MOCKS=false` and checks every dashboard screen against real data; then run T1–T12 below on real phones. File every failure with an owner and a fix date (no later than Dec 18). From here on, mocks are used only in unit tests.

| # | Case | Expected |
| --- | --- | --- |
| T1 | Crew logs 5 stops offline (2 refused), goes online | 5 checks on server, 2 tags, 2 `oops` SMS on team phones within 60 s |
| T2 | Press I-sync ngayon 3 more times | No new rows, no new SMS |
| T3 | Refusal for a household with no consent | Check saved, no SMS row |
| T4 | Kill the gateway's internet for 5 minutes, then restore | Messages queue, then send; none lost, none doubled |
| T5 | Reply `ayos po` | `ayos_ack`; tag `recheck_due` |
| T6 | Run `npm --prefix scripts run demo:scenario`; on the TRUCK2 route (force toggle if needed) `P5-031` shows RE-CHECK; crew collects it | Tag `resolved`; Overview resolution rate moves |
| T7 | Run `npm --prefix scripts run demo:scenario` again; crew refuses `P5-031` | `recheck_failed` SMS; +2 strike points |
| T8 | Reply `MALI`; coordinator overturns | `mali_ack`, then `dispute_overturned`; strikes for that tag gone |
| T9 | Set `dispute_hours = 1`; reply `MALI` on another tag; wait | Auto-overturned within 2 hours (the job runs hourly at :05); set `dispute_hours` back to 48 |
| T10 | Reply `SALAMAT` | Crew banner count goes up after the next sync |
| T11 | Reply `STOP`, then cause a refusal, then `START` | `stop_ack`; no `oops` SMS while stopped; `start_ack` |
| T12 | Reply `asdf` twice | One `help` reply only |

## 7. Interfaces between us

Agree on these early; change them only by telling the others in the GC.

| Contract | Defined in | Producer → consumer |
| --- | --- | --- |
| RPCs `get_crew_route`, `get_sync_receipts`, `get_crew_thanks`, `set_check_photo` | ARCHITECTURE.md §5.6 | Jace builds the SQL; Eiko writes `crewApi` (real + mock) from the same section |
| `checks` insert payload | ARCHITECTURE.md §4 (`checks`), §8.3 | Eiko → Jace |
| Dexie schema | ARCHITECTURE.md §8.1 | Eiko |
| Views `purok_weekly`, `resolution_weekly`, `risk_scores`; RPC `decide_dispute` | ARCHITECTURE.md §5.5, §5.8 | Jace builds the SQL; Fiona writes `adminApi` (real + mock) from the same sections |
| `CrewApi` and `AdminApi` interfaces, shared types | ARCHITECTURE.md §11.3, `src/lib/types.ts` | Eiko (crew, types), Fiona (admin) |
| `settings` columns | ARCHITECTURE.md §4 | Jace → Fiona (Settings screen), Eiko (cached) |
| SMS wording | PRD.md §7 | Eiko (E10) → Jace |
| Gateway credentials and signing key | password manager | Fiona → Jace |

If anyone needs a section of ARCHITECTURE.md changed (a column, an RPC result), say so in the GC first and change the doc in the same pull request, so the other lane's mock and real code stay in step.

## 8. Cut list (about 8 hours, cut in this order)

| Order | Cut | Saves | What we do instead |
| --- | --- | --- | --- |
| 1 | E7 photo capture | 1.5 h | Disputes show "no photo" |
| 2 | Monthly all-household scoreboard (FR-S11) | 0.5 h | Set `scoreboard_monthly_all = false`; weekly leader + opt-in only |
| 3 | English SMS (FR-S12) | 0.5 h | Every household `fil`; English templates stay in the table untested |
| 4 | Simulation sliders | 1.5 h | Fixed default inputs, still labeled SIMULATED |
| 5 | Households screen (FR-D6) | 1.5 h | Seed script manages households |
| 6 | Sync log polish (E6) | 1 h | Plain list, no styling |
| 7 | Second test call | 1.5 h × 3 | Each person runs their T-cases alone and posts results |

**Triggers:** if M1 is not reached by Mon Dec 14 night, cut 1–3 that night. If the Overview isn't showing live data by the Dec 16 call, cut 4–6. Nothing marked M in PRD.md §8 is ever cut.

## 9. Definition of done (every task)

- [ ] The task card's checklist is ticked
- [ ] `npm run typecheck`, `npm run lint`, `npm test` pass (and the SQL smoke test, for backend tasks)
- [ ] Only the files on the card changed (or the change is explained in the PR)
- [ ] Frontend tasks: works in mock mode before the swap, and in real mode after it
- [ ] Every phase was saved and pushed with the message from the card
- [ ] No secrets, real phone numbers or real resident data in the diff
- [ ] If behavior differs from the docs, the doc was updated by a human in the same PR
- [ ] A human committed it, a teammate reviewed it, and no commit has a Claude co-author trailer (`RULES.md` §3)

## 10. Submission checklist (Fiona leads, all check)

**Confirm on the ArbiterHacks v1 Devpost rules page by Dec 15** (we haven't confirmed these yet, so don't guess):
- [ ] Maximum video length and where it must be hosted
- [ ] Required Devpost fields and whether a public repo or a live demo link is required
- [ ] Judging criteria for Track 2, so the video covers each one
- [ ] Team registration: all three members added to the Devpost project

**By Sun Dec 20:**
- [ ] `npm --prefix scripts run demo:scenario` run; keep-alive workflow green in the last 3 days
- [ ] Live URL works on a phone that has never opened it
- [ ] Video link works logged out
- [ ] Repo: README complete; `.env.example` complete; no secrets in history (`git log -p | grep -iE "service_role|password|PRIVATE"` finds nothing sensitive)
- [ ] Repo visibility set as the rules require (make it public only after the secret check)
- [ ] Every number in the story has a source link; simulated numbers say SIMULATED
- [ ] If judges get dashboard access: a coordinator demo account in the testing-instructions field only; SMS can only reach allowlisted team phones
- [ ] Submitted, and the "Submitted" state checked by a second person

## 11. Demo video storyboard (target 3:00; trim to the rules' limit)

| Time | Scene | On screen | Voice-over idea |
| --- | --- | --- | --- |
| 0:00–0:15 | Hook | A bag left at a gate; text "Bakit hindi kinuha?" | Every week bags get left behind, and no one says why |
| 0:15–0:35 | Problem | Three gaps from PRD §2; cited evidence | Curb feedback works elsewhere; here it's missing |
| 0:35–1:15 | Crew | Phone in airplane mode; swipe 3 stops; one HALO refusal; data on; badge clears | One swipe, works offline |
| 1:15–1:30 | Resident | Keypad phone buzzes with the `oops` SMS | The exact reason, in Filipino, on any phone |
| 1:30–1:50 | Second chance | Reply AYOS → ack; title card "Huwebes (next collection day)"; RE-CHECK badge on `P5-031`; collected → resolved | One reply, one second chance |
| 1:50–2:10 | Fair disputes | Reply MALI → coordinator overturns → apology SMS | Residents can push back |
| 2:10–2:30 | Barangay view | Overview by purok and reason; nudge and scoreboard SMS | Where and why, every week |
| 2:30–2:50 | Scale | Simulation page, clearly SIMULATED; one SIM's cost | What 8 weeks could look like |
| 2:50–3:00 | Close | Name, team, Track 2 | — |

The "next collection day" scene uses the demo scenario (back-dated data). The title card must say it's the next collection day; never imply it happened live the same day.

## 12. Daily routine

- Each evening, one message per person in the GC: **done / next / blocked**, plus the task IDs.
- If blocked for more than 30 minutes, ask in the GC; don't wait for the test call.
- Never paste keys, passwords, PINs or real phone numbers in the GC; use the password manager share.
