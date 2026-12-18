# Vocabulary Lab assessment storage

The static reader and the Node function at /api/assessment use an independent Upstash Redis database for official assignments and results. Free practice stays local and does not enter teacher reports.

## Vercel environment variables

Create a dedicated Redis database for the vocabulary assessment. Do not use the mock-classroom database or generic KV_* variables. The app uses the explicit UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN variables and stores records under the emma-vocab:assessment:v1:<environment> key prefix.

Add the following server-only values in the listening-vocab-reader Vercel project:

- UPSTASH_REDIS_REST_URL: the REST URL shown on the dedicated emma-vocab-assessment database's details page.
- UPSTASH_REDIS_REST_TOKEN: the REST token for that same database. Mark it as a Secret and do not put it in Git, browser code, or chat.
- TEACHER_PASSWORD: the existing teacher password, at least 8 characters. Keep it server-side.
- APP_BASE_URL: optional. Set this to the exact site origin if requests should be restricted to one deployment URL.

The same dedicated database can serve Preview and Production. Vercel deployments use separate Redis key prefixes, so Preview tasks and Production tasks are kept apart. Add the REST URL and token to both environments if both need the official test feature. Redeploy after changing variables.

No Supabase project, SQL migration, teacher email, or Auth user is needed.

## Verify

1. Open /teacher.html and sign in with the teacher password.
2. Create and publish a short test using one unit.
3. Open the student test link in another browser, enter a fictional student name, and complete the test.
4. Confirm the attempt, score, and question details appear in the teacher dashboard and remain after refreshing.

The teacher backend stores names or classroom nicknames, answers, scores, response times, and play counts. Names are not identity verification and are not automatically merged across tests.
