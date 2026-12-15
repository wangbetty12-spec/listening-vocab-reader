# Release verification — 2026-12-16

Branch: `codex/vocab-assessment`.

- `npm test`: 17 passed, 0 failed. Covers question allocation/uniqueness, unpredictable correct option IDs, public question DTOs, teacher report contract, authorization, unconfigured backend behavior, CSV escaping and PostgreSQL state transitions.
- PGlite executes the actual SQL migration in an in-memory PostgreSQL instance with the Supabase Auth schema/roles stubbed. Verified first-audio-end gate, playback limit, unchanged replay deadline, duplicate answer idempotency, stale question event rejection, correct/wrong/timeout/skip scoring, RLS and restricted function/table grants.
- JavaScript syntax checks and `git diff --check` pass.
- Earlier local browser check: completed a 10-item free practice; checked teacher login and 390px mobile layout. Hosted Supabase Auth, Vercel Function bundling/runtime and the complete separate-browser persistent workflow still need preview validation.
- Vercel configuration explicitly includes `units-data.js` in the assessment function bundle.
- No Supabase credentials, real student records or production migration are included in this commit.

Setup: [Chinese deployment guide](上线操作指南.md).
