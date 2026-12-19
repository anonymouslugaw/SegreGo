# PRD.md — SegreGo

> Product requirements for our ArbiterHacks v1 entry (Devpost, Track 2: "Rethinking Waste").
> Team: Jace (backend), Eiko (frontend), Fiona (all-around).
> Deadline: **Monday Dec 21, 1:00 PM Manila time** (Sunday Dec 20, 9:00 PM PST). We plan to submit on Dec 20.
> Product name: **SegreGo** (team vote, Dec 8). In code the name always comes from the constant `APP_NAME`; nobody types it by hand.
> How to build it: `ARCHITECTURE.md`. Who builds what, when: `BUILD_PLAN.md`. How we work with Claude Code: `RULES.md`.

---

## 1. One-line pitch

When the garbage crew leaves a bag behind, SegreGo texts the household the exact reason and gives them one second chance, so the next bag is sorted right.

## 2. Problem

In a Philippine barangay, a collection crew that refuses an unsorted bag usually just leaves it. The household does not learn which rule they broke: mixed wet and dry waste, the wrong bag color, sellable bottles thrown in, hazardous items, or unwrapped broken glass. The same mistake repeats on the next collection day, the bag sits on the street, and the barangay has no record of which puroks keep failing or why.

Three things are missing today:

1. **A specific reason, delivered to the household.** A sticker or a shout from the truck is easy to miss and doesn't say what to fix.
2. **A fair way back.** Households have no way to say "fixed it, please come back" or "that was a mistake".
3. **A record the barangay can act on.** Nobody counts refusals by reason and purok, so education campaigns are guesses.

### Evidence that feedback at the curb works

Cart-tagging programs that tell a household what was wrong with its bin have cut contamination elsewhere. The Recycling Partnership's "Feet on the Street" program in US cities reported drops of 19% to 37% (for example Atlanta and Grand Rapids). Our validation doc lists the sources. **Before the write-up is submitted, re-check each figure against its source and cite it with a link** (see `RULES.md` §7).

What is new here: those programs use paper tags and staff walking routes. SegreGo does it with the crew's own swipe, an SMS any keypad phone can receive, a two-word reply loop (AYOS / MALI) and a second-chance pickup, at the cost of one prepaid SIM.

## 3. Goals and non-goals

### Goals (for the hackathon)

| ID | Goal | How we show it |
| --- | --- | --- |
| G1 | The full loop works on real phones: refusal logged offline → SMS with the reason → AYOS reply → re-check → resolved | Live demo + video, team phones only |
| G2 | Crew logging is fast enough for a moving truck | Collected in under 3 seconds, refused with a reason in under 6 seconds |
| G3 | Nothing is sent twice, even with bad signal | Dedupe keys; demo re-syncs the same checks and shows one SMS |
| G4 | The barangay sees where and why bags are refused | Dashboard by purok and reason, resolution rate |
| G5 | Honest impact story | Simulation mode clearly labeled SIMULATED, with its assumptions on screen |

### Non-goals (we will not build these)

- Fines, penalties or ordinance enforcement inside the app. Strike points are information for the barangay; the app never fines anyone.
- A resident app or resident login. Residents only use SMS.
- GPS tracking of trucks or crews.
- Payments, junk-shop marketplace, MRF inventory.
- Multiple barangays in the UI (the data model supports it; the UI shows one).
- Real resident data. The demo barangay is fictional and the only phone numbers are the team's.
- Languages other than Filipino and English for SMS (Kapampangan is a stretch idea, not in scope).

## 4. Users

| User | Who they are | Device | What they need |
| --- | --- | --- | --- |
| **Crew member** ("Kuya Rodel") | Truck helper who checks bags at each stop | Cheap Android phone, often no signal, gloves on | Log a stop in one swipe; pick a reason with one tap; never lose data offline |
| **Resident** ("Aling Nena") | Household member who puts out the garbage | Any phone, often a keypad phone | Know exactly what was wrong and when the truck returns; a simple way to say "fixed" or "that's wrong" |
| **Barangay coordinator** (e.g. the kagawad for environment or a barangay staff member) | Runs collection and decides disputes | Laptop or phone browser | See problem puroks and reasons; decide disputes within 48 hours; manage households and consent |
| **Purok leader** | Volunteer leader of one purok | Any phone | A weekly score for their purok to share with neighbors |
| **Judge** | Hackathon judge | Laptop | See it work end to end in minutes; trust the numbers |

