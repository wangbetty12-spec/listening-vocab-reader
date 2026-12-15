const crypto = require("node:crypto");
const { QUESTION_TYPES, generateQuestions, publicQuestion } = require("../lib/quiz");
const { getWords } = require("../lib/vocabulary");
const { publishableKey, supabaseAdmin, supabaseUrl } = require("../server/supabase");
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

function throwDb(error) {
  if (error) {
    const message = String(error.message || "");
    if (/play_limit_reached|timer_not_expired|question_order_conflict|invalid_option|attempt_closed|attempt_complete|audio_not_ready|audio_not_started/.test(message)) {
      const mapped = new Error(message.match(/play_limit_reached|timer_not_expired|question_order_conflict|invalid_option|attempt_closed|attempt_complete|audio_not_ready|audio_not_started/)[0]);
      mapped.status = 409;
      throw mapped;
    }
    throw new Error("database_request_failed");
  }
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

async function authRequest(path, method, body, accessToken) {
  const url = supabaseUrl() + "/auth/v1/" + path;
  const headers = { apikey: publishableKey(), "Content-Type": "application/json" };
  if (accessToken) headers.Authorization = "Bearer " + accessToken;
  const response = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { ok: false, data };
  return { ok: true, data };
}

function setTeacherCookies(res, req, session) {
  const expires = Math.max(60, Number(session.expires_in) || 3600);
  res.setHeader("Set-Cookie", [
    cookie(TEACHER_ACCESS_COOKIE, session.access_token, req, expires),
    cookie(TEACHER_REFRESH_COOKIE, session.refresh_token, req, 60 * 60 * 24 * 14)
  ]);
}

async function currentTeacher(req, res) {
  const cookies = parseCookies(req);
  let accessToken = cookies[TEACHER_ACCESS_COOKIE];
  const refreshToken = cookies[TEACHER_REFRESH_COOKIE];
  if (!accessToken && !refreshToken) return null;
  let result = accessToken ? await authRequest("user", "GET", null, accessToken) : { ok: false };
  if (!result.ok && refreshToken) {
    const refreshed = await authRequest("token?grant_type=refresh_token", "POST", { refresh_token: refreshToken });
    if (refreshed.ok) {
      setTeacherCookies(res, req, refreshed.data);
      accessToken = refreshed.data.access_token;
      result = await authRequest("user", "GET", null, accessToken);
    }
  }
  if (!result.ok || !result.data.id) return null;
  const teacherId = process.env.TEACHER_USER_ID;
  if (!teacherId || result.data.id !== teacherId) return null;
  return { id: result.data.id, email: result.data.email || "" };
}

async function requireTeacher(req, res) {
  const teacher = await currentTeacher(req, res);
  if (!teacher) {
    const error = new Error("teacher_auth_required");
    error.status = 401;
    throw error;
  }
  return teacher;
}

function isTeacherOwned(query, teacherId) {
  return query.eq("teacher_id", teacherId);
}

async function teacherLogin(req, res, body) {
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!email || !password || password.length > 256) return send(res, 422, { error: "请填写邮箱和密码" });
  const result = await authRequest("token?grant_type=password", "POST", { email, password });
  if (!result.ok || !result.data.access_token) return send(res, 401, { error: "邮箱或密码不正确" });
  const allowedId = process.env.TEACHER_USER_ID;
  if (!allowedId || result.data.user?.id !== allowedId) {
    res.setHeader("Set-Cookie", [clearCookie(TEACHER_ACCESS_COOKIE, req), clearCookie(TEACHER_REFRESH_COOKIE, req)]);
    return send(res, 403, { error: "此账号没有教师后台权限" });
  }
  setTeacherCookies(res, req, result.data);
  return send(res, 200, { user: { id: result.data.user.id, email: result.data.user.email } });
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
  try { questions = generateQuestions(getWords(unitNumbers), config); }
  catch (error) { return send(res, error.code === "INSUFFICIENT_QUESTIONS" ? 422 : 400, { error: error.message }); }

  const db = supabaseAdmin();
  const { data: assignment, error: assignmentError } = await db.from("assessment_assignments").insert({
    teacher_id: teacher.id,
    title,
    status: "draft",
    settings: config,
    question_count: questions.length
  }).select("id,title,status,settings,question_count,created_at").single();
  throwDb(assignmentError);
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
  const { error: questionsError } = await db.from("assessment_questions").insert(rows);
  if (questionsError) {
    await db.from("assessment_assignments").delete().eq("id", assignment.id).eq("teacher_id", teacher.id);
    throwDb(questionsError);
  }
  return send(res, 201, {
    assignment,
    preview: questions.map((question) => ({ ...question, correctAnswer: question.options.find((option) => option.isCorrect)?.label || "" }))
  });
}

