# Release verification — Upstash assessment backend

- The assessment API now uses Upstash Redis instead of Supabase Postgres.
- Redis keys are isolated under emma-vocab:assessment:v1:<environment>; the separate mock-classroom database and exam:* records are not read by this app.
- Upstash SDK setup follows the server-side Node/Vercel pattern and uses explicit UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN variables.
- Local checks cover quiz allocation, distractor uniqueness, public answer-key hiding, CSV escaping, teacher password/session behavior, and API access control.
- The Upstash database emma-vocab-assessment was created on the Free plan, which showed $0 monthly cost, 250 MB max data size, and 10 GB maximum monthly bandwidth. It is in London, UK (eu-west-2).
- The Upstash database credentials have not yet been copied into Vercel. Hosted teacher-to-student-to-teacher persistence is not verified until those server-only variables are set and the deployment is redeployed.

See docs/上线操作指南.md for the Vercel setup and manual flow.