## 5. Core loop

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

## 6. Business rules

All numbers below are **settings** (table `settings`), editable on the dashboard. Values shown are defaults. Rules marked ⚑ are waiting for the team vote (task A1); build them with the default and change only the setting if the vote differs.

### 6.1 Checks

- BR-1. A **check** is one crew decision at one stop: `collected`, or `refused` with exactly one reason.
- BR-2. Each check gets its ID on the phone (`crypto.randomUUID()`), so syncing the same check twice never creates a second check, tag, strike or SMS.
- BR-3. The server, not the phone, decides whether a check is a **re-check** (the household has a tag in `recheck_due` and this is its next pass or later).
- BR-4. Dates are Manila dates (Asia/Manila), whatever time zone the phone is in.

### 6.2 Oops tags

- BR-5. A refused first-pass check opens one **oops tag** and adds `refusal_strike_points` (default **1**). A failed re-check does not open a second tag.
- BR-6. The tag's **next pass** is the next collection day of the route after the refusal date.
- BR-7. Tag states and transitions:

| From | Event | To | Side effects |
| --- | --- | --- | --- |
| (none) | First-pass refusal | `awaiting_reply` | +1 strike point; `oops` SMS |
| `awaiting_reply` | AYOS, second chance available | `recheck_due` | `ayos_ack` SMS |
| `awaiting_reply` | AYOS, second chance used up | `awaiting_reply` | `ayos_denied` SMS |
| `awaiting_reply` or `recheck_due` | MALI (first time for this tag) | `disputed` | dispute opened, `mali_ack` SMS |
| `awaiting_reply` | Next pass: collected | `resolved` | — |
| `awaiting_reply` | Next pass: refused | `expired` | the new refusal opens a new tag (BR-5) |
| `recheck_due` | Next pass: collected | `resolved` | — |
| `recheck_due` | Next pass: refused | `recheck_failed` | +`failed_recheck_strike_points` (default **2**); `recheck_failed` SMS |
| `disputed` | Coordinator upholds | back to `awaiting_reply` (or `recheck_due` if AYOS was accepted before) | `dispute_upheld` SMS |
| `disputed` | Coordinator overturns | `overturned` | all strike points of this tag removed; `dispute_overturned` SMS |
| `disputed` | Not decided within `dispute_hours` | per `dispute_timeout_action` ⚑ (default **overturn**) | same as the chosen decision, marked auto-decided |
| `awaiting_reply` or `recheck_due` | No pass within 7 days after `next_pass_date` | `expired` | — |

- BR-8. AYOS or MALI applies to the household's **most recent open tag**.
- BR-9. AYOS while a tag is `recheck_due` or `disputed` changes nothing and sends nothing.
- BR-10. MALI works once per tag. A second MALI, or a MALI after the dispute was decided, changes nothing and sends nothing.

### 6.3 Second chances ⚑

- BR-11. A household gets `second_chances_per_month` accepted AYOS replies per calendar month (Manila), default **1**. The count is "tags with an accepted AYOS this month".
- BR-12. When the allowance is used up, AYOS gets `ayos_denied` and the next pass is treated as a normal pass.

### 6.4 Strike points

- BR-13. Strike points are a ledger (`strikes`), so an overturned dispute removes exactly the points of that tag.
- BR-14. Strike points are shown to coordinators only (Households screen, "this month"). They are not sent by SMS and never trigger anything automatically.

### 6.5 Disputes (MALI)

