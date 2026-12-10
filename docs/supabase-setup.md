# Supabase back end for Kalimati: setup (about 20 minutes, works from a phone)

What it does: student accounts, saved progress that follows the learner to any device, lessons locked in order, quizzes marked on the server, and access you control.
What stays the same: the app is still a static site on GitHub Pages. Nothing here changes how it looks yet (the screens come in the next step).

## 1. Create the project
1. supabase.com > New project (use a NEW project, separate from the main ELA one). Choose a region close to your learners.
2. Project settings > API: note the **Project URL** and the **anon (public) key**. The anon key may go in the app. **Never put the service_role key in the app or in GitHub.**

## 2. Create the tables and security
1. SQL Editor > New query. Paste all of `supabase/migrations/0001_arabic_lms.sql` > Run. It is safe to run twice.
2. Then paste `supabase/migrations/0002_profile_email.sql` > Run (adds learner emails to profiles so the admin screens can show who is who).
3. (Optional, for testing) paste `supabase/seed_demo.sql` > Run. It creates a 2-level demo course with a quiz.

## 3. Sign-up and login settings
Authentication > URL configuration:
- Site URL: `https://epistemelearningacademy.github.io/arabiclearningplatform/`
- Redirect URLs: the same address, and `http://localhost:8000` if you test on a computer.
Authentication > Providers > Email: leave on. Turn "Confirm email" on if you want learners to verify their email.

## 4. Make yourself the administrator
Sign up once (the app's login screen comes in the next step; until then create the user in Authentication > Users > Add user).
Then in SQL Editor:
```sql
update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR-EMAIL');
```
Other roles: `teacher` (reads progress, marks writing), `content_editor` (edits lessons and quizzes), `student` (default for everyone who signs up).
Roles can only be changed here or by an admin. A learner cannot change their own role.

## 5. Switch Arabic learning on and choose who gets in
```sql
-- everybody who signs up:
update public.app_settings set value = '{"enabled": true, "mode": "free"}' where key = 'arabic';
-- only people you approve (default mode):
update public.app_settings set value = '{"enabled": true, "mode": "restricted"}' where key = 'arabic';
insert into public.access_grants (id, kind, target_id, level_ids) values ('user_<STUDENT-UUID>', 'user', '<STUDENT-UUID>', array['*']);
-- revoke:  update public.access_grants set revoked = true where id = 'user_<STUDENT-UUID>';
```
Until the admin screens exist, these are the controls.

## 6. Deploy the grading function
Edge Functions > Create function named exactly `arabic`. Add two files: `index.ts` and `engine.ts` (from `supabase/functions/arabic/`).
**Turn OFF "Verify JWT"** for this function (it checks the login itself). If the dashboard only allows one file, tell me and I will merge them into one.
With the CLI instead: `supabase functions deploy arabic --no-verify-jwt`.
Optional secret `ALLOWED_ORIGINS` (default is the Arabic site address).

## 7. Connect the app
Open `assets/js/config.js` and fill in the two values from step 1:
```js
export const CLOUD = { url: "https://YOUR-PROJECT.supabase.co", anonKey: "YOUR-ANON-PUBLIC-KEY" };
```
The "☁ Online course" button then appears on the learner screen and the home screen. While the values are empty, the app behaves exactly as before.
After uploading, reload the site twice so the new offline cache version (kalimati-v2-23) installs.

## 8. Test it
Run the unit tests (needs Node 22+): `npm test`. These check unlocking, pass marks, retries, Arabic answer matching and the access policy.
Live check with the demo course (replace the three values):
```bash
TOKEN=$(curl -s "$URL/auth/v1/token?grant_type=password" -H "apikey: $ANON" -H "Content-Type: application/json" -d '{"email":"E","password":"P"}' | jq -r .access_token)
curl -s "$URL/functions/v1/arabic" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"action":"status"}'
```
Or simply use the app: ☁ Online course > Create account > sign in. Expected: demo level 1 lesson 1 `open`, everything after it `locked`, level 2 locked. Asking for `get-lesson` on demo-les-2 first must fail with "Complete the earlier lessons first."

## Not verified yet
The SQL has **not been run** (no Postgres where it was written) and the function has not run against a live Supabase project; it type-checks and its rules engine passes 32 tests. Run step 7 and send me any error text.

## Using the admin screens (after step 4 made you an admin)
Sign in through ☁ Online course. Staff accounts open the admin screens instead of the learner course.
- **Marking** (admin, teacher): written and speaking answers waiting for a teacher. Open one, read the learner's answer next to the question, enter a mark for each (0 up to the question's marks), and the screen shows the result as you type. Finish marking saves the result and updates the learner's progress. Run `supabase/migrations/0003_teacher_read_quizzes.sql` once so teachers can see the questions.
  In **Students**, a learner who has failed a quiz and used all attempts shows a "Give fresh attempts" button.
- **Lessons** (admin, content editor): edit lesson text in a form (title, minutes, objectives, explanation, examples, practice questions, summary, optional video link), or create a new lesson in a level. Saving makes a **draft**: learners keep seeing the live version. **Submit for review** flags it for an administrator. Only an **administrator can publish**: the draft becomes the live lesson, the version number goes up, and every published version is kept in **Version history**, where any version can be loaded back into the draft. Progress is stored by lesson, so publishing never erases anyone's progress. Run `supabase/migrations/0004_lesson_workflow.sql` once BEFORE using Import, Content publishing or Lessons.
- **Quizzes** (admin, content editor): build quizzes with these question types: multiple choice (one or several correct), true/false, typed answer (spelling, translation, fill the gap; list every accepted spelling), matching, put in order (sentence building), writing and speaking (teacher marks). Set the pass mark, attempts, wait time, time limit and when answers are shown. Use Preview to see what learners see, then Save. Attach the quiz to a level as the **final assessment** (must pass to finish the level), a required step, or an optional practice. A quiz is hidden from learners until it is Published AND attached.
- **Import** (admin, content editor): loads the app's built-in lessons into the online course. New lessons are added hidden. Safe to run again: it never overwrites live text. A lesson that differs from the app's built-in copy becomes a draft you can review in the Lessons tab.
- **Content** (publishing is administrator-only): publish a level and its lessons. Nothing reaches learners until both are published. Lessons still marked "unreviewed" show a warning; have an Arabic teacher check them first.
- **Access** (admin, teacher): switch the online course on or off, choose Restricted / Enrolment / Free, and approve students or whole classes. Revoke or restore at any time.
- **Students** (admin, teacher): see each account's progress, give or revoke access, and (admin) change role, class or active status.
Re-deploy the `arabic` function after this update (it gained the `admin-set-profile` action).