async function publishAssignment(req, res, teacher, body) {
  const id = String(body.assignmentId || "");
  if (!id) return send(res, 422, { error: "任务编号缺失" });
  const db = supabaseAdmin();
  const { data: assignment, error: readError } = await isTeacherOwned(
    db.from("assessment_assignments").select("id,status,question_count").eq("id", id), teacher.id
  ).maybeSingle();
  throwDb(readError);
  if (!assignment) return send(res, 404, { error: "任务不存在" });
  if (assignment.status !== "draft" || assignment.question_count < 1) return send(res, 409, { error: "任务状态不允许发布" });
  const { count, error: countError } = await db.from("assessment_questions").select("id", { count: "exact", head: true }).eq("assignment_id", id);
  throwDb(countError);
  if (count !== assignment.question_count) return send(res, 409, { error: "题目快照未完整保存，暂时无法发布" });
  const token = randomToken(32);
  const { data: updated, error: updateError } = await isTeacherOwned(
    db.from("assessment_assignments").update({ status: "published", token_hash: hash(token), published_at: new Date().toISOString() }).eq("id", id).eq("status", "draft").select("id"), teacher.id
  );
  throwDb(updateError);
  if (!updated?.length) return send(res, 409, { error: "任务状态已变化，请刷新后重试" });
  return send(res, 200, { status: "published", token });
}

async function rotateAssignmentLink(req, res, teacher, body) {
  const id = String(body.assignmentId || "");
  if (!id) return send(res, 422, { error: "任务编号缺失" });
  const db = supabaseAdmin();
  const token = randomToken(32);
  const { data, error } = await isTeacherOwned(
    db.from("assessment_assignments").update({ token_hash: hash(token) }).eq("id", id).eq("status", "published").select("id"), teacher.id
  );
  throwDb(error);
  if (!data?.length) return send(res, 404, { error: "进行中的任务不存在" });
  return send(res, 200, { token });
}

async function listAssignments(req, res, teacher) {
  const db = supabaseAdmin();
  const { data: assignments, error } = await isTeacherOwned(
    db.from("assessment_assignments").select("id,title,status,settings,question_count,created_at,published_at,closed_at").order("created_at", { ascending: false }), teacher.id
  );
  throwDb(error);
  const ids = (assignments || []).map((item) => item.id);
  let attempts = [];
  if (ids.length) {
    const { data, error: attemptError } = await db.from("assessment_attempts")
      .select("assignment_id,status,score,student_name").in("assignment_id", ids);
    throwDb(attemptError);
    attempts = data || [];
  }
  const grouped = new Map();
  for (const attempt of attempts) {
    const item = grouped.get(attempt.assignment_id) || { attempts: 0, completed: 0, scores: [] };
    item.attempts += 1;
    if (attempt.status === "submitted") { item.completed += 1; item.scores.push(Number(attempt.score)); }
    grouped.set(attempt.assignment_id, item);
  }
  return send(res, 200, { assignments: assignments.map((assignment) => {
    const stats = grouped.get(assignment.id) || { attempts: 0, completed: 0, scores: [] };
    return { ...assignment, attempts: stats.attempts, completed: stats.completed, averageScore: stats.scores.length ? stats.scores.reduce((a, b) => a + b, 0) / stats.scores.length : null };
  }) });
}