- BR-15. A dispute is due `dispute_hours` after it opens (default **48**).
- BR-16. The coordinator sees the reason, the crew, the date, the reply time and the photo if there is one, and picks **Uphold** or **Overturn** with an optional note.
- BR-17. When the window passes, a job runs hourly and applies `dispute_timeout_action`: `overturn` (default ⚑ — the household gets the benefit of the doubt), `uphold`, or `none` (stays pending).

### 6.6 Risk score and nudges

- BR-18. Every household has a risk score from its first-pass refusals in the last 8 weeks, excluding overturned tags:

  `score = 0.5 × min(refusals_8w / 4, 1) + 0.3 × e^(−days_since_last / 14) + 0.2 × [last two refusals had the same reason]`

  The score is between 0 and 1. A household with no refusals scores 0.
- BR-19. Every evening at **7:00 PM Manila**, for each route collecting **tomorrow**, the top `nudge_top_share` of its households by score (default **10%**, rounded up) with score ≥ `nudge_min_score` (default **0.3**) get one `nudge` SMS naming their most frequent reason.
- BR-20. A household gets at most one nudge per `nudge_cooldown_days` (default **7**).
- BR-21. The dashboard explains every score in one line, for example "3 refusals in 8 weeks · last 4 days ago · same mistake twice · usually HALO".

### 6.7 Purok scoreboard

- BR-22. The purok score for a week (Monday to Sunday) is `100 − first-pass refusal rate` in percent, rounded. The change ("delta") compares with the previous week in percentage points. Puroks with no checks that week are skipped. The score is rounded once from the week's counts. The delta is this week's whole-number score minus last week's, or +0 if last week had no checks.
- BR-23. Every **Sunday at 6:00 PM Manila**: send the `scoreboard` SMS to each purok leader with a phone, and to households that opted in with SCORE. A household whose phone is its purok leader's number gets only the leader text. No leader text goes to a number whose household replied STOP. A leader whose number belongs to no household can't stop the texts with STOP; the coordinator removes the leader phone.
- BR-24. On the **first Sunday of the month** (day 1–7), also send it to every household with consent, if `scoreboard_monthly_all` is on (default **on**).

### 6.8 Consent, opt-out and quiet hours

