-- 0005_sms_content.sql (J4): SMS wording, copied verbatim from PRD.md §7.3 (sms_templates, 26 rows)
-- and §7.2 (reason_phrases, 10 rows). ARCHITECTURE.md §7. Frozen once pushed (RULES.md §6):
-- a later wording fix is a new migration with the same upsert.

insert into sms_templates (kind, language, body) values
  ('oops', 'fil', '{brgy}: Hindi nakolekta ang basura ninyo ngayon. Dahilan: {reason}. Babalikan sa {day}. Reply AYOS kapag naayos, MALI kung mali.'),
  ('oops', 'en', '{brgy}: Your garbage was not collected today. Reason: {reason}. Next pass {day}. Reply AYOS when fixed, MALI if this is wrong.'),
  ('ayos_ack', 'fil', '{brgy}: Salamat! Naitala ang AYOS ninyo. Babalikan at titingnan ulit ang basura sa {day}.'),
  ('ayos_ack', 'en', '{brgy}: Thanks! Your AYOS is recorded. The crew will come back and check again on {day}.'),
  ('ayos_denied', 'fil', '{brgy}: Nagamit na ang second chance ninyo ngayong buwan. Kukunin ang basura sa susunod na regular na kolekta, {day}.'),
  ('ayos_denied', 'en', '{brgy}: You already used this month''s second chance. Your garbage will be checked on the next regular pass, {day}.'),
  ('mali_ack', 'fil', '{brgy}: Natanggap ang MALI ninyo. Susuriin ito ng barangay sa loob ng {hours} oras at ite-text namin ang desisyon.'),
  ('mali_ack', 'en', '{brgy}: We got your MALI reply. The barangay will review it within {hours} hours and text you the decision.'),
  ('dispute_upheld', 'fil', '{brgy}: Sinuri ang MALI ninyo at tama ang tala: {reason}. Pakiayos bago ang susunod na kolekta, {day}.'),
  ('dispute_upheld', 'en', '{brgy}: We reviewed your MALI reply and the record stands: {reason}. Please fix it before the next pass, {day}.'),
  ('dispute_overturned', 'fil', '{brgy}: Paumanhin, nagkamali kami. Inalis na ang strike at kukunin ang basura ninyo sa {day}.'),
  ('dispute_overturned', 'en', '{brgy}: Sorry, we got it wrong. The strike is removed and your garbage will be picked up on {day}.'),
  ('recheck_failed', 'fil', '{brgy}: Hindi pa rin nakolekta sa re-check. Dahilan: {reason}. Susunod na regular na kolekta: {day}.'),
  ('recheck_failed', 'en', '{brgy}: Still not collected on the re-check. Reason: {reason}. Next regular pass: {day}.'),
  ('nudge', 'fil', '{brgy}: Paalala, may kolekta bukas. Madalas na dahilan ng hindi pagkuha sa inyo: {reason}. Salamat po!'),
  ('nudge', 'en', '{brgy}: Reminder: collection is tomorrow. The usual reason your garbage was left: {reason}. Thank you!'),
  ('scoreboard', 'fil', '{brgy}: Purok {purok} {rate}% maayos ngayong linggo ({delta} pts). Nangunguna: Purok {top} {top_rate}%. Reply STOP para huminto.'),
  ('scoreboard', 'en', '{brgy}: Purok {purok} {rate}% sorted right this week ({delta} pts). Top: Purok {top} {top_rate}%. Reply STOP to opt out.'),
  ('help', 'fil', '{brgy}: Mga reply: AYOS (naayos na), MALI (mali ang tala), SALAMAT (pasalamat sa crew), SCORE (lingguhang score), STOP (huminto).'),
  ('help', 'en', '{brgy}: Replies: AYOS (fixed it), MALI (record is wrong), SALAMAT (thank the crew), SCORE (weekly score), STOP (no more texts).'),
  ('stop_ack', 'fil', '{brgy}: Hindi na kayo makakatanggap ng text mula sa amin. Reply START para bumalik.'),
  ('stop_ack', 'en', '{brgy}: You will no longer get texts from us. Reply START to turn them back on.'),
  ('start_ack', 'fil', '{brgy}: Naka-on na ulit ang mga text. Reply STOP anumang oras para huminto.'),
  ('start_ack', 'en', '{brgy}: Texts are back on. Reply STOP anytime to turn them off.'),
  ('score_ack', 'fil', '{brgy}: Salamat! Ite-text namin ang score ng purok ninyo tuwing Linggo ng gabi. Reply STOP para huminto.'),
  ('score_ack', 'en', '{brgy}: Thanks! We will text your purok''s score every Sunday evening. Reply STOP to turn off all texts.')
on conflict (kind, language) do update set body = excluded.body;

-- crew_label is the Filipino label for both languages: the crew app is Filipino only.
insert into reason_phrases (reason, language, sms_phrase, crew_label) values
  ('HALO', 'fil', 'halo ang basa at tuyo', 'Halo-halo'),
  ('HALO', 'en', 'wet and dry mixed in one bag', 'Halo-halo'),
  ('KULAY', 'fil', 'mali ang kulay ng supot', 'Maling supot'),
  ('KULAY', 'en', 'wrong bag color', 'Maling supot'),
  ('BENTA', 'fil', 'may mabebentang bote o lata', 'May mabebenta'),
  ('BENTA', 'en', 'sellable bottles or cans', 'May mabebenta'),
  ('PANGANIB', 'fil', 'may mapanganib na basura', 'Mapanganib'),
  ('PANGANIB', 'en', 'batteries, bulbs or sprays', 'Mapanganib'),
  ('MATULIS', 'fil', 'may bubog na walang balot', 'Bubog / matulis'),
  ('MATULIS', 'en', 'unwrapped glass or sharps', 'Bubog / matulis')
on conflict (reason, language) do update
  set sms_phrase = excluded.sms_phrase, crew_label = excluded.crew_label;
