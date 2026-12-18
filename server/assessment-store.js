const { Redis } = require("@upstash/redis");

const VERCEL_STAGE = /^[a-z0-9_-]{1,30}$/i.test(process.env.VERCEL_ENV || "")
  ? process.env.VERCEL_ENV
  : "local";
const PREFIX = "emma-vocab:assessment:v1:" + VERCEL_STAGE + ":";
let redisClient;

function redis() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("server_configuration_missing");
  if (!redisClient) {
    redisClient = new Redis({ url, token, enableAutoPipelining: false });
  }
  return redisClient;
}

function key(suffix) {
  return PREFIX + suffix;
}

function parseResult(value) {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}

async function evalJson(script, keys, args) {
  const result = parseResult(await redis().eval(script, keys, args.map(String)));
  if (result && result.error) throw new Error(result.error);
  return result;
}

function assignmentKey(id) { return key("assignment:" + id); }
function questionsKey(id) { return key("questions:" + id); }
function attemptsKey(id) { return key("attempt-ids:" + id); }
function attemptKey(id) { return key("attempt:" + id); }
function tokenKey(hash) { return key("token:" + hash); }
function sessionKey(hash) { return key("session:" + hash); }

const CREATE_ASSIGNMENT = [
  "-- emma-vocab:create-assignment",
  "if redis.call('EXISTS', KEYS[1]) == 1 then return cjson.encode({error='assignment_conflict'}) end",
  "redis.call('SET', KEYS[1], ARGV[1])",
  "redis.call('SET', KEYS[2], ARGV[2])",
  "redis.call('LPUSH', KEYS[3], ARGV[3])",
  "return cjson.encode({ok=true})"
].join("\n");

const PUBLISH_ASSIGNMENT = [
  "-- emma-vocab:publish-assignment",
  "local a = redis.call('GET', KEYS[1])",
  "if not a then return cjson.encode({error='assignment_not_found'}) end",
  "a = cjson.decode(a)",
  "if a.teacher_id ~= ARGV[1] then return cjson.encode({error='assignment_not_found'}) end",
  "if a.status ~= 'draft' then return cjson.encode({error='assignment_not_publishable'}) end",
  "local q = redis.call('GET', KEYS[2])",
  "if not q or #cjson.decode(q) ~= tonumber(a.question_count) then return cjson.encode({error='questions_incomplete'}) end",
  "a.status = 'published'; a.token_hash = ARGV[2]; a.published_at = ARGV[3]",
  "redis.call('SET', KEYS[1], cjson.encode(a)); redis.call('SET', KEYS[3], a.id)",
  "return cjson.encode({ok=true,id=a.id})"
].join("\n");

const ROTATE_LINK = [
  "-- emma-vocab:rotate-link",
  "local a = redis.call('GET', KEYS[1])",
  "if not a then return cjson.encode({error='assignment_not_found'}) end",
  "a = cjson.decode(a)",
  "if a.teacher_id ~= ARGV[1] or a.status ~= 'published' then return cjson.encode({error='assignment_not_found'}) end",
  "a.token_hash = ARGV[2]; redis.call('SET', KEYS[1], cjson.encode(a)); redis.call('SET', KEYS[2], a.id)",
  "return cjson.encode({ok=true})"
].join("\n");

const CLOSE_ASSIGNMENT = [
  "-- emma-vocab:close-assignment",
  "local a = redis.call('GET', KEYS[1])",
  "if not a then return cjson.encode({error='assignment_not_found'}) end",
  "a = cjson.decode(a)",
  "if a.teacher_id ~= ARGV[1] then return cjson.encode({error='assignment_not_found'}) end",
  "if a.status ~= 'published' then return cjson.encode({error='assignment_not_closable'}) end",
  "a.status = 'closed'; a.closed_at = ARGV[2]; redis.call('SET', KEYS[1], cjson.encode(a))",
  "return cjson.encode({ok=true})"
].join("\n");

const CREATE_ATTEMPT = [
  "-- emma-vocab:create-attempt",
  "local a = redis.call('GET', KEYS[1])",
  "if not a then return cjson.encode({error='assignment_not_found'}) end",
  "a = cjson.decode(a)",
  "if a.status ~= 'published' then return cjson.encode({error='assignment_not_found'}) end",
  "local q = redis.call('GET', KEYS[2])",
  "if not q or #cjson.decode(q) ~= tonumber(a.question_count) then return cjson.encode({error='questions_incomplete'}) end",
  "if redis.call('EXISTS', KEYS[3]) == 1 then return cjson.encode({error='attempt_conflict'}) end",
  "redis.call('SET', KEYS[3], ARGV[1]); redis.call('SET', KEYS[4], ARGV[2]); redis.call('LPUSH', KEYS[5], ARGV[3])",
  "return cjson.encode({ok=true})"
].join("\n");

