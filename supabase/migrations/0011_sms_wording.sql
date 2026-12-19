-- 0011_sms_wording.sql (E10): Filipino wording review of PRD.md §7.2-§7.3.
-- Same upserts as 0005_sms_content.sql, which is frozen now that it is pushed (RULES.md §6).
-- Worst-case lengths (smoke test A8): nudge/fil 137, help/fil 148. The PANGANIB phrase is 25 of 27
-- characters, so oops/fil stays at 160 at worst case.

insert into sms_templates (kind, language, body) values
  -- "hindi pagkuha sa inyo" could read as "not picking you up"
  ('nudge', 'fil', '{brgy}: Paalala, may kolekta bukas. Madalas na dahilan ng hindi pagkuha ng basura ninyo: {reason}. Salamat po!'),
  -- "huminto" alone did not say what stops
  ('help', 'fil', '{brgy}: Mga reply: AYOS (naayos na), MALI (mali ang tala), SALAMAT (magpasalamat sa crew), SCORE (lingguhang score), STOP (itigil ang text).')
on conflict (kind, language) do update set body = excluded.body;

-- Names the items, like the English phrase, instead of a vague "dangerous garbage"
insert into reason_phrases (reason, language, sms_phrase, crew_label) values
  ('PANGANIB', 'fil', 'baterya, bombilya o spray', 'Mapanganib')
on conflict (reason, language) do update
  set sms_phrase = excluded.sms_phrase, crew_label = excluded.crew_label;
