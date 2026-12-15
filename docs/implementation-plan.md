# Vocabulary Assessment Implementation Plan

## Repository audit (2026-12-15)

- Repository: `wangbetty12-spec/listening-vocab-reader`, deployed as a static Vercel site. `vercel.json` configures clean URLs and cache headers; `README-部署说明.md` describes the Vercel auto-deploy flow.
- Source: plain HTML, CSS, and browser JavaScript (`index.html`, `styles.css`, `app.js`, `units-data.js`). There is no framework, API, authentication, database, dependency lockfile, test suite, or `AGENTS.md` in the repository.
- Existing behavior: 43 units and 2,125 words; word search, sequential MP3 playback, hide Chinese, all-word blind listening, starred-word blind listening, and browser-local stars. The current audio helper can fall back to browser speech synthesis.
- Audio audit: all 2,125 vocabulary entries resolve to a non-empty MP3 under `audio/`; the folder contains 2,136 MP3 files total. No word entry has a durable explicit `audio` property; the current client derives paths from unit, item number, and spelling.
- Git state: `main` was clean and matched `origin/main` after fetching. Work is isolated in branch `codex/vocab-assessment` at `/Users/gaoyangsiming/.codex/worktrees/vocab-assessment/listening-vocab-reader`.

## Implementation plan

### P0 — assessment loop

1. Keep the existing reader and blind-listening interactions intact; add a small test entry point and separate student and teacher pages.
2. Add four-choice question generation for `audio_meaning`, `audio_word`, `meaning_word`, and `word_meaning`. Use the existing vocabulary and local MP3 files. Reject insufficient or duplicate/ambiguous choices instead of filling with repeated answers. Preview generated questions before a teacher publishes a task.
3. Add local, anonymous free practice; keep its scores out of official teacher reports.
4. Add teacher sign-in, assignment creation, shareable high-entropy join links, a student name field, one-question-at-a-time test flow, server-side scoring, resumable attempts, results, an assignment dashboard, question details, and CSV export.
5. Persist official assignments, frozen question/answer snapshots, attempts, and answers in a managed PostgreSQL service. Keep the teacher secret and database service key server-side. Enable RLS and expose data only through authenticated server handlers.
6. Preserve the current visual language and responsive behavior. Use the existing words and audio without rewriting the corpus.

### Proposed architecture

- **Web/API host:** keep the current Vercel project and add Node.js functions in `api/`; Vercel documents Node.js functions in the `/api` directory ([Vercel Functions](https://vercel.com/docs/functions/runtimes/node-js)).
- **Database and teacher authentication:** use Supabase Postgres behind the Vercel API, with a single server-configured teacher password and signed expiring cookies. Do not expose a secret/service-role key in browser code; Supabase documents that these keys bypass RLS and must remain server-side ([Supabase data security](https://supabase.com/docs/guides/database/secure-data)).
- **Database migration:** add a versioned SQL migration for assignments, immutable assignment questions, attempts, answer records, and student sessions. RLS is enabled; public clients receive no table access. Server functions validate teacher ownership or the student session before making service-role queries.
- **Student identity:** first release asks for name or classroom nickname and labels the record as unverified. Names do not become authentication credentials and are not auto-merged across tasks. Reliable longitudinal identity and rosters remain P1.
- **Testing and preview:** keep main and production untouched. Add unit tests for deterministic allocation, distractor validation, scoring, and CSV escaping; run a preview with fake students. Full live persistence requires a separate Supabase project and preview-only environment variables.

## Environment variables

Create `.env.example` with names only; never commit credentials:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (legacy `SUPABASE_SERVICE_ROLE_KEY` is also supported but must stay server-side)
- `TEACHER_PASSWORD` (required; server only, no default password)
- `TEACHER_USER_ID` (optional legacy setting; preserve if already used for assignment ownership)
- `APP_BASE_URL` (allowed origin for state-changing API requests; set it to the preview origin)

No production environment variables are currently available in this checkout. No managed database project, auth user, or paid service will be created as part of local coding.

## Migration and rollback

- Apply the SQL migration to a new preview database first; do not touch an existing production database.
- The migration is additive. Existing reader data remains in the static `units-data.js` and MP3 files.
- To roll back a preview, disable the assessment navigation and remove the preview database. Production rollback will use the Vercel deployment rollback after a separately authorized deployment.
- Published tasks keep their frozen question snapshot, so future word-list changes do not change historical results.

## Risks and limitations

- The migration and atomic score/time/permission logic are verified locally with PGlite. Without Supabase/Vercel environment values, hosted API persistence cannot be exercised end to end; no browser-local storage will be presented as a teacher database.
- Name-only identity is convenient for a single assignment but cannot prevent impersonation or merge students safely across tasks. Reports must say “unverified”.
- Automatic distractors from multi-sense vocabulary can be ambiguous. The generator must filter aggressively, provide a preview, and report when fewer than the requested number of valid items can be made.
- The public vocabulary page currently uses a fallback speech synthesizer if local audio fails. Formal audio questions should use and verify the local MP3 path; fallback playback must be visible to the student.
- Supabase/Vercel pricing, region, retention, and applicable consent requirements must be reviewed before production use. This plan does not provision services or deploy production.

## Acceptance and verification

- Existing home, unit selection, word playback, sequential playback, hide-Chinese, blind listening, and starred listening still work.
- Each generated question has exactly four distinct options and one correct answer; unavailable/ambiguous items are excluded with a clear count.
- The four P0 question types render the correct prompt modality, especially hiding the target spelling in audio-to-meaning items.
- Official submissions are scored and persisted by the server; refreshing does not change questions or discard saved answers; the public response contains no correct answer before permitted release.
- Teachers can create/publish a task, open a separate-browser student attempt, inspect its score and per-question record, and export CSV.
- Teacher routes and exports require the server-verified signed teacher session; student endpoints require the attempt session.
- Test using fictional names only. Do not deploy to production or run a production migration in this phase.

## Product defaults from the PRD

- Preserve the reader's brand; call the assessment area “Vocabulary Lab”.
- Default to a listening-heavy mixed test (70% audio-to-meaning, 30% audio-to-word); allow teachers to choose other modes and counts.
- Official result visibility defaults to score only; teacher can allow post-submission answers.
- Start with unverified classroom names; provide per-student codes/links and class rosters in P1.
- Keep free practice local and separate from official scores.

## 2026-12-16 requested updates

- Advancing to an audio question autoplays once in free practice and formal assessment. The same play counter and first-audio-end timer are used. Visual questions, refresh and retry recovery do not autoplay.
- The teacher dashboard remains at `/teacher.html`; public home/student pages no longer link to it.
- Teacher sign-in accepts one server-configured password, with signed expiring HttpOnly sessions and persistent login throttling. Supabase Auth email accounts are no longer used.
- Apply the additive `202612160001_teacher_password.sql` migration after the original migration. It removes the dependency on an Auth user while preserving legacy ownership if `TEACHER_USER_ID` is retained.
