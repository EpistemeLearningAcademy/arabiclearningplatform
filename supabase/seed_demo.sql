-- Tiny demo course so you can try the system end to end. Safe to re-run. Remove later with the cleanup block at the bottom.
-- It is NOT your real curriculum; the real lessons are imported by the admin importer (next step).

insert into public.levels (id, title, sort_order, published, final_assessment_id) values
  ('demo-a1', 'Demo level 1 (Beginner)', 1, true, 'demo-quiz'),
  ('demo-a2', 'Demo level 2 (Intermediate)', 2, true, null)
on conflict (id) do update set title = excluded.title, sort_order = excluded.sort_order, published = excluded.published, final_assessment_id = excluded.final_assessment_id;

delete from public.level_items where level_id in ('demo-a1', 'demo-a2');
insert into public.level_items (level_id, id, position, type, title, mandatory, min_seconds) values
  ('demo-a1', 'demo-les-1', 1, 'lesson', 'Two everyday words', true, 20),
  ('demo-a1', 'demo-les-2', 2, 'lesson', 'Three more words', true, 20),
  ('demo-a2', 'demo-les-3', 1, 'lesson', 'Reading a short phrase', true, 20);

insert into public.lessons (id, published, content) values
('demo-les-1', true, $j${
  "title": {"en": "Two everyday words", "ar": "كَلِمَتَانِ يَوْمِيَّتَانِ"}, "minutes": 3,
  "objectives": [{"en": "Recognise the words for book and door", "ar": "التعرّف إلى كلمتي كتاب وباب"}],
  "explanation": [{"en": "Arabic is read from right to left. Two common nouns are kitāb (book) and bāb (door).", "ar": "تُقرأ العربية من اليمين إلى اليسار. من الأسماء الشائعة: كِتَاب وبَاب."}],
  "examples": [{"ar": "كِتَاب", "tr": "kitāb", "en": "book"}, {"ar": "بَاب", "tr": "bāb", "en": "door"}],
  "practice": [{"id": "p1", "prompt": {"en": "Which word means “door”?"}, "options": ["كِتَاب", "بَاب"], "answer": 1, "explanation": {"en": "بَاب (bāb) means door."}}]
}$j$::jsonb),
('demo-les-2', true, $j${
  "title": {"en": "Three more words", "ar": "ثَلَاثُ كَلِمَاتٍ أُخْرَى"}, "minutes": 3,
  "objectives": [{"en": "Recognise the words for school, boy and girl", "ar": "التعرّف إلى كلمات مدرسة وولد وبنت"}],
  "explanation": [{"en": "Three more nouns: madrasa (school), walad (boy) and bint (girl).", "ar": "ثلاثة أسماء أخرى: مَدْرَسَة، وَلَد، بِنْت."}],
  "examples": [{"ar": "مَدْرَسَة", "tr": "madrasa", "en": "school"}, {"ar": "وَلَد", "tr": "walad", "en": "boy"}, {"ar": "بِنْت", "tr": "bint", "en": "girl"}],
  "practice": [{"id": "p1", "prompt": {"en": "Which word means “girl”?"}, "options": ["وَلَد", "بِنْت", "مَدْرَسَة"], "answer": 1, "explanation": {"en": "بِنْت (bint) means girl."}}]
}$j$::jsonb),
('demo-les-3', true, $j${
  "title": {"en": "Reading a short phrase", "ar": "قِرَاءَةُ عِبَارَةٍ قَصِيرَةٍ"}, "minutes": 3,
  "objectives": [{"en": "Read a two-word phrase", "ar": "قراءة عبارة من كلمتين"}],
  "explanation": [{"en": "Words can be put side by side: بَابُ الْمَدْرَسَةِ means “the door of the school”.", "ar": "تُوضع الكلمات متجاورة: بَابُ الْمَدْرَسَةِ."}],
  "examples": [{"ar": "بَابُ الْمَدْرَسَةِ", "tr": "bābu l-madrasa", "en": "the school door"}],
  "practice": []
}$j$::jsonb)
on conflict (id) do update set content = excluded.content, published = excluded.published, version = public.lessons.version + 1, updated_at = now();

insert into public.assessments (id, title, pass_mark, max_attempts, cooldown_minutes, time_limit_sec, reveal, published, questions) values
('demo-quiz', 'Demo level 1 final quiz', 70, 3, 0, 300, 'after_pass', true, $j$[
  {"id": "q1", "type": "mcq", "marks": 1, "prompt": "What does كِتَاب mean?", "options": [{"id": "a", "text": "book"}, {"id": "b", "text": "door"}, {"id": "c", "text": "school"}]},
  {"id": "q2", "type": "gap", "marks": 1, "prompt": "Write the Arabic word for “door”."},
  {"id": "q3", "type": "truefalse", "marks": 1, "prompt": "مَدْرَسَة means “school”."}
]$j$::jsonb)
on conflict (id) do update set title = excluded.title, pass_mark = excluded.pass_mark, max_attempts = excluded.max_attempts, time_limit_sec = excluded.time_limit_sec, published = excluded.published, questions = excluded.questions;

insert into public.assessment_keys (assessment_id, answers) values
('demo-quiz', $j${
  "q1": {"correct": "a", "explanation": "كِتَاب (kitāb) means book."},
  "q2": {"accepted": ["باب", "بَاب"], "diacritics": "ignore", "explanation": "The word is بَاب (bāb)."},
  "q3": {"correct": true, "explanation": "مَدْرَسَة (madrasa) means school."}
}$j$::jsonb)
on conflict (assessment_id) do update set answers = excluded.answers;

-- demo-a1 ends with its final assessment (demo-quiz), which the system adds automatically after the lessons.

-- ---- cleanup (run this to remove the demo) ----
-- delete from public.levels where id in ('demo-a1','demo-a2');
-- delete from public.lessons where id like 'demo-%';
-- delete from public.assessments where id = 'demo-quiz';
