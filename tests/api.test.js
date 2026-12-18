const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/assessment");

function responseRecorder() {
  return {
    headers: {},
    statusCode: 200,
    body: "",
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(value) { this.body = value || ""; }
  };
}

async function call(method, url, headers = {}, body) {
  const req = { method, url, headers: { host: "localhost:3000", ...headers }, body: body || {} };
  const res = responseRecorder();
  await handler(req, res);
  return { ...res, json: JSON.parse(res.body || "{}") };
}

test("teacher data routes require a verified teacher session", async () => {
  const result = await call("GET", "/api/assessment?action=teacher.assignments");
  assert.equal(result.statusCode, 401);
  assert.match(result.json.error, /登录/);
});

test("student attempt routes cannot be opened with only an attempt URL", async () => {
  const result = await call("GET", "/api/assessment?action=student.current&attemptId=someone-elses-id");
  assert.equal(result.statusCode, 401);
  assert.match(result.json.error, /重新登录|重新进入/);
});

test("official task links fail closed until the persistent backend is configured", async () => {
  const saved = {
    url: process.env.UPSTASH_REDIS_REST_URL,
    secret: process.env.UPSTASH_REDIS_REST_TOKEN
  };
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    const token = "x".repeat(64);
    const result = await call("GET", "/api/assessment?action=student.join&token=" + token);
    assert.equal(result.statusCode, 503);
    assert.equal(result.json.error, "测评服务尚未配置");
  } finally {
    for (const [key, value] of Object.entries({
      UPSTASH_REDIS_REST_URL: saved.url,
      UPSTASH_REDIS_REST_TOKEN: saved.secret
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});


test("teacher question data supports reports and draft previews", () => {
  const question = handler._private.teacherQuestion({
    id: "q-1", position: 1, word_id: "unit-1-word-01", unit_number: 1,
    question_type: "audio_meaning", word: "example", phonetic: "", meaning_zh: "示例",
    prompt_kind: "audio", prompt_text: "", audio_url: "audio/example.mp3",
    options: [{ id: "option-1", label: "示例" }, { id: "option-2", label: "测试" }],
    correct_option_id: "option-1"
  });
  assert.equal(question.question_type, "audio_meaning");
  assert.equal(question.type, "audio_meaning");
  assert.equal(question.meaning_zh, "示例");
  assert.equal(question.correctAnswer, "示例");
});


function withEnvironment(values, callback) {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value == null) delete process.env[key]; else process.env[key] = value;
  }
  return Promise.resolve().then(callback).finally(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
}

async function withStoreMock(mock, callback) {
  const helper = require("../server/assessment-store");
  const previousFactory = helper.loginRateGuard;
  const modulePath = require.resolve("../api/assessment");
  const cachedModule = require.cache[modulePath];
  helper.loginRateGuard = mock.loginRateGuard;
  try {
    delete require.cache[modulePath];
    return await callback(require("../api/assessment"));
  } finally {
    helper.loginRateGuard = previousFactory;
    require.cache[modulePath] = cachedModule;
  }
}

async function callHandler(target, method, action, body = {}, headers = {}) {
  const req = { method, url: "/api/assessment?action=" + action, headers: { host: "localhost:3000", ...headers }, body };
  const res = responseRecorder();
  await target(req, res);
  return { ...res, json: JSON.parse(res.body || "{}") };
}

test("password-only login issues a protected session and rejects wrong passwords without Auth email", async () => {
  const calls = [];
  await withStoreMock({ loginRateGuard: async (_key, reset) => {
    calls.push({ reset });
    return { allowed: true, retry_after: 0 };
  } }, (target) => withEnvironment({
    TEACHER_PASSWORD: "fictional-password-for-tests", UPSTASH_REDIS_REST_TOKEN: "upstash_token_not_real",
    TEACHER_USER_ID: null
  }, async () => {
    const wrong = await callHandler(target, "POST", "teacher.login", { password: "incorrect-password" });
    assert.equal(wrong.statusCode, 401);
    assert.match(wrong.json.error, /密码/);
    const loggedIn = await callHandler(target, "POST", "teacher.login", { password: process.env.TEACHER_PASSWORD }, { "x-forwarded-proto": "https" });
    assert.equal(loggedIn.statusCode, 200);
    assert.equal("email" in loggedIn.json.user, false);
    const sessionCookie = loggedIn.headers["set-cookie"].find((value) => value.startsWith("emma_teacher_session="));
    assert.match(sessionCookie, /HttpOnly/);
    assert.match(sessionCookie, /SameSite=Lax/);
    assert.match(sessionCookie, /Secure/);
    assert.match(sessionCookie, /Max-Age=43200/);
    const session = sessionCookie.split(";")[0];
    const current = await callHandler(target, "GET", "teacher.me", {}, { cookie: session });
    assert.equal(current.statusCode, 200);
    assert.deepEqual(current.json.user, loggedIn.json.user);
    const forged = await callHandler(target, "GET", "teacher.assignments", {}, { cookie: "emma_teacher_session=forged" });
    assert.equal(forged.statusCode, 401);
    const loggedOut = await callHandler(target, "POST", "teacher.logout", {}, { cookie: session });
    assert.equal(loggedOut.statusCode, 200);
    assert.ok(loggedOut.headers["set-cookie"].every((value) => value.includes("Max-Age=0")));
    assert.equal(calls.filter((item) => item.reset === false).length, 2);
    assert.equal(calls.filter((item) => item.reset === true).length, 1);
  }));
});

test("teacher login fails closed without a configured password and honors persistent throttle", async () => {
  await withEnvironment({ TEACHER_PASSWORD: null }, async () => {
    const result = await callHandler(handler, "POST", "teacher.login", { password: "anything" });
    assert.equal(result.statusCode, 503);
    assert.match(result.json.error, /设置.*密码/);
  });
  await withStoreMock({ loginRateGuard: async () => ({ allowed: false, retry_after: 42 }) }, (target) =>
    withEnvironment({ TEACHER_PASSWORD: "fictional-password-for-tests", UPSTASH_REDIS_REST_TOKEN: "upstash_token_not_real" }, async () => {
    const result = await callHandler(target, "POST", "teacher.login", { password: process.env.TEACHER_PASSWORD });
    assert.equal(result.statusCode, 429);
    assert.equal(result.headers["retry-after"], "42");
    assert.equal(result.headers["set-cookie"], undefined);
  }));
});
