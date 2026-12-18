# Vocabulary Assessment Implementation

## Product behavior

- Keep the existing reader, 43 vocabulary units, audio, blind-listening modes, and local stars.
- Add local free practice and separate formal assessments assigned by the teacher.
- Support four-choice audio-to-meaning, audio-to-word, meaning-to-word, and word-to-meaning questions.
- Let the teacher preview a test, publish a shareable link, inspect scores and question-level results, and export CSV.
- Students enter a classroom name or nickname. It is recorded as unverified and is not used to merge identities.
- Advancing to an audio question autoplays the local MP3 once and uses the same play counter and timer flow as manual playback. Visual questions do not play answer audio.

## Runtime architecture

- Static pages and the Node.js API function run on Vercel.
- Official assessment records are stored in a dedicated Upstash Redis database through the server-side REST SDK.
- Redis keys use the emma-vocab:assessment:v1:<environment> namespace. Vercel Preview and Production have separate namespaces even when they use the same free Redis database.
- The assessment code uses explicit UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN values. It does not read generic KV_* variables or the mock-classroom database.
- Teacher login uses TEACHER_PASSWORD, signed expiring HttpOnly cookies, and an atomic Redis login throttle. The REST token remains server-only.
- Redis Lua scripts perform assignment publication, student attempt transitions, play counting, scoring, idempotency, and login throttling atomically.

## Environment variables

- UPSTASH_REDIS_REST_URL: REST URL of the dedicated vocabulary database.
- UPSTASH_REDIS_REST_TOKEN: server-only REST token for that same database.
- TEACHER_PASSWORD: server-only teacher password, at least 8 characters.
- APP_BASE_URL: optional allowed site origin.

## Verification

Local tests cover the quiz generator, public question shape, CSV safety, teacher authentication, and API access control. Live persistence still requires the server-only Upstash values to be configured in Vercel and a separate-browser student submission check.

## Operational notes

- Free practice stays local and is not included in teacher reports.
- Published questions keep a saved answer snapshot, so later vocabulary changes do not rewrite old attempts.
- Student names are unverified and can be duplicated or impersonated.
- Use fictional names for preview checks and review data retention before inviting a class.
