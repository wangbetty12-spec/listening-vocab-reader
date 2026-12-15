const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

test("PostgreSQL migration, timed answer state, idempotency and permissions", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  // Supabase provides these Auth objects and roles in the hosted project.
  await db.exec(`create schema auth; create table auth.users (id uuid primary key);
    create role anon; create role authenticated; create role service_role;`);
  await db.exec(fs.readFileSync(path.join(__dirname, "../supabase/migrations/202612150001_assessments.sql"), "utf8"));
  const passwordMigration = fs.readFileSync(path.join(__dirname, "../supabase/migrations/202612160001_teacher_password.sql"), "utf8");
  await db.exec(passwordMigration);
  await db.exec(passwordMigration); // Additive migration is safe to reapply in a preview project.
  const teacher = "00000000-0000-4000-8000-000000000001";
  await db.query("insert into auth.users (id) values ($1)", [teacher]);
  const assignment = (await db.query(`insert into assessment_assignments
    (teacher_id,title,status,settings,question_count) values ($1,'Fictional test','published',$2,4) returning id`,
    [teacher, JSON.stringify({ time_limit_sec: 15, max_plays: 2 })])).rows[0].id;
  const types = ["audio_meaning", "word_meaning", "meaning_word", "audio_word"];
  for (let index = 0; index < 4; index++) {
    await db.query(`insert into assessment_questions
      (assignment_id,id,position,word_id,unit_number,question_type,word,meaning_zh,prompt_kind,options,correct_option_id)
      values ($1,$2,$3,$4,1,$5,'example','示例',$6,$7,'a')`,
      [assignment, "q" + (index + 1), index + 1, "w" + index, types[index], types[index].startsWith("audio_") ? "audio" : "text",
        JSON.stringify(["a", "b", "c", "d"].map((id) => ({ id, label: id })))]);
  }
  const attempt = (await db.query(`insert into assessment_attempts
    (assignment_id,student_name,session_hash,session_expires_at,question_order,total_count)
    values ($1,'Fictional Student','test-session',now()+interval '1 hour',array['q1','q2','q3','q4'],4) returning id`, [assignment])).rows[0].id;
  const session = "test-session";
  const rpc = async (name, args) => (await db.query(`select ${name}(${args.map((_, index) => "$" + (index + 1)).join(",")}) as result`, args)).rows[0].result;
  const answer = (question, selected, action, key) => rpc("assessment_submit_answer", [attempt, session, question, selected, action, key]);

  await t.test("audio must finish before an answer and replay cannot reset deadline", async () => {
    await rpc("assessment_mark_presented", [attempt, session, "q1", false]);
    await assert.rejects(answer("q1", "a", "answer", "early"), /audio_not_ready/);
    await assert.rejects(rpc("assessment_record_audio_end", [attempt, session, "q1"]), /audio_not_started/);
    assert.equal(await rpc("assessment_record_play", [attempt, session, "q1"]), 1);
    const first = await rpc("assessment_record_audio_end", [attempt, session, "q1"]);
    assert.ok(first.deadline_at);
    assert.equal(await rpc("assessment_record_play", [attempt, session, "q1"]), 2);
    const replay = await rpc("assessment_record_audio_end", [attempt, session, "q1"]);
    assert.equal(replay.deadline_at, first.deadline_at);
    await assert.rejects(rpc("assessment_record_play", [attempt, session, "q1"]), /play_limit_reached/);
    await answer("q1", "a", "answer", "first");
  });
  await t.test("duplicate answer is harmless and stale audio events cannot touch the next question", async () => {
    assert.equal((await answer("q1", "a", "answer", "first")).duplicate, true);
    for (const [name, args] of [
      ["assessment_mark_presented", [attempt, session, "q1", true]],
      ["assessment_record_play", [attempt, session, "q1"]],
      ["assessment_record_audio_end", [attempt, session, "q1"]]
    ]) await assert.rejects(rpc(name, args), /question_order_conflict/);
    const row = (await db.query("select current_position,current_play_count,current_deadline_at from assessment_attempts where id=$1", [attempt])).rows[0];
    assert.equal(row.current_position, 1);
    assert.equal(row.current_play_count, 0);
    assert.equal(row.current_deadline_at, null);
  });
  await t.test("server scores wrong, timeout and skipped answers distinctly", async () => {
    await rpc("assessment_mark_presented", [attempt, session, "q2", true]);
    await assert.rejects(answer("q2", null, "timeout", "premature"), /timer_not_expired/);
    await answer("q2", "b", "answer", "wrong");
    await rpc("assessment_mark_presented", [attempt, session, "q3", true]);
    await db.query("update assessment_attempts set current_deadline_at=now()-interval '1 second' where id=$1", [attempt]);
    await answer("q3", "a", "answer", "late");
    const final = await answer("q4", null, "skip", "skip");
    assert.equal(final.finished, true);
    assert.equal(Number(final.score), 25);
    const attemptRow = (await db.query("select status,correct_count,total_count,score from assessment_attempts where id=$1", [attempt])).rows[0];
    assert.equal(attemptRow.status, "submitted");
    assert.equal(attemptRow.correct_count, 1);
    assert.equal(attemptRow.total_count, 4);
    assert.equal(Number(attemptRow.score), 25);
    const results = (await db.query("select result_status from assessment_answers where attempt_id=$1 order by question_id", [attempt])).rows.map((row) => row.result_status);
    assert.deepEqual(results, ["correct", "wrong", "timeout", "skipped"]);
  });
  await t.test("public roles cannot invoke scoring RPCs or read assessment tables", async () => {
    const rolePermissions = (await db.query(`select
      has_function_privilege('anon','assessment_submit_answer(uuid,text,text,text,text,text)','EXECUTE') as scoring,
      has_table_privilege('authenticated','assessment_attempts','SELECT') as attempts`)).rows[0];
    assert.deepEqual(rolePermissions, { scoring: false, attempts: false });
    const tables = (await db.query("select relrowsecurity from pg_class where relname in ('assessment_assignments','assessment_questions','assessment_attempts','assessment_answers')")).rows;
    assert.equal(tables.length, 4);
    assert.ok(tables.every((row) => row.relrowsecurity));
  });
  await t.test("password teacher needs no Auth user and login rate limits persist in SQL", async () => {
    await db.query(`insert into assessment_assignments (teacher_id,title) values ($1,'No Auth user required')`, ["00000000-0000-4000-8000-000000000099"]);
    const key = "a".repeat(64);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      assert.equal((await rpc("assessment_teacher_login_guard", [key, false])).allowed, true);
    }
    const denied = await rpc("assessment_teacher_login_guard", [key, false]);
    assert.equal(denied.allowed, false);
    assert.ok(denied.retry_after > 0 && denied.retry_after <= 900);
    await db.query("update assessment_teacher_login_limits set window_started_at=now()-interval '16 minutes' where key_hash=$1", [key]);
    assert.equal((await rpc("assessment_teacher_login_guard", [key, false])).allowed, true);
    await rpc("assessment_teacher_login_guard", [key, true]);
    assert.equal((await db.query("select count(*)::integer as count from assessment_teacher_login_limits where key_hash=$1", [key])).rows[0].count, 0);
    const access = (await db.query(`select
      has_function_privilege('anon','assessment_teacher_login_guard(text,boolean)','EXECUTE') as guard,
      has_table_privilege('authenticated','assessment_teacher_login_limits','SELECT') as limits`)).rows[0];
    assert.deepEqual(access, { guard: false, limits: false });
  });

});