- BR-25. A household receives SMS only if it has a phone number and `consent_at` is set. The coordinator records consent and its source (for example "paper form") when adding the household. Replying to a text is not consent.
- BR-26. STOP sets `sms_opt_out`; after the `stop_ack` reply, nothing else is sent until START.
- BR-27. Texts from numbers that don't belong to any household get no reply.
- BR-28. **Quiet hours 9:00 PM to 7:00 AM Manila.** Only direct replies to a text the resident just sent (`ayos_ack`, `ayos_denied`, `mali_ack`, `help`, `stop_ack`, `start_ack`, `score_ack`) go out during quiet hours. Everything else waits until 7:00 AM.
- BR-29. **Allowlist during the hackathon.** The send worker only sends to the numbers in `SMS_ALLOWLIST` (the team's phones). Every other number is marked `blocked_allowlist` and nothing is sent. `SMS_LIVE_MODE` stays `false` for the whole hackathon.

### 6.9 Thanks (SALAMAT)

- BR-30. SALAMAT credits the crew that most recently checked that household. The crew app shows "N salamat ngayong linggo" (last 7 days). No SMS reply is sent.

### 6.10 Bag colors ⚑

- BR-31. The bag rule is a per-barangay setting. Demo default: **black = wet (nabubulok), white = dry (di-nabubulok)**, the CENRO rule the team picked. We found posts that disagree, so the write-up must say this is a setting, and a real pilot must confirm the rule with the city's CENRO.

## 7. SMS content

### 7.1 Keywords (residents reply)

The first word of the reply counts, any letter case, punctuation ignored ("ayos po" and "Ayos!" both count as AYOS).

| Keyword | Meaning | Reply |
| --- | --- | --- |
| AYOS | "I fixed it, please come back" | `ayos_ack` or `ayos_denied` |
| MALI | "Your record is wrong" | `mali_ack` |
| SALAMAT | Thank the crew | none |
| SCORE | Get the weekly purok score | `score_ack` |
| STOP | Stop all texts | `stop_ack` |
| START | Turn texts back on | `start_ack` |
| anything else | — | `help` (at most once per household per day) |
| AYOS or MALI with no open tag | — | `help` (same limit) |

### 7.2 Refusal reasons

| Code | Crew label (Filipino) | Meaning | Icon (lucide) | Chip color | `sms_phrase` Filipino | `sms_phrase` English |
| --- | --- | --- | --- | --- | --- | --- |
| HALO | Halo-halo | Wet and dry mixed | `Shuffle` | amber `#B45309` | halo ang basa at tuyo | wet and dry mixed in one bag |
| KULAY | Maling supot | Wrong bag color for the content | `Palette` | violet `#6D28D9` | mali ang kulay ng supot | wrong bag color |
| BENTA | May mabebenta | Sellable bottles or cans thrown in | `Recycle` | green `#047857` | may mabebentang bote o lata | sellable bottles or cans |
| PANGANIB | Mapanganib | Batteries, bulbs, spray cans | `TriangleAlert` | red `#B91C1C` | baterya, bombilya o spray | batteries, bulbs or sprays |
| MATULIS | Bubog / matulis | Unwrapped glass or sharp objects | `Scissors` | slate `#334155` | may bubog na walang balot | unwrapped glass or sharps |

- The KULAY chip also shows the barangay's bag rule ("Basa: itim · Tuyo: puti").
- Phrase limits: Filipino ≤ 27 characters, English ≤ 28 (enforced by a database check). These limits keep the longest SMS at 160.
- Chip text is white on the chip color; every chip has icon + color + word, never color alone.

### 7.3 SMS templates (26 rows, loaded verbatim into `sms_templates`)

Placeholders: `{brgy}` barangay signature (≤ 14 characters, e.g. `Brgy Maliwanag`), `{reason}` reason phrase from §7.2 in the household's language, `{day}` weekday name in that language (Lunes…Linggo / Monday…Sunday), `{hours}` dispute window, `{purok}` and `{top}` purok names (≤ 12 characters), `{rate}` and `{top_rate}` scores 0–100, `{delta}` change with sign (`+5`, `-3`, `+0`).

| Kind | Lang | Template | Max length |
| --- | --- | --- | --- |
| oops | fil | `{brgy}: Hindi nakolekta ang basura ninyo ngayon. Dahilan: {reason}. Babalikan sa {day}. Reply AYOS kapag naayos, MALI kung mali.` | 160 |
| oops | en | `{brgy}: Your garbage was not collected today. Reason: {reason}. Next pass {day}. Reply AYOS when fixed, MALI if this is wrong.` | 158 |
| ayos_ack | fil | `{brgy}: Salamat! Naitala ang AYOS ninyo. Babalikan at titingnan ulit ang basura sa {day}.` | 102 |
| ayos_ack | en | `{brgy}: Thanks! Your AYOS is recorded. The crew will come back and check again on {day}.` | 100 |
| ayos_denied | fil | `{brgy}: Nagamit na ang second chance ninyo ngayong buwan. Kukunin ang basura sa susunod na regular na kolekta, {day}.` | 130 |
| ayos_denied | en | `{brgy}: You already used this month's second chance. Your garbage will be checked on the next regular pass, {day}.` | 126 |
| mali_ack | fil | `{brgy}: Natanggap ang MALI ninyo. Susuriin ito ng barangay sa loob ng {hours} oras at ite-text namin ang desisyon.` | 118 |
| mali_ack | en | `{brgy}: We got your MALI reply. The barangay will review it within {hours} hours and text you the decision.` | 111 |
| dispute_upheld | fil | `{brgy}: Sinuri ang MALI ninyo at tama ang tala: {reason}. Pakiayos bago ang susunod na kolekta, {day}.` | 134 |
| dispute_upheld | en | `{brgy}: We reviewed your MALI reply and the record stands: {reason}. Please fix it before the next pass, {day}.` | 143 |
| dispute_overturned | fil | `{brgy}: Paumanhin, nagkamali kami. Inalis na ang strike at kukunin ang basura ninyo sa {day}.` | 106 |
| dispute_overturned | en | `{brgy}: Sorry, we got it wrong. The strike is removed and your garbage will be picked up on {day}.` | 110 |
| recheck_failed | fil | `{brgy}: Hindi pa rin nakolekta sa re-check. Dahilan: {reason}. Susunod na regular na kolekta: {day}.` | 132 |
| recheck_failed | en | `{brgy}: Still not collected on the re-check. Reason: {reason}. Next regular pass: {day}.` | 120 |
| nudge | fil | `{brgy}: Paalala, may kolekta bukas. Madalas na dahilan ng hindi pagkuha ng basura ninyo: {reason}. Salamat po!` | 137 |
| nudge | en | `{brgy}: Reminder: collection is tomorrow. The usual reason your garbage was left: {reason}. Thank you!` | 130 |
| scoreboard | fil | `{brgy}: Purok {purok} {rate}% maayos ngayong linggo ({delta} pts). Nangunguna: Purok {top} {top_rate}%. Reply STOP para huminto.` | 135 |
| scoreboard | en | `{brgy}: Purok {purok} {rate}% sorted right this week ({delta} pts). Top: Purok {top} {top_rate}%. Reply STOP to opt out.` | 127 |
| help | fil | `{brgy}: Mga reply: AYOS (naayos na), MALI (mali ang tala), SALAMAT (magpasalamat sa crew), SCORE (lingguhang score), STOP (itigil ang text).` | 148 |
| help | en | `{brgy}: Replies: AYOS (fixed it), MALI (record is wrong), SALAMAT (thank the crew), SCORE (weekly score), STOP (no more texts).` | 135 |
| stop_ack | fil | `{brgy}: Hindi na kayo makakatanggap ng text mula sa amin. Reply START para bumalik.` | 91 |
| stop_ack | en | `{brgy}: You will no longer get texts from us. Reply START to turn them back on.` | 87 |
| start_ack | fil | `{brgy}: Naka-on na ulit ang mga text. Reply STOP anumang oras para huminto.` | 83 |
| start_ack | en | `{brgy}: Texts are back on. Reply STOP anytime to turn them off.` | 71 |
| score_ack | fil | `{brgy}: Salamat! Ite-text namin ang score ng purok ninyo tuwing Linggo ng gabi. Reply STOP para huminto.` | 112 |
| score_ack | en | `{brgy}: Thanks! We will text your purok's score every Sunday evening. Reply STOP to turn off all texts.` | 111 |

"Max length" is measured with the longest allowed value of every placeholder. Purok leaders always get the Filipino scoreboard.

### 7.4 SMS rules

- SMS-1. Every SMS is at most **160 characters** after filling placeholders. `oops`/fil is exactly 160 at worst case: do not lengthen it.
- SMS-2. Only GSM-7 characters: plain letters, digits, space and `. , : ; ! ? ' ( ) % + / @ & # * = < > -` (plus ñ/Ñ). No curly quotes, em dashes, emoji or accented vowels; one of those makes the phone split the message at 70 characters. The database rejects them.
- SMS-3. Every SMS has a unique dedupe key; the same event never produces two SMS:

| Kind | Dedupe key |
| --- | --- |
| oops | `oops:{check_id}` |
| recheck_failed | `recheck_failed:{check_id}` |
| ayos_ack / ayos_denied / mali_ack | `ayos_ack:{oops_id}` / `ayos_denied:{oops_id}` / `mali_ack:{oops_id}` |
| dispute_upheld / dispute_overturned | `dispute_upheld:{dispute_id}` / `dispute_overturned:{dispute_id}` |
| nudge | `nudge:{household_id}:{collection_date}` |
| scoreboard | `scoreboard:{household_id}:{week_start}` or `scoreboard:leader:{purok_id}:{week_start}` |
| help | `help:{household_id}:{manila_date}` |
| stop_ack / start_ack / score_ack | `stop_ack:{inbound_id}` / `start_ack:{inbound_id}` / `score_ack:{inbound_id}` |

- SMS-4. Wording changes go through the `sms_templates` table (first loaded by migration `0005_sms_content.sql`; later fixes are new migrations), never hard-coded strings. A Filipino speaker on the team approves every Filipino template (task E10).

## 8. Functional requirements

Priority: **M** = must (demo breaks without it), **S** = should, **C** = could (cut first). The cut order is in `BUILD_PLAN.md` §8.

### 8.1 Crew app (installable PWA, Filipino UI)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-C1 | Log in with crew code (e.g. `TRUCK1`) and a 6-digit PIN on a numeric keypad; stay logged in on that phone | M |
| FR-C2 | Download today's route (household label, address hint, purok, re-check flag and earlier reason) — no phone numbers ever reach the crew phone | M |
| FR-C3 | Works with no signal after the route is downloaded: logging, list, sync queue | M |
| FR-C4 | Swipe right or tap **Nakolekta** = collected (target < 3 s per stop) | M |
| FR-C5 | Swipe left or tap **Hindi** = refused → reason sheet with one-tap reasons from §7.2 (target < 6 s) | M |
| FR-C6 | Re-check stops show a **RE-CHECK** badge and the earlier reason | M |
| FR-C7 | Sync automatically when online (start, reconnect, every 30 s) and on **I-sync ngayon**; badge shows how many checks wait | M |
| FR-C8 | Undo the last log within 10 seconds, only if it hasn't synced | S |
| FR-C9 | Sync log screen: queued, synced, server receipts ("SMS naka-queue, isang beses lang"), errors | S |
| FR-C10 | Optional photo for a refusal, compressed to about 100 KB, uploaded with the check | C |
| FR-C11 | Banner with SALAMAT count for the last 7 days | S |
| FR-C12 | Bag rule banner from settings | S |

### 8.2 SMS loop (server)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-S1 | First-pass refusal → oops tag + strike + one `oops` SMS (BR-5, SMS-3) | M |
| FR-S2 | Send worker: allowlist, quiet hours, retries (max 5 attempts), pacing 1.5 s, no double sends | M |
| FR-S3 | Inbound webhook verifies the gateway signature, stores the text once, and handles keywords per §7.1 | M |
| FR-S4 | AYOS → re-check flow with monthly allowance (BR-11, BR-12) | M |
| FR-S5 | Re-check result closes the tag (BR-7) | M |
| FR-S6 | MALI → dispute + auto-decision after the window (BR-15–BR-17) | M |
| FR-S7 | Delivery status from `sms:sent`, `sms:delivered`, `sms:failed` webhooks | S |
| FR-S8 | STOP / START / SCORE handling | M |
| FR-S9 | Nightly nudges (BR-19, BR-20) | S |
| FR-S10 | Weekly scoreboard (BR-22, BR-23) | S |
| FR-S11 | Monthly all-household scoreboard (BR-24) | C |
| FR-S12 | English SMS for households set to English | C |
| FR-S13 | SALAMAT credit (BR-30) | S |

### 8.3 Barangay dashboard (English UI)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-D1 | Coordinator login (email + password) | M |
| FR-D2 | Overview: resolution rate, refusal rate by purok per week, refusals by reason, open disputes, SMS sent/delivered, households that can't get SMS | M |
| FR-D3 | Dispute queue: oldest due first, countdown, photo, Uphold / Overturn with note | M |
| FR-D4 | Settings screen for every value in §6 | S |
| FR-D5 | SMS log (outgoing and incoming, masked numbers) | S |
| FR-D6 | Households: search, add, edit, consent with source, risk score with explanation | C (seed covers the demo) |
| FR-D7 | Simulation page: 8-week what-if with sliders, labeled SIMULATED | S (sliders are C) |
| FR-D8 | Printable weekly summary | C |

## 9. Screens and UX requirements

- Crew app language: **Filipino** (strings in `src/crew/strings.ts`). Dashboard: **English**.
- Crew screens (details in `ARCHITECTURE.md` §8.5): Login, Today (list + swipe + reason sheet), Sync log.
- Dashboard screens (details in `ARCHITECTURE.md` §10): Overview, Disputes, Households, SMS log, Settings, Simulation, Print.
- Crew UI rules: tap targets ≥ 56 px; body text ≥ 18 px; high contrast; usable one-handed with gloves; every reason has icon + color + word; works in bright sunlight (no light-gray text).
- Phone numbers on the dashboard are always masked (`+63 9** *** 1234`). No screen shows a full number.
- Every simulated number carries the label **SIMULATED**. Every chart from the database says **Live data · demo barangay (fictional)**, because all activity comes from our own test runs.
- Empty states say what to do next ("Walang ruta ngayon. Kolekta tuwing: Lunes, Huwebes").
- Errors are shown in plain words, never swallowed. Sync errors stay in the Sync log.

### Crew UI strings (Filipino, with English meaning)

| Key | Filipino | English |
| --- | --- | --- |
| login.title | Mag-login | Log in |
| login.code | Code ng truck | Truck code |
| login.pin | PIN | PIN |
| login.submit | Pasok | Enter |
| login.wrongPin | Mali ang PIN | Wrong PIN |
| login.offline | Kailangan ng signal para mag-login | You need signal to log in |
| logout | Mag-logout | Log out |
| today.collected | Nakolekta | Collected |
| today.refused | Hindi | Not collected |
| today.recheck | RE-CHECK | Re-check |
| today.pending | {n} naghihintay ipadala | {n} waiting to send |
| today.allSynced | Lahat naipadala na | Everything sent |
| today.thanks | {n} salamat ngayong linggo | {n} thank-yous this week |
| today.bagRule | Basa: {wet} · Tuyo: {dry} | Wet: {wet} · Dry: {dry} |
| today.noRoute | Walang ruta ngayon | No route today |
| today.staleRoute | I-download muna ang ruta habang may signal | Download the route while you have signal |
| today.undo | I-undo | Undo |
| today.showMore | Ipakita pa | Show more |
| today.collectionDays | Kolekta tuwing: {days} | Collection days: {days} |
| reason.title | Bakit hindi nakolekta? | Why not collected? |
| reason.photo | Kunan ng litrato | Take a photo |
| reason.photoNote | Litrato ng basura lang po | Photo of the garbage only, please |
| reason.save | I-save | Save |
| reason.cancel | Kanselahin | Cancel |
| sync.now | I-sync ngayon | Sync now |
| sync.receipt | Naka-sync • {reason} • SMS naka-queue (isang beses lang) | Synced • {reason} • SMS queued (once only) |
| sync.error | Hindi naipadala: {message}. Susubukan ulit. | Not sent: {message}. Will retry. |
| auth.relogin | Mag-login ulit | Log in again |
| colors.black / white / green | itim / puti / berde | black / white / green |

Bag colors in `today.bagRule` come from settings (`wet_bag_color`, `dry_bag_color`) through `colors.*`.

## 10. Success metrics

| Metric | Definition | Where it shows |
| --- | --- | --- |
| **Resolution rate** (primary) | Of tags closed this week (`resolved` + `recheck_failed` + `expired`), the share `resolved`. Overturned tags don't count. | Overview, `resolution_weekly` view |
| First-pass refusal rate | Refused first-pass checks ÷ first-pass checks, per purok per week | Overview, scoreboard |
| Reply rate | Tags with an AYOS or MALI ÷ tags with an `oops` SMS sent | Overview (S) |
| Dispute overturn rate | Overturned ÷ decided disputes (a high rate means crew training is needed) | Disputes |
| SMS delivery | Delivered ÷ sent to gateway | SMS log |
| Crew speed | Seconds per stop in the field test (stopwatch, task E9) | Write-up |

Demo targets: the full loop completes on team phones; collected < 3 s and refused < 6 s per stop in the field test; first SMS arrives within 60 s of sync; no duplicate SMS after three forced re-syncs.

## 11. Non-functional requirements

| Area | Requirement |
| --- | --- |
| Offline | Crew app works for a whole route with no signal once the route is downloaded; nothing is lost if the app is closed |
| Performance | Crew route loads in < 3 s on a mid-range Android phone over 3G-class data; crew bundle stays small because admin code is lazy-loaded |
| Reliability | Every write is idempotent (check IDs, dedupe keys, unique gateway and inbound IDs); webhooks may be retried for days and still change nothing twice |
| Security | Row-level security on every table; crew accounts can't read phone numbers; service-role key only in Supabase and local `.env.local`; webhook HMAC check; secrets never committed |
| Privacy | Built for the Data Privacy Act of 2012 (RA 10173): consent before any SMS, opt-out by STOP, masked numbers, photos deleted after 30 days, no real resident data during the hackathon |
| Cost | Free tiers (Supabase, Vercel, GitHub) + one prepaid SIM. Reference cost for scale talk: about ₱0.56 per SMS through a paid SMS API |
| Availability | Supabase free projects pause after a week of low activity; a GitHub Action pings the database every 3 days through judging |
| Accessibility | Crew UI per §9; dashboard keyboard-usable with visible focus and labeled form fields |
| Browser support | Crew: Chrome on Android 8+. Dashboard: current Chrome, Edge, Firefox, Safari |
| Gateway phone | Android 5.0+ with internet; kept charging, battery optimization off for the gateway app |

## 12. Demo data (fictional)

- **Barangay Maliwanag** (fictional), SMS signature `Brgy Maliwanag`, 6 puroks, **1,200 households** (200 per purok), labels `P1-001` … `P6-200`.
- **TRUCK1**: Puroks 1–3, Monday and Thursday. **TRUCK2**: Puroks 4–6, Tuesday and Friday.
- Exactly three households have phone numbers, all belonging to team members, with consent: `P2-014`, `P5-031`, `P1-007`.
- Simulation mode shows what the whole barangay could look like over 8 weeks; it never mixes into live numbers.

## 13. Open decisions (team, task A1, due Tue Dec 8)

| Decision | Default we build with | Where it lives |
| --- | --- | --- |
| Product name | **SegreGo** (decided Dec 8) | `APP_NAME` in `src/config.ts`, read from `VITE_APP_NAME` |
| Second chances per month | 1 | `settings.second_chances_per_month` |
| Strike points (refusal / failed re-check) | 1 / 2 | `settings` |
| Dispute window and timeout action | 48 h, overturn | `settings` |
| Bag rule | black = wet, white = dry | `settings` |

None of these block coding: build with the defaults, change the setting after the vote.

## 14. Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Gateway phone sleeps or loses signal | SMS stuck | Battery optimization off, charger, Wi-Fi; outbox retries; demo shows queue draining |
| Carrier flags the SIM for bulk sending | SMS blocked | Allowlist keeps volume tiny; pacing 1.5 s |
| Supabase project paused during judging | Demo dead | Keep-alive Action + check on Dec 20 |
| Webhook signature format differs from our guess | Inbound fails | Test on Dec 13 with the real gateway; log the received header on failure |
| Judges doubt the impact numbers | Credibility | Real evidence cited with links; simulation labeled with assumptions |
| Team time (1–2 h/day each) | Missed features | Cut list in `BUILD_PLAN.md` §8, feature freeze Dec 17 |

## 15. Glossary

| Term | Meaning |
| --- | --- |
| Barangay | Smallest unit of local government in the Philippines |
| Purok | A zone within a barangay, usually with a volunteer leader |
| CENRO | City Environment and Natural Resources Office |
| Pass | One visit of the truck to a household on a collection day |
| Check | The crew's decision at one stop (collected / refused + reason) |
| Oops tag | The record opened by a first-pass refusal |
| Re-check | The next pass after an accepted AYOS |
| Second chance | An accepted AYOS (limited per month) |
| AYOS | "Fixed" — resident asks for a re-check |
| MALI | "Wrong" — resident disputes the refusal |
| SALAMAT | "Thank you" — resident thanks the crew |
| Strike points | Ledger of refusals for the barangay's own follow-up; no automatic penalty |