async function teacherDetail(req, res, teacher, id) {
  const db = supabaseAdmin();
  const { data: assignment, error } = await isTeacherOwned(
    db.from("assessment_assignments").select("id,title,status,settings,question_count,created_at,published_at,closed_at").eq("id", id), teacher.id
  ).maybeSingle();
  throwDb(error);
  if (!assignment) return send(res, 404, { error: "任务不存在" });
  const [questionResult, attemptResult] = await Promise.all([
    db.from("assessment_questions").select("*").eq("assignment_id", id).order("position"),
    db.from("assessment_attempts").select("id,assignment_id,student_name,identity_status,status,current_position,correct_count,total_count,score,duration_ms,started_at,submitted_at").eq("assignment_id", id).order("started_at", { ascending: false })
  ]);
  throwDb(questionResult.error);
  throwDb(attemptResult.error);
  const attemptIds = (attemptResult.data || []).map((attempt) => attempt.id);
  let answers = [];
  if (attemptIds.length) {
    const answerResult = await db.from("assessment_answers").select("attempt_id,question_id,selected_option_id,result_status,is_correct,response_ms,play_count,submitted_at").in("attempt_id", attemptIds);
    throwDb(answerResult.error);
    answers = answerResult.data || [];
  }
  const answerMap = new Map();
  for (const answer of answers) {
    const current = answerMap.get(answer.attempt_id) || [];
    current.push(answer);
    answerMap.set(answer.attempt_id, current);
  }
  return send(res, 200, {
    assignment,
    questions: (questionResult.data || []).map(teacherQuestion),
    attempts: (attemptResult.data || []).map((attempt) => ({ ...attempt, answers: answerMap.get(attempt.id) || [] }))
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
  const db = supabaseAdmin();
  const { data: assignment, error } = await isTeacherOwned(
    db.from("assessment_assignments").select("id,title").eq("id", id), teacher.id
  ).maybeSingle();
  throwDb(error);
  if (!assignment) return send(res, 404, { error: "任务不存在" });
  const [questionsResult, attemptsResult] = await Promise.all([
    db.from("assessment_questions").select("*").eq("assignment_id", id).order("position"),
    db.from("assessment_attempts").select("*").eq("assignment_id", id).order("started_at", { ascending: false })
  ]);
  throwDb(questionsResult.error);
  throwDb(attemptsResult.error);
  const attempts = attemptsResult.data || [];
  if (kind === "questions" && attempts.length) {
    const { data: answerRows, error: answerError } = await db.from("assessment_answers").select("*").in("attempt_id", attempts.map((attempt) => attempt.id));
    throwDb(answerError);
    const byAttempt = new Map();
    for (const answer of answerRows || []) {
      const list = byAttempt.get(answer.attempt_id) || [];
      list.push(answer);
      byAttempt.set(answer.attempt_id, list);
    }
    attempts.forEach((attempt) => { attempt.answers = byAttempt.get(attempt.id) || []; });
  }
  const rows = reportCsvRows(kind, questionsResult.data || [], attempts);
  const safeName = assignment.title.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "assignment";
  return sendCsv(res, safeName + "-" + (kind === "questions" ? "questions" : "scores") + ".csv", csv(rows));
}

async function studentAssignmentByToken(token) {
  const { data, error } = await supabaseAdmin().from("assessment_assignments")
    .select("id,title,status,settings,question_count,published_at")
    .eq("token_hash", hash(token)).maybeSingle();
  throwDb(error);
  return data;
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
  const db = supabaseAdmin();
  const { data: questions, error } = await db.from("assessment_questions").select("id,options")
    .eq("assignment_id", assignment.id).order("position");
  throwDb(error);
  if (!questions?.length || questions.length !== assignment.question_count) return send(res, 409, { error: "这份测试暂不可用，请联系老师" });
  const order = shuffled(questions.map((question) => question.id));
  const optionOrder = Object.fromEntries(questions.map((question) => [question.id, shuffled(question.options.map((option) => option.id))]));
  const session = randomToken(32);
  const { data: attempt, error: insertError } = await db.from("assessment_attempts").insert({
    assignment_id: assignment.id,
    student_name: studentName,
    identity_status: "unverified",
    session_hash: hash(session),
    session_expires_at: new Date(Date.now() + SESSION_SECONDS * 1000).toISOString(),
    question_order: order,
    option_order: optionOrder,
    current_position: 0,
    current_play_count: 0,
    total_count: questions.length
  }).select("id,status,total_count,current_position").single();
  throwDb(insertError);
  res.setHeader("Set-Cookie", cookie(STUDENT_SESSION_COOKIE, session, req, SESSION_SECONDS));
  return send(res, 201, { attemptId: attempt.id, status: attempt.status, totalCount: attempt.total_count, title: assignment.title });
}

async function studentAttempt(req) {
  const session = parseCookies(req)[STUDENT_SESSION_COOKIE];
  if (!session) {
    const error = new Error("student_session_required"); error.status = 401; throw error;
  }
  const { data: attempt, error } = await supabaseAdmin().from("assessment_attempts")
    .select("*").eq("session_hash", hash(session)).maybeSingle();
  throwDb(error);
  if (!attempt || new Date(attempt.session_expires_at).getTime() < Date.now()) {
    const err = new Error("student_session_expired"); err.status = 401; throw err;
  }
  return attempt;
}

async function currentStudentQuestion(res, req, attempt) {
  if (attempt.status === "submitted") return send(res, 200, { finished: true, attemptId: attempt.id });
  const questionId = attempt.question_order[attempt.current_position];
  if (!questionId) return send(res, 409, { error: "测试进度异常，请联系老师" });
  const db = supabaseAdmin();
  const [{ data: question, error: questionError }, { data: assignment, error: assignmentError }] = await Promise.all([
    db.from("assessment_questions").select("*").eq("assignment_id", attempt.assignment_id).eq("id", questionId).single(),
    db.from("assessment_assignments").select("title,settings").eq("id", attempt.assignment_id).single()
  ]);
  throwDb(questionError); throwDb(assignmentError);
  const isAudio = question.prompt_kind === "audio";
  const { data: timing, error: timingError } = await db.rpc("assessment_mark_presented", {
    p_attempt_id: attempt.id,
    p_session_hash: attempt.session_hash,
    p_question_id: questionId,
    p_start_timer: !isAudio
  });
  throwDb(timingError);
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
  const action = body.event;
  let result;
  if (action === "play") {
    const { data, error } = await supabaseAdmin().rpc("assessment_record_play", { p_attempt_id: attempt.id, p_session_hash: attempt.session_hash, p_question_id: questionId });
    throwDb(error); result = { playCount: data };
  } else if (action === "audio_ended") {
    const { data, error } = await supabaseAdmin().rpc("assessment_record_audio_end", { p_attempt_id: attempt.id, p_session_hash: attempt.session_hash, p_question_id: questionId });
    throwDb(error); result = { deadlineAt: data?.deadline_at || null };
  } else {
    return send(res, 422, { error: "无效的音频事件" });
  }
  return send(res, 200, result);
}

async function studentAnswer(req, res, body) {
  const attempt = await studentAttempt(req);
  if (body.attemptId && body.attemptId !== attempt.id) return send(res, 403, { error: "当前答题会话不匹配" });
  const requestId = String(body.requestId || randomToken(12)).slice(0, 80);
  const { data, error } = await supabaseAdmin().rpc("assessment_submit_answer", {
    p_attempt_id: attempt.id,
    p_session_hash: attempt.session_hash,
    p_question_id: String(body.questionId || ""),
    p_selected_option_id: body.action === "answer" ? String(body.selectedOptionId || "") : null,
    p_action: body.action || "answer",
    p_idempotency_key: requestId
  });
  throwDb(error);
  return send(res, 200, { finished: Boolean(data?.finished), nextPosition: data?.next_position, attemptId: attempt.id });
}

async function studentResult(req, res, attempt) {
  if (attempt.status !== "submitted") return send(res, 409, { error: "这份测试还没有提交" });
  const db = supabaseAdmin();
  const [{ data: assignment, error: assignmentError }, { data: answers, error: answersError }, { data: questions, error: questionsError }] = await Promise.all([
    db.from("assessment_assignments").select("title,settings,status").eq("id", attempt.assignment_id).single(),
    db.from("assessment_answers").select("*").eq("attempt_id", attempt.id).order("submitted_at"),
    db.from("assessment_questions").select("*").eq("assignment_id", attempt.assignment_id).order("position")
  ]);
  throwDb(assignmentError); throwDb(answersError); throwDb(questionsError);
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
    wrong: (answers || []).filter((answer) => answer.result_status === "wrong").length,
    timeout: (answers || []).filter((answer) => answer.result_status === "timeout").length,
    skipped: (answers || []).filter((answer) => answer.result_status === "skipped").length
  };
  const canReview = assignment.settings?.result_visibility === "after_submission" && attempt.status === "submitted";
  if (canReview) {
    const questionMap = new Map((questions || []).map((question) => [question.id, question]));
    result.answers = (answers || []).map((answer) => {
      const question = questionMap.get(answer.question_id);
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
    });
  }
  return send(res, 200, result);
}

async function teacherClose(req, res, teacher, body) {
  const id = String(body.assignmentId || "");
  const { error } = await isTeacherOwned(
    supabaseAdmin().from("assessment_assignments").update({ status: "closed", closed_at: new Date().toISOString() }).eq("id", id).eq("status", "published"), teacher.id
  );
  throwDb(error);
  return send(res, 200, { status: "closed" });
}

async function handler(req, res) {
  try {
    const url = requestUrl(req);
    const body = await readBody(req);
    const action = url.searchParams.get("action") || body.action || "";
    if (req.method === "POST") requireSameOrigin(req);

    if (action === "teacher.login" && req.method === "POST") return await teacherLogin(req, res, body);
    if (action === "teacher.logout" && req.method === "POST") {
      res.setHeader("Set-Cookie", [clearCookie(TEACHER_ACCESS_COOKIE, req), clearCookie(TEACHER_REFRESH_COOKIE, req)]);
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
      return await studentResult(req, res, attempt);
    }
    return send(res, 404, { error: "找不到这个接口" });
  } catch (error) {
    const status = error.status || (error.message === "origin_forbidden" ? 403 : error.message === "server_configuration_missing" ? 503 : /teacher_auth_required|student_session_required|student_session_expired/.test(error.message) ? 401 : 500);
    const publicMessage = status === 503 ? "测评服务尚未配置" : status === 401 ? "请重新登录或重新进入测试" : status === 403 ? "没有权限访问" : error.message === "play_limit_reached" ? "本题播放次数已用完" : error.message === "timer_not_expired" ? "本题时间还未结束" : error.message === "question_order_conflict" ? "答题顺序已变化，请刷新页面" : error.message === "invalid_option" ? "选项无效，请重新作答" : /audio_not_ready|audio_not_started/.test(error.message) ? "请先完整播放一次音频再确认答案" : "请求没有完成，请重试";
    return send(res, status, { error: publicMessage });
  }
}

module.exports = handler;
module.exports.handler = handler;
module.exports._private = { hash, randomToken, reportCsvRows, safeQuestionRow, teacherQuestion };
