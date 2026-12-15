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

test("teacher data routes require a signed-in allowlisted session", async () => {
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
    url: process.env.SUPABASE_URL,
    publishable: process.env.SUPABASE_PUBLISHABLE_KEY,
    anon: process.env.SUPABASE_ANON_KEY,
    secret: process.env.SUPABASE_SECRET_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY
  };
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    const token = "x".repeat(64);
    const result = await call("GET", "/api/assessment?action=student.join&token=" + token);
    assert.equal(result.statusCode, 503);
    assert.equal(result.json.error, "测评服务尚未配置");
  } finally {
    for (const [key, value] of Object.entries({
      SUPABASE_URL: saved.url,
      SUPABASE_PUBLISHABLE_KEY: saved.publishable,
      SUPABASE_ANON_KEY: saved.anon,
      SUPABASE_SECRET_KEY: saved.secret,
      SUPABASE_SERVICE_ROLE_KEY: saved.service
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
