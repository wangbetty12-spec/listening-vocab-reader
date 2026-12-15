# Vocabulary Lab setup

The reader remains a static Vercel site. Formal assignments use the Node function at `/api/assessment` and a separate Supabase project for Auth and Postgres. Free practice does not need either service.

## Preview setup

1. Create a **new preview Supabase project**. Do not reuse a production database for initial setup.
2. In the Supabase SQL Editor, apply `supabase/migrations/202612150001_assessments.sql`.
3. Disable public sign-ups. Create Emma's teacher Auth user in the Supabase dashboard, then copy its user UUID.
4. Add these values to the Vercel **Preview** environment only:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY` (server only; never put it in browser code)
   - `TEACHER_USER_ID`
   - `APP_BASE_URL` (the preview origin)
5. Keep credentials out of Git. `.env.example` lists names only. For local work, use a private `.env.local` and Vercel's local function runner after the project is linked.
6. Open `/teacher.html`, sign in with the allowlisted teacher account, create a task, preview all questions, and publish the link. Try the student link in a separate browser profile with a fictional student name.

## Data and identity

- The server stores assignment snapshots, student display names, answers, scores, elapsed time, and playback counts.
- Name-only records are marked **unverified**. The same name is not treated as a stable identity across tasks.
- Use fictional names in development and preview. Do not place real student data in Git, sample files, or third-party AI prompts.
- Before real student use, set the retention/deletion procedure and the notice/consent process for the students' age group.

## Production

Production credentials, database migrations, and deployment are intentionally excluded from this implementation phase. After the preview workflow is reviewed, the production service, data retention policy, environment values, and deployment can be configured as a separate release step.