const MARK_PRESENTED = [
  "-- emma-vocab:mark-presented",
  "local raw = redis.call('GET', KEYS[1]); if not raw then return cjson.encode({error='attempt_not_found'}) end",
  "local a = cjson.decode(raw); local now = tonumber(ARGV[3])",
  "if a.session_hash ~= ARGV[1] or tonumber(a.session_expires_at_ms) < now then return cjson.encode({error='attempt_not_found'}) end",
  "if a.status ~= 'in_progress' then return cjson.encode({error='attempt_closed'}) end",
  "if tonumber(a.current_position) >= tonumber(a.total_count) then return cjson.encode({error='attempt_complete'}) end",
  "if a.question_order[tonumber(a.current_position)+1] ~= ARGV[2] then return cjson.encode({error='question_order_conflict'}) end",
  "if not a.current_presented_at_ms then a.current_presented_at_ms=now; a.current_presented_at=ARGV[4] end",
  "if ARGV[5] == '1' and tonumber(ARGV[6]) > 0 and not a.current_deadline_at_ms then",
  "  a.current_deadline_at_ms=tonumber(ARGV[7]); a.current_deadline_at=ARGV[8]",
  "end",
  "redis.call('SET', KEYS[1], cjson.encode(a))",
  "return cjson.encode({presented_at=a.current_presented_at,deadline_at=a.current_deadline_at})"
].join("\n");

const RECORD_PLAY = [
  "-- emma-vocab:record-play",
  "local raw=redis.call('GET',KEYS[1]); if not raw then return cjson.encode({error='attempt_not_found'}) end",
  "local a=cjson.decode(raw); local now=tonumber(ARGV[3])",
  "if a.session_hash ~= ARGV[1] or tonumber(a.session_expires_at_ms) < now then return cjson.encode({error='attempt_not_found'}) end",
  "if a.status ~= 'in_progress' then return cjson.encode({error='attempt_closed'}) end",
  "if tonumber(a.current_position) >= tonumber(a.total_count) then return cjson.encode({error='attempt_complete'}) end",
  "if a.question_order[tonumber(a.current_position)+1] ~= ARGV[2] then return cjson.encode({error='question_order_conflict'}) end",
  "local s=redis.call('GET',KEYS[2]); if not s then return cjson.encode({error='assignment_not_found'}) end",
  "local settings=cjson.decode(s).settings or {}; local max=tonumber(settings.max_plays) or 2",
  "if max > 0 and tonumber(a.current_play_count) >= max then return cjson.encode({error='play_limit_reached'}) end",
  "a.current_play_count=tonumber(a.current_play_count)+1; redis.call('SET',KEYS[1],cjson.encode(a))",
  "return cjson.encode({play_count=a.current_play_count})"
].join("\n");

const RECORD_AUDIO_END = [
  "-- emma-vocab:record-audio-end",
  "local raw=redis.call('GET',KEYS[1]); if not raw then return cjson.encode({error='attempt_not_found'}) end",
  "local a=cjson.decode(raw); local now=tonumber(ARGV[3])",
  "if a.session_hash ~= ARGV[1] or tonumber(a.session_expires_at_ms) < now then return cjson.encode({error='attempt_not_found'}) end",
  "if a.status ~= 'in_progress' then return cjson.encode({error='attempt_closed'}) end",
  "if tonumber(a.current_position) >= tonumber(a.total_count) then return cjson.encode({error='attempt_complete'}) end",
  "if a.question_order[tonumber(a.current_position)+1] ~= ARGV[2] then return cjson.encode({error='question_order_conflict'}) end",
  "if tonumber(a.current_play_count) < 1 then return cjson.encode({error='audio_not_started'}) end",
  "if not a.current_audio_ended_at_ms then a.current_audio_ended_at_ms=now; a.current_audio_ended_at=ARGV[4] end",
  "local s=redis.call('GET',KEYS[2]); if not s then return cjson.encode({error='assignment_not_found'}) end",
  "local settings=cjson.decode(s).settings or {}; local limit=tonumber(settings.time_limit_sec); if limit == nil then limit=15 end",
  "if limit > 0 and not a.current_deadline_at_ms then a.current_deadline_at_ms=tonumber(ARGV[5]); a.current_deadline_at=ARGV[6] end",
  "redis.call('SET',KEYS[1],cjson.encode(a))",
  "return cjson.encode({audio_ended_at=a.current_audio_ended_at,deadline_at=a.current_deadline_at})"
].join("\n");

