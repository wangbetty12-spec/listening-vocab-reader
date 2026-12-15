# Vocabulary Lab setup

The existing Vercel site serves static pages and the Node function at `/api/assessment`. Supabase Postgres stores formal assignments and results; free practice needs no backend.

## Preview setup

1. Create a preview Supabase project.
2. Apply `supabase/migrations/202612150001_assessments.sql`, then `supabase/migrations/202612160001_teacher_password.sql`. An existing installation only needs the new migration.
3. Set server-only Vercel Preview variables: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and your own `TEACHER_PASSWORD` (at least 8 characters; use a long unique password). No teacher email, Auth user, or publishable key is required.
4. Optionally set `APP_BASE_URL` to the preview origin; leaving it unset permits the current deployment origin. Retain an existing `TEACHER_USER_ID` value if the old installation already has assignment data; new projects do not need it.
5. Redeploy after changing environment values. Keep secrets out of Git; `.env.example` lists variable names only. Changing the teacher password invalidates existing teacher sessions after redeployment.
6. Visit the standalone `/teacher.html` page and enter the teacher password. No teacher link is shown on the public learning or test pages. Create a task and test it in a separate browser with a fictional student name.

Teacher sessions use signed, expiring HttpOnly cookies verified on the server. Persistent login throttling and assessment table permissions are part of the second migration.

## Audio and data

Advancing to a new audio question autoplays once through the same playback-count and timer flow. Visual questions never autoplay target audio. Refresh or retry recovery does not automatically spend another play. Browser playback failures preserve the manual playback control.

The server stores names/nicknames, answers, scores, response times and play counts. Name-only identities are unverified and never auto-merged. Use fictional names for preview checks.

## Production

Set Production variables and run both migrations in the intended production database before releasing. See the [Chinese deployment guide](上线操作指南.md). Hosted Supabase/Vercel end-to-end validation still needs configured project access.
