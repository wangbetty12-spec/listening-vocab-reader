# Release verification — 2026-12-16

Branch: `codex/vocab-assessment`.

- `npm test`: 25 passed, 0 failed (including the teacher-password update). Covers question allocation/uniqueness, unpredictable correct option IDs, public question DTOs, teacher report contract, authorization, unconfigured backend behavior, CSV escaping and PostgreSQL state transitions.
- PGlite executes the actual SQL migration in an in-memory PostgreSQL instance with the Supabase Auth schema/roles stubbed. Verified first-audio-end gate, playback limit, unchanged replay deadline, duplicate answer idempotency, stale question event rejection, correct/wrong/timeout/skip scoring, RLS and restricted function/table grants.
- JavaScript syntax checks and `git diff --check` pass.
- Earlier local browser check: completed a 10-item free practice; checked teacher login and 390px mobile layout. Hosted password authentication and the complete separate-browser persistent workflow still need validation with configured Supabase credentials. The original feature branch built successfully on Vercel.
- Vercel configuration explicitly includes `units-data.js` in the assessment function bundle.
- No Supabase credentials, real student records or production migration are included in this commit.

Setup: [Chinese deployment guide](上线操作指南.md).

## Teacher password and next-question autoplay update

- Browser checks played real local MP3 files when advancing free practice and formal test questions. Formal API responses were fixtures: verified exactly one play event, no automatic replay after refresh, and no audio answer leak for visual questions.
- Simulated a browser autoplay block: no playback count consumed, manual retry remained available and played the real MP3.
- Checked public home/student pages expose no teacher links. The independent teacher page contains one password field and submits only `password`; UI login API responses were fixtures.
- `npm test`: 25/25 passed, including password-only API login, incorrect/unconfigured passwords, signed/forged/expired sessions, password rotation, logout, trusted proxy behavior and persistent login throttling. Both SQL migrations executed in PGlite; the additive migration is safe to reapply and allows a teacher without an Auth user.
- Hosted persistence still needs Supabase setup. No real teacher password or student data is committed.
