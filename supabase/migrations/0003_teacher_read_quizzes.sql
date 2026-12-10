-- Lets teachers READ quiz questions so they can see what a learner was asked when marking written and speaking answers.
-- Questions contain no answers (those are in assessment_keys, which stays admin / content editor only). Teachers still cannot edit quizzes.
drop policy if exists assessments_teacher_read on public.assessments;
create policy assessments_teacher_read on public.assessments for select to authenticated using (public.is_staff(array['teacher']));
