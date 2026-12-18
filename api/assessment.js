const crypto = require("node:crypto");
const { generateQuestions, publicQuestion } = require("../lib/quiz");
const { getWords } = require("../lib/vocabulary");
const store = require("../server/assessment-store");
const teacherAuth = require("../server/teacher-auth");
const { clearCookie, cookie, csv, parseCookies, readBody, requestUrl, requireSameOrigin, send, sendCsv } = require("../server/http");

const TEACHER_ACCESS_COOKIE = "emma_teacher_access";
const TEACHER_REFRESH_COOKIE = "emma_teacher_refresh";
const STUDENT_SESSION_COOKIE = "emma_student_session";
const SESSION_SECONDS = 60 * 60 * 48;

function hash(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function shuffled(items) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function fail(code, status) {
  const error = new Error(code);
  error.status = status;
  throw error;
}

function safeQuestionRow(row) {
  return {
    id: row.id,
    position: row.position,
    wordId: row.word_id,
    unit: row.unit_number,
    type: row.question_type,
    word: row.word,
    phonetic: row.phonetic,
    meaning: row.meaning_zh,
    promptKind: row.prompt_kind,
    promptText: row.prompt_text,
    audioUrl: row.audio_url,
    options: row.options,
    correctOptionId: row.correct_option_id
  };
}

function teacherQuestion(row) {
  const question = safeQuestionRow(row);
  return {
    ...row,
    ...question,
    correctAnswer: question.options.find((option) => option.id === question.correctOptionId)?.label || ""
  };
}

function currentTeacher(req) {
  const token = parseCookies(req)[teacherAuth.TEACHER_SESSION_COOKIE];
  return teacherAuth.verifySession(token);
}

function clearTeacherCookies(req) {
  return [
    clearCookie(teacherAuth.TEACHER_SESSION_COOKIE, req),
    clearCookie(TEACHER_ACCESS_COOKIE, req),
    clearCookie(TEACHER_REFRESH_COOKIE, req)
  ];
}

async function requireTeacher(req, res) {
  const teacher = await currentTeacher(req, res);
  if (!teacher) fail("teacher_auth_required", 401);
  return teacher;
}

function owns(assignment, teacherId) {
  return assignment && assignment.teacher_id === teacherId;
}

async function teacherLogin(req, res, body) {
  const config = teacherAuth.configuration();
  const password = typeof body.password === "string" ? body.password : "";
  if (!password || password.length > 256) return send(res, 422, { error: "请输入教师登录密码" });
  const rateKey = teacherAuth.loginRateKey(req, config);
  const limit = await store.loginRateGuard(rateKey, false);
  if (!limit?.allowed) {
    const retry = Math.max(1, Number(limit?.retry_after) || 900);
    return send(res, 429, { error: "尝试次数过多，请稍后再试" }, { "Retry-After": String(retry) });
  }
  if (!teacherAuth.matchesPassword(password, config)) {
    res.setHeader("Set-Cookie", clearTeacherCookies(req));
    return send(res, 401, { error: "教师密码不正确" });
  }
  await store.loginRateGuard(rateKey, true);
  const token = teacherAuth.issueSession();
  res.setHeader("Set-Cookie", [
    cookie(teacherAuth.TEACHER_SESSION_COOKIE, token, req, teacherAuth.TEACHER_SESSION_SECONDS),
    clearCookie(TEACHER_ACCESS_COOKIE, req), clearCookie(TEACHER_REFRESH_COOKIE, req)
  ]);
  return send(res, 200, { user: { id: config.teacherId } });
}

async function createAssignment(req, res, teacher, body) {
  const title = String(body.title || "").trim();
  const unitNumbers = Array.isArray(body.unitNumbers) ? Array.from(new Set(body.unitNumbers.map(Number).filter(Number.isInteger))) : [];
  if (!title || title.length > 120 || !unitNumbers.length) return send(res, 422, { error: "请填写任务名称并至少选择一个 Unit" });
  if (unitNumbers.some((number) => number < 1 || number > 43)) return send(res, 422, { error: "所选 Unit 无效" });
  const config = {
    mode: body.mode || "listening",
    question_count: Number(body.questionCount || 20),
    question_counts: body.questionCounts || {},
    unit_numbers: unitNumbers,
    time_limit_sec: Number(body.timeLimitSec ?? 15),
    max_plays: Number(body.maxPlays ?? 2),
    result_visibility: body.resultVisibility === "after_submission" ? "after_submission" : "score_only"
  };
  if (!Number.isInteger(config.time_limit_sec) || config.time_limit_sec < 0 || config.time_limit_sec > 120) return send(res, 422, { error: "单题限时需为 0–120 秒的整数" });
  if (!Number.isInteger(config.max_plays) || config.max_plays < 0 || config.max_plays > 10) return send(res, 422, { error: "每题播放次数需为 0–10 的整数" });
  let questions;
  try {
    questions = generateQuestions(getWords(unitNumbers), config);
  } catch (error) {
    return send(res, error.code === "INSUFFICIENT_QUESTIONS" ? 422 : 400, { error: error.message });
  }

  const assignment = {
    id: crypto.randomUUID(),
    teacher_id: teacher.id,
    title,
    status: "draft",
    settings: config,
    question_count: questions.length,
    created_at: new Date().toISOString(),
    published_at: null,
    closed_at: null,
    token_hash: null
  };
  const rows = questions.map((question) => ({
    assignment_id: assignment.id,
    id: question.id,
    position: question.position,
    word_id: question.wordId,
    unit_number: question.unit,
    question_type: question.type,
    word: question.word,
    phonetic: question.phonetic,
    meaning_zh: question.meaning,
    prompt_kind: question.promptKind,
    prompt_text: question.promptText,
    audio_url: question.audioUrl,
    options: question.options.map(({ id, label }) => ({ id, label })),
    correct_option_id: question.correctOptionId
  }));
  await store.createAssignment(assignment, rows);
  return send(res, 201, {
    assignment,
    preview: questions.map((question) => ({
      ...question,
      correctAnswer: question.options.find((option) => option.isCorrect)?.label || ""
    }))
  });
}

async function publishAssignment(req, res, teacher, body) {
  const id = String(body.assignmentId || "");
  if (!id) return send(res, 422, { error: "任务编号缺失" });
  const token = randomToken(32);
  await store.publishAssignment(id, teacher.id, hash(token), new Date().toISOString());
  return send(res, 200, { status: "published", token });
}

async function rotateAssignmentLink(req, res, teacher, body) {
  const id = String(body.assignmentId || "");
  if (!id) return send(res, 422, { error: "任务编号缺失" });
  const token = randomToken(32);
  await store.rotateAssignmentLink(id, teacher.id, hash(token));
  return send(res, 200, { token });
}

async function listAssignments(req, res, teacher) {
  const assignments = (await store.listAssignments()).filter((item) => owns(item, teacher.id));
  const result = await Promise.all(assignments.map(async (assignment) => {
    const attempts = await store.listAttempts(assignment.id);
    const submitted = attempts.filter((attempt) => attempt.status === "submitted");
    const scores = submitted.map((attempt) => Number(attempt.score));
    return {
      ...assignment,
      attempts: attempts.length,
      completed: submitted.length,
      averageScore: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null
    };
  }));
  return send(res, 200, { assignments: result });
}

function publicAttempt(attempt) {
  const {
    session_hash, session_expires_at, session_expires_at_ms, started_at_ms,
    question_order, option_order, current_position, current_play_count,
    current_presented_at, current_presented_at_ms, current_audio_ended_at,
    current_audio_ended_at_ms, current_deadline_at, current_deadline_at_ms,
    ...publicFields
  } = attempt;
  return {
    ...publicFields,
    answers: (attempt.answers || []).map(({ idempotency_hash, ...answer }) => answer)
  };
}

async function teacherDetail(req, res, teacher, id) {
  const assignment = await store.getAssignment(id);
  if (!owns(assignment, teacher.id)) return send(res, 404, { error: "任务不存在" });
  const [questions, attempts] = await Promise.all([
    store.getQuestions(id),
    store.listAttempts(id)
  ]);
  attempts.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
  return send(res, 200, {
    assignment,
    questions: questions.map(teacherQuestion),
    attempts: attempts.map(publicAttempt)
  });
}

function reportCsvRows(kind, questions, attempts) {
  if (kind !== "questions") {
    return [
      ["姓名/昵称", "身份状态", "状态", "分数", "正确题数", "总题数", "开始时间", "提交时间", "总用时(ms)"],
      ...attempts.map((attempt) => [attempt.student_name, attempt.identity_status, attempt.status, attempt.score, attempt.correct_count, attempt.total_count, attempt.started_at, attempt.submitted_at, attempt.duration_ms])
    ];
  }
  const questionMap = new Map(questions.map((question) => [question.id, question]));
  const rows = [["姓名/昵称", "任务状态", "题号", "Unit", "题型", "目标词", "学生选择", "正确答案", "结果", "反应时间(ms)", "播放次数"]];
  for (const attempt of attempts) {
    for (const answer of attempt.answers || []) {
      const question = questionMap.get(answer.question_id);
      if (!question) continue;
      const selected = question.options.find((option) => option.id === answer.selected_option_id)?.label || "";
      const correct = question.options.find((option) => option.id === question.correct_option_id)?.label || "";
      rows.push([attempt.student_name, attempt.status, question.position, question.unit_number, question.question_type, question.word, selected, correct, answer.result_status, answer.response_ms, answer.play_count]);
    }
  }
  return rows;
}

async function exportAssignment(req, res, teacher, id, kind) {
  const assignment = await store.getAssignment(id);
  if (!owns(assignment, teacher.id)) return send(res, 404, { error: "任务不存在" });
  const [questions, attempts] = await Promise.all([
    store.getQuestions(id),
    store.listAttempts(id)
  ]);
  attempts.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
  const safeName = assignment.title.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "assignment";
  return sendCsv(res, safeName + "-" + (kind === "questions" ? "questions" : "scores") + ".csv", csv(reportCsvRows(kind, questions, attempts)));
}

async function studentAssignmentByToken(token) {
  return store.getAssignmentByTokenHash(hash(token));
}

async function studentJoin(res, token) {
  if (!token || token.length < 32) return send(res, 404, { error: "测试链接无效或已关闭" });
  const assignment = await studentAssignmentByToken(token);
  if (!assignment || assignment.status !== "published") return send(res, 404, { error: "测试链接无效或已关闭" });
  const settings = assignment.settings || {};
  return send(res, 200, {
    assignment: {
      title: assignment.title,
      questionCount: assignment.question_count,
      unitNumbers: settings.unit_numbers || [],
      timeLimitSec: settings.time_limit_sec ?? 15,
      maxPlays: settings.max_plays ?? 2
    }
  });
}

async function studentStart(req, res, body) {
  const token = String(body.token || "");
  const studentName = String(body.studentName || "").trim();
  if (!studentName || studentName.length > 80) return send(res, 422, { error: "请填写不超过 80 个字的姓名或课堂昵称" });
  const assignment = await studentAssignmentByToken(token);
  if (!assignment || assignment.status !== "published") return send(res, 404, { error: "测试链接无效或已关闭" });
  const questions = await store.getQuestions(assignment.id);
  if (!questions.length || questions.length !== assignment.question_count) return send(res, 409, { error: "这份测试暂不可用，请联系老师" });
  const order = shuffled(questions.map((question) => question.id));
  const optionOrder = Object.fromEntries(questions.map((question) => [question.id, shuffled(question.options.map((option) => option.id))]));
  const session = randomToken(32);
  const now = Date.now();
  const attempt = {
    id: crypto.randomUUID(),
    assignment_id: assignment.id,
    student_name: studentName,
    identity_status: "unverified",
    status: "in_progress",
    session_hash: hash(session),
    session_expires_at: new Date(now + SESSION_SECONDS * 1000).toISOString(),
    session_expires_at_ms: now + SESSION_SECONDS * 1000,
    question_order: order,
    option_order: optionOrder,
    current_position: 0,
    current_play_count: 0,
    current_presented_at: null,
    current_audio_ended_at: null,
    current_deadline_at: null,
    correct_count: 0,
    total_count: questions.length,
    score: 0,
    duration_ms: null,
    started_at: new Date(now).toISOString(),
    started_at_ms: now,
    submitted_at: null,
    answers: []
  };
  await store.createAttempt(assignment.id, attempt, attempt.session_hash);
  res.setHeader("Set-Cookie", cookie(STUDENT_SESSION_COOKIE, session, req, SESSION_SECONDS));
  return send(res, 201, { attemptId: attempt.id, status: attempt.status, totalCount: attempt.total_count, title: assignment.title });
}

async function studentAttempt(req) {
  const session = parseCookies(req)[STUDENT_SESSION_COOKIE];
  if (!session) fail("student_session_required", 401);
  const attempt = await store.getAttemptBySessionHash(hash(session));
  if (!attempt || attempt.session_expires_at_ms < Date.now()) fail("student_session_expired", 401);
  return attempt;
}

async function currentStudentQuestion(res, req, attempt) {
  if (attempt.status === "submitted") return send(res, 200, { finished: true, attemptId: attempt.id });
  const questionId = attempt.question_order[attempt.current_position];
  if (!questionId) return send(res, 409, { error: "测试进度异常，请联系老师" });
  const [questions, assignment] = await Promise.all([
    store.getQuestions(attempt.assignment_id),
    store.getAssignment(attempt.assignment_id)
  ]);
  const question = questions.find((item) => item.id === questionId);
  if (!question || !assignment) return send(res, 409, { error: "测试进度异常，请联系老师" });
  const isAudio = question.prompt_kind === "audio";
  const now = Date.now();
  const timing = await store.markPresented(attempt, questionId, !isAudio, now, Number(assignment.settings?.time_limit_sec ?? 15));
  const optionsById = attempt.option_order?.[question.id] || question.options.map((option) => option.id);
  const publicView = publicQuestion(safeQuestionRow(question), optionsById);
  const deadline = timing?.deadline_at ? new Date(timing.deadline_at).getTime() : null;
  const timeLimit = Number(assignment.settings?.time_limit_sec ?? 15);
  return send(res, 200, {
    finished: false,
    attemptId: attempt.id,
    title: assignment.title,
    position: attempt.current_position + 1,
    totalCount: attempt.total_count,
    playCount: attempt.current_play_count,
    audioEnded: Boolean(attempt.current_audio_ended_at),
    maxPlays: Number(assignment.settings?.max_plays ?? 2),
    timeLimitSec: timeLimit,
    remainingSec: deadline == null ? null : Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
    deadlineAt: deadline == null ? null : new Date(deadline).toISOString(),
    question: publicView
  });
}

async function studentEvent(req, res, body) {
  const attempt = await studentAttempt(req);
  const questionId = String(body.questionId || "");
  if (attempt.status !== "in_progress" || attempt.question_order[attempt.current_position] !== questionId) return send(res, 409, { error: "当前题目已变化，请刷新页面" });
  const now = Date.now();
  if (body.event === "play") {
    const data = await store.recordPlay(attempt, questionId, now);
    return send(res, 200, { playCount: data.play_count });
  }
  if (body.event === "audio_ended") {
    const data = await store.recordAudioEnd(attempt, questionId, now);
    return send(res, 200, { deadlineAt: data.deadline_at || null });
  }
  return send(res, 422, { error: "无效的音频事件" });
}

async function studentAnswer(req, res, body) {
  const attempt = await studentAttempt(req);
  if (body.attemptId && body.attemptId !== attempt.id) return send(res, 403, { error: "当前答题会话不匹配" });
  const requestId = String(body.requestId || randomToken(12)).slice(0, 80);
  const data = await store.submitAnswer(
    attempt,
    String(body.questionId || ""),
    body.action === "answer" ? String(body.selectedOptionId || "") : "",
    body.action || "answer",
    hash(requestId),
    Date.now()
  );
  return send(res, 200, { finished: Boolean(data.finished), nextPosition: data.next_position, attemptId: attempt.id });
}

async function studentResult(res, attempt) {
  if (attempt.status !== "submitted") return send(res, 409, { error: "这份测试还没有提交" });
  const [assignment, questions] = await Promise.all([
    store.getAssignment(attempt.assignment_id),
    store.getQuestions(attempt.assignment_id)
  ]);
  if (!assignment) return send(res, 404, { error: "测试任务不存在" });
  const answers = attempt.answers || [];
  const result = {
    attemptId: attempt.id,
    title: assignment.title,
    studentName: attempt.student_name,
    status: attempt.status,
    correct: attempt.correct_count,
    total: attempt.total_count,
    score: Number(attempt.score),
    startedAt: attempt.started_at,
    submittedAt: attempt.submitted_at,
    durationMs: attempt.duration_ms,
    wrong: answers.filter((answer) => answer.result_status === "wrong").length,
    timeout: answers.filter((answer) => answer.result_status === "timeout").length,
    skipped: answers.filter((answer) => answer.result_status === "skipped").length
  };
  const canReview = assignment.settings?.result_visibility === "after_submission";
  if (canReview) {
    const questionMap = new Map(questions.map((question) => [question.id, question]));
    result.answers = answers.map((answer) => {
      const question = questionMap.get(answer.question_id);
      if (!question) return null;
      return {
        questionId: question.id,
        word: question.word,
        meaning: question.meaning_zh,
        questionType: question.question_type,
        resultStatus: answer.result_status,
        selected: question.options.find((option) => option.id === answer.selected_option_id)?.label || "",
        correct: question.options.find((option) => option.id === question.correct_option_id)?.label || "",
        isCorrect: answer.is_correct
      };
    }).filter(Boolean);
  }
  return send(res, 200, result);
}

async function teacherClose(req, res, teacher, body) {
  const id = String(body.assignmentId || "");
  if (!id) return send(res, 422, { error: "任务编号缺失" });
  await store.closeAssignment(id, teacher.id, new Date().toISOString());
  return send(res, 200, { status: "closed" });
}

const conflictCodes = new Set([
  "play_limit_reached", "timer_not_expired", "question_order_conflict",
  "invalid_option", "attempt_closed", "attempt_complete", "audio_not_ready",
  "audio_not_started", "assignment_not_publishable", "questions_incomplete",
  "assignment_not_closable"
]);

async function handler(req, res) {
  try {
    const url = requestUrl(req);
    const body = await readBody(req);
    const action = url.searchParams.get("action") || body.action || "";
    if (req.method === "POST") requireSameOrigin(req);

    if (action === "teacher.login" && req.method === "POST") return await teacherLogin(req, res, body);
    if (action === "teacher.logout" && req.method === "POST") {
      res.setHeader("Set-Cookie", clearTeacherCookies(req));
      return send(res, 200, { ok: true });
    }
    if (action === "teacher.me" && req.method === "GET") {
      const teacher = await currentTeacher(req, res);
      return teacher ? send(res, 200, { user: teacher }) : send(res, 401, { error: "teacher_auth_required" });
    }
    if (action.startsWith("teacher.") && action !== "teacher.login" && action !== "teacher.logout" && action !== "teacher.me") {
      const teacher = await requireTeacher(req, res);
      if (action === "teacher.assignments" && req.method === "GET") return await listAssignments(req, res, teacher);
      if (action === "teacher.create" && req.method === "POST") return await createAssignment(req, res, teacher, body);
      if (action === "teacher.publish" && req.method === "POST") return await publishAssignment(req, res, teacher, body);
      if (action === "teacher.link" && req.method === "POST") return await rotateAssignmentLink(req, res, teacher, body);
      if (action === "teacher.close" && req.method === "POST") return await teacherClose(req, res, teacher, body);
      if (action === "teacher.detail" && req.method === "GET") return await teacherDetail(req, res, teacher, url.searchParams.get("id"));
      if (action === "teacher.export" && req.method === "GET") return await exportAssignment(req, res, teacher, url.searchParams.get("id"), url.searchParams.get("kind"));
    }
    if (action === "student.join" && req.method === "GET") return await studentJoin(res, url.searchParams.get("token"));
    if (action === "student.start" && req.method === "POST") return await studentStart(req, res, body);
    if (action === "student.current" && req.method === "GET") {
      const attempt = await studentAttempt(req);
      if (url.searchParams.get("attemptId") && url.searchParams.get("attemptId") !== attempt.id) return send(res, 403, { error: "当前答题会话不匹配" });
      return await currentStudentQuestion(res, req, attempt);
    }
    if (action === "student.event" && req.method === "POST") return await studentEvent(req, res, body);
    if (action === "student.answer" && req.method === "POST") return await studentAnswer(req, res, body);
    if (action === "student.result" && req.method === "GET") {
      const attempt = await studentAttempt(req);
      if (url.searchParams.get("attemptId") && url.searchParams.get("attemptId") !== attempt.id) return send(res, 403, { error: "当前答题会话不匹配" });
      return await studentResult(res, attempt);
    }
    return send(res, 404, { error: "找不到这个接口" });
  } catch (error) {
    const status = error.status ||
      (error.message === "origin_forbidden" ? 403 :
        error.message === "server_configuration_missing" ? 503 :
          error.message === "teacher_auth_required" || error.message === "student_session_required" || error.message === "student_session_expired" ? 401 :
            error.message === "assignment_not_found" || error.message === "attempt_not_found" ? 404 :
              conflictCodes.has(error.message) ? 409 : 500);
    const publicMessage = error.message === "teacher_password_not_configured" ? "请先设置至少 8 位的教师登录密码" :
      status === 503 ? "测评服务尚未配置" :
        status === 401 ? "请重新登录或重新进入测试" :
          status === 403 ? "没有权限访问" :
            status === 404 ? "测试任务不存在或链接已关闭" :
              error.message === "play_limit_reached" ? "本题播放次数已用完" :
                error.message === "timer_not_expired" ? "本题时间还未结束" :
                  error.message === "question_order_conflict" ? "答题顺序已变化，请刷新页面" :
                    error.message === "invalid_option" ? "选项无效，请重新作答" :
                      /audio_not_ready|audio_not_started/.test(error.message) ? "请先完整播放一次音频再确认答案" :
                        "请求没有完成，请重试";
    return send(res, status, { error: publicMessage });
  }
}

module.exports = handler;
module.exports.handler = handler;
module.exports._private = { hash, randomToken, reportCsvRows, safeQuestionRow, teacherQuestion };