const SUBMIT_ANSWER = [
  "-- emma-vocab:submit-answer",
  "local raw=redis.call('GET',KEYS[1]); if not raw then return cjson.encode({error='attempt_not_found'}) end",
  "local a=cjson.decode(raw); local now=tonumber(ARGV[4])",
  "if a.session_hash ~= ARGV[1] or tonumber(a.session_expires_at_ms) < now then return cjson.encode({error='attempt_not_found'}) end",
  "local answers=a.answers or {}",
  "for _,prior in ipairs(answers) do",
  "  if prior.idempotency_hash == ARGV[5] then return cjson.encode({duplicate=true,finished=a.status=='submitted',next_position=a.current_position}) end",
  "end",
  "if a.status ~= 'in_progress' then return cjson.encode({error='attempt_closed'}) end",
  "if tonumber(a.current_position) >= tonumber(a.total_count) then return cjson.encode({error='attempt_complete'}) end",
  "if a.question_order[tonumber(a.current_position)+1] ~= ARGV[2] then return cjson.encode({error='question_order_conflict'}) end",
  "local qrows=redis.call('GET',KEYS[2]); if not qrows then return cjson.encode({error='questions_incomplete'}) end",
  "local q=nil; for _,item in ipairs(cjson.decode(qrows)) do if item.id == ARGV[2] then q=item; break end end",
  "if not q then return cjson.encode({error='question_not_found'}) end",
  "local action=ARGV[3]; local selected=ARGV[6]; local status; local correct=false",
  "if a.current_deadline_at_ms and now >= tonumber(a.current_deadline_at_ms) then status='timeout'; selected=cjson.null",
  "elseif action == 'timeout' then return cjson.encode({error='timer_not_expired'})",
  "elseif action == 'skip' then status='skipped'; selected=cjson.null",
  "elseif action == 'answer' then",
  "  if q.prompt_kind == 'audio' and not a.current_audio_ended_at_ms then return cjson.encode({error='audio_not_ready'}) end",
  "  local valid=false; for _,option in ipairs(q.options) do if option.id == selected then valid=true; break end end",
  "  if not valid then return cjson.encode({error='invalid_option'}) end",
  "  correct=(selected == q.correct_option_id); status=correct and 'correct' or 'wrong'",
  "else return cjson.encode({error='invalid_action'}) end",
  "local base=tonumber(a.current_audio_ended_at_ms) or tonumber(a.current_presented_at_ms) or tonumber(a.started_at_ms)",
  "local response=math.max(0,now-base)",
  "local answer={id=ARGV[7],assignment_id=a.assignment_id,attempt_id=a.id,question_id=ARGV[2],selected_option_id=selected,result_status=status,is_correct=correct,response_ms=response,play_count=tonumber(a.current_play_count),idempotency_hash=ARGV[5],submitted_at=ARGV[8]}",
  "table.insert(answers,answer); a.answers=answers",
  "local next=tonumber(a.current_position)+1; local finished=next >= tonumber(a.total_count)",
  "local total=tonumber(a.correct_count)+(correct and 1 or 0)",
  "a.current_position=next; a.current_play_count=0; a.current_presented_at=nil; a.current_presented_at_ms=nil",
  "a.current_audio_ended_at=nil; a.current_audio_ended_at_ms=nil; a.current_deadline_at=nil; a.current_deadline_at_ms=nil",
  "a.correct_count=total",
  "if finished then a.status='submitted'; a.score=math.floor((10000*total/tonumber(a.total_count))+0.5)/100; a.submitted_at=ARGV[8]; a.duration_ms=math.max(0,now-tonumber(a.started_at_ms)) end",
  "redis.call('SET',KEYS[1],cjson.encode(a))",
  "return cjson.encode({duplicate=false,finished=finished,next_position=next,correct_count=total,total_count=a.total_count,score=finished and a.score or cjson.null})"
].join("\n");

const LOGIN_GUARD = [
  "-- emma-vocab:teacher-login-guard",
  "if ARGV[1] == '1' then redis.call('DEL',KEYS[1]); return cjson.encode({allowed=true,retry_after=0}) end",
  "local count=tonumber(redis.call('GET',KEYS[1]) or '0')",
  "if count >= 10 then return cjson.encode({allowed=false,retry_after=math.max(1,redis.call('TTL',KEYS[1]))}) end",
  "count=redis.call('INCR',KEYS[1]); if count == 1 then redis.call('EXPIRE',KEYS[1],900) end",
  "if count > 10 then return cjson.encode({allowed=false,retry_after=math.max(1,redis.call('TTL',KEYS[1]))}) end",
  "return cjson.encode({allowed=true,retry_after=0})"
].join("\n");

