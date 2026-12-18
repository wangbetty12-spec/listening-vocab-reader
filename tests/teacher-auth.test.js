const test = require("node:test");
const assert = require("node:assert/strict");
const auth = require("../server/teacher-auth");

const testEnv = {
  TEACHER_PASSWORD: "fictional-teacher-password",
  UPSTASH_REDIS_REST_TOKEN: "upstash_token_fictional_not_real"
};
const now = 1800000000000;

test("teacher password is explicitly configured and verified without an email", () => {
  const config = auth.configuration(testEnv);
  assert.equal(config.teacherId, auth.DEFAULT_TEACHER_ID);
  assert.equal(auth.matchesPassword(testEnv.TEACHER_PASSWORD, config), true);
  assert.equal(auth.matchesPassword("incorrect-password", config), false);
  assert.equal(auth.matchesPassword(testEnv.TEACHER_PASSWORD + " ", config), false);
  assert.throws(() => auth.configuration({ UPSTASH_REDIS_REST_TOKEN: testEnv.UPSTASH_REDIS_REST_TOKEN }), /teacher_password_not_configured/);
  assert.throws(() => auth.configuration({ ...testEnv, TEACHER_PASSWORD: "short" }), /teacher_password_not_configured/);
  assert.throws(() => auth.configuration({ TEACHER_PASSWORD: testEnv.TEACHER_PASSWORD }), /server_configuration_missing/);
});

test("teacher session is signed, time-limited and invalidated when password or server key changes", () => {
  const token = auth.issueSession(now, testEnv);
  assert.deepEqual(auth.verifySession(token, now, testEnv), { id: auth.DEFAULT_TEACHER_ID });
  assert.equal(auth.verifySession(token, now + auth.TEACHER_SESSION_SECONDS * 1000, testEnv), null);
  assert.equal(auth.verifySession(token, now, { ...testEnv, TEACHER_PASSWORD: "changed-teacher-password" }), null);
  assert.equal(auth.verifySession(token, now, { ...testEnv, UPSTASH_REDIS_REST_TOKEN: "rotated-server-key" }), null);
  assert.equal(auth.verifySession(auth.issueSession(now + 60000, testEnv), now, testEnv), null);
  assert.equal(auth.verifySession(token, now, {}), null);
});

test("forged or tampered teacher sessions do not authenticate", () => {
  const token = auth.issueSession(now, testEnv);
  const [payload, signature] = token.split(".");
  const changedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url")), sub: "00000000-0000-4000-8000-000000000099" })).toString("base64url");
  assert.equal(auth.verifySession(changedPayload + "." + signature, now, testEnv), null);
  assert.equal(auth.verifySession(payload + "." + (signature[0] === "a" ? "b" : "a") + signature.slice(1), now, testEnv), null);
  assert.equal(auth.verifySession(payload + ".", now, testEnv), null);
  assert.equal(auth.verifySession(token + ".extra", now, testEnv), null);
  assert.equal(auth.verifySession(undefined, now, testEnv), null);
});

test("teacher ownership can use a stable configured ID", () => {
  const legacyEnv = { ...testEnv, TEACHER_USER_ID: "00000000-0000-4000-8000-000000000099" };
  const token = auth.issueSession(now, legacyEnv);
  assert.deepEqual(auth.verifySession(token, now, legacyEnv), { id: legacyEnv.TEACHER_USER_ID });
  assert.equal(auth.verifySession(token, now, testEnv), null);
});

test("login throttle keys hide IPs and only trust forwarded headers on Vercel", () => {
  const direct = { headers: { "x-vercel-forwarded-for": "203.0.113.2" }, socket: { remoteAddress: "127.0.0.1" } };
  const localConfig = auth.configuration(testEnv);
  assert.equal(auth.loginRateKey(direct, localConfig), auth.loginRateKey({ ...direct, headers: {} }, localConfig));
  const hostedConfig = auth.configuration({ ...testEnv, VERCEL: "1" });
  const first = auth.loginRateKey(direct, hostedConfig);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, auth.loginRateKey({ ...direct, headers: { "x-vercel-forwarded-for": "203.0.113.3" } }, hostedConfig));
  assert.equal(first.includes("203.0.113.2"), false);
});