async function loginRateGuard(rateKey, reset) {
  return evalJson(LOGIN_GUARD, [key("login-rate:" + rateKey)], [reset ? "1" : "0"]);
}

async function createAssignment(assignment, questions) {
  return evalJson(CREATE_ASSIGNMENT,
    [assignmentKey(assignment.id), questionsKey(assignment.id), key("assignment-ids")],
    [JSON.stringify(assignment), JSON.stringify(questions), assignment.id]);
}

async function getAssignment(id) {
  return redis().get(assignmentKey(id));
}

async function getAssignmentByTokenHash(hash) {
  const id = await redis().get(tokenKey(hash));
  if (!id) return null;
  const assignment = await getAssignment(id);
  return assignment?.token_hash === hash ? assignment : null;
}

async function listAssignments() {
  const ids = await redis().lrange(key("assignment-ids"), 0, -1);
  return Promise.all(ids.map((id) => getAssignment(id)));
}

async function getQuestions(id) {
  return (await redis().get(questionsKey(id))) || [];
}

async function listAttemptIds(assignmentId) {
  return redis().lrange(attemptsKey(assignmentId), 0, -1);
}

async function listAttempts(assignmentId) {
  const ids = await listAttemptIds(assignmentId);
  return Promise.all(ids.map((id) => redis().get(attemptKey(id))));
}

async function publishAssignment(id, teacherId, tokenHash, publishedAt) {
  return evalJson(PUBLISH_ASSIGNMENT,
    [assignmentKey(id), questionsKey(id), tokenKey(tokenHash)],
    [teacherId, tokenHash, publishedAt]);
}

async function rotateAssignmentLink(id, teacherId, tokenHash) {
  return evalJson(ROTATE_LINK, [assignmentKey(id), tokenKey(tokenHash)], [teacherId, tokenHash]);
}

async function closeAssignment(id, teacherId, closedAt) {
  return evalJson(CLOSE_ASSIGNMENT, [assignmentKey(id)], [teacherId, closedAt]);
}

async function createAttempt(assignmentId, attempt, sessionHash) {
  return evalJson(CREATE_ATTEMPT, [
    assignmentKey(assignmentId), questionsKey(assignmentId), attemptKey(attempt.id),
    sessionKey(sessionHash), attemptsKey(assignmentId)
  ], [JSON.stringify(attempt), sessionHash, attempt.id]);
}

async function getAttempt(id) {
  return redis().get(attemptKey(id));
}

async function getAttemptBySessionHash(hash) {
  const id = await redis().get(sessionKey(hash));
  return id ? getAttempt(id) : null;
}

async function markPresented(attempt, questionId, startTimer, now, timeLimitSec = 15) {
  const limit = Number(timeLimitSec);
  const deadline = limit > 0 ? now + limit * 1000 : 0;
  return evalJson(MARK_PRESENTED, [attemptKey(attempt.id)], [
    attempt.session_hash, questionId, now, new Date(now).toISOString(),
    startTimer ? "1" : "0", limit, deadline,
    deadline ? new Date(deadline).toISOString() : ""
  ]);
}

async function recordPlay(attempt, questionId, now) {
  return evalJson(RECORD_PLAY, [attemptKey(attempt.id), assignmentKey(attempt.assignment_id)], [
    attempt.session_hash, questionId, now
  ]);
}

async function recordAudioEnd(attempt, questionId, now) {
  const assignment = await getAssignment(attempt.assignment_id);
  const limit = Number(assignment?.settings?.time_limit_sec ?? 15);
  const deadline = limit > 0 ? now + limit * 1000 : 0;
  return evalJson(RECORD_AUDIO_END, [attemptKey(attempt.id), assignmentKey(attempt.assignment_id)], [
    attempt.session_hash, questionId, now, new Date(now).toISOString(),
    deadline, deadline ? new Date(deadline).toISOString() : ""
  ]);
}

async function submitAnswer(attempt, questionId, selectedOptionId, action, idempotencyHash, now) {
  const nowIso = new Date(now).toISOString();
  return evalJson(SUBMIT_ANSWER, [attemptKey(attempt.id), questionsKey(attempt.assignment_id)], [
    attempt.session_hash, questionId, action, now, idempotencyHash,
    selectedOptionId || "", require("node:crypto").randomUUID(), nowIso
  ]);
}

module.exports = {
  PREFIX, redis, loginRateGuard, createAssignment, getAssignment, getAssignmentByTokenHash,
  listAssignments, getQuestions, listAttempts, publishAssignment, rotateAssignmentLink,
  closeAssignment, createAttempt, getAttempt, getAttemptBySessionHash, markPresented,
  recordPlay, recordAudioEnd, submitAnswer
};
