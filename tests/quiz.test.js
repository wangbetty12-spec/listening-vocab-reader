const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { getWords } = require("../lib/vocabulary");
const { allocateCounts, evaluatePracticeAnswer, generateQuestions, publicQuestion, resolveCounts, scoreAnswers, spellingMask } = require("../lib/quiz");
const { csv } = require("../server/http");

test("free practice defaults to mixed 50-question, 15-minute practice", () => {
  const html = fs.readFileSync(path.join(__dirname, "../assessment.html"), "utf8");
  assert.match(html, /name="mode" value="mixed" checked/);
  assert.match(html, /<option value="50" selected>50 题<\/option>/);
  assert.match(html, /<option value="900" selected>15 分钟<\/option>/);
});

test("mixed allocation totals correctly with stable largest-remainder ordering", () => {
  assert.deepEqual(allocateCounts(30, { audio_meaning: 0.4, audio_word: 0.2, meaning_word: 0.2, word_meaning: 0.2 }), {
    audio_meaning: 12, audio_word: 6, meaning_word: 6, word_meaning: 6
  });
  assert.equal(Object.values(allocateCounts(10, { audio_meaning: 0.7, audio_word: 0.3 })).reduce((a, b) => a + b, 0), 10);
});

test("custom question type counts must match the selected total", () => {
  const questionCounts = { audio_meaning: 7, audio_word: 3, meaning_word: 0, word_meaning: 0 };
  assert.equal(Object.values(resolveCounts({ mode: "custom", question_count: 10, question_counts: questionCounts })).reduce((a, b) => a + b, 0), 10);
  assert.throws(
    () => resolveCounts({ mode: "custom", question_count: 20, question_counts: questionCounts }),
    /自选题型数量之和必须等于总题量/
  );
});

test("mixed free practice can include spelling without changing official mixed tests", () => {
  const freeCounts = resolveCounts({ mode: "mixed", question_count: 20, allowSpelling: true });
  const officialCounts = resolveCounts({ mode: "mixed", question_count: 20 });
  assert.equal(freeCounts.audio_spelling, 2);
  assert.equal(officialCounts.audio_spelling, undefined);
  assert.equal(Object.values(freeCounts).reduce((sum, count) => sum + count, 0), 20);
});

test("spelling questions reuse word audio and reveal only selected letter hints", () => {
  const questions = generateQuestions(getWords([1]), { mode: "custom", question_count: 3, question_counts: { audio_spelling: 3 }, allowSpelling: true }, () => 0);
  assert.equal(questions.length, 3);
  for (const question of questions) {
    assert.equal(question.type, "audio_spelling");
    assert.equal(question.promptKind, "audio");
    assert.ok(question.audioUrl);
    assert.equal(question.spellingMask.replace(/[^A-Z]/g, "").length, 1);
    assert.equal(question.spellingMask.replace(/[^_]/g, "").length, question.word.length - 1);
    assert.equal(evaluatePracticeAnswer(question, question.word.toUpperCase()).isCorrect, true);
    assert.equal(evaluatePracticeAnswer(question, "wrong").correctLabel, question.word);
  }
});

test("spelling hint rotates among first letter, second letter, and first two", () => {
  assert.equal(spellingMask("garden", () => 0), "G _ _ _ _ _");
  assert.equal(spellingMask("garden", () => 0.34), "_ A _ _ _ _");
  assert.equal(spellingMask("garden", () => 0.67), "G A _ _ _ _");
});

test("mixed free practice generates spelling questions alongside the four existing types", () => {
  const questions = generateQuestions(getWords([1]), { mode: "mixed", question_count: 20, allowSpelling: true });
  assert.equal(questions.length, 20);
  assert.equal(questions.filter((question) => question.type === "audio_spelling").length, 2);
  assert.ok(new Set(questions.map((question) => question.type)).size > 1);
});

test("real Unit 1 can generate 20 mixed questions with four unique options", () => {
  const questions = generateQuestions(getWords([1]), { mode: "mixed", question_count: 20 });
  assert.equal(questions.length, 20);
  assert.equal(new Set(questions.map((question) => question.wordId)).size, 20);
  for (const question of questions) {
    assert.equal(question.options.length, 4);
    assert.equal(new Set(question.options.map((option) => option.label.toLowerCase())).size, 4);
    assert.equal(question.options.filter((option) => option.isCorrect).length, 1);
    assert.equal(question.correctOptionId, question.options.find((option) => option.isCorrect).id);
  }
});

test("correct options do not share a predictable option ID", () => {
  let seed = 42;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const questions = generateQuestions(getWords([1]), { mode: "mixed", question_count: 20 }, random);
  assert.ok(new Set(questions.map((question) => question.correctOptionId)).size > 1);
  for (const question of questions) {
    assert.equal(question.options.find((option) => option.isCorrect).id, question.correctOptionId);
  }
});

test("public question data never includes answer keys", () => {
  const [question] = generateQuestions(getWords([1]), { mode: "listening", question_count: 1 });
  const view = publicQuestion(question);
  assert.equal("correctOptionId" in view, false);
  assert.equal("isCorrect" in view.options[0], false);
  assert.equal(view.options.length, 4);
  if (question.type.startsWith("audio_")) assert.equal("word" in view, false);
});

test("practice feedback identifies correct answers and reveals the right choice on mistakes", () => {
  const question = {
    options: [
      { id: "a", label: "错项" },
      { id: "b", label: "正确项", isCorrect: true }
    ]
  };
  assert.deepEqual(evaluatePracticeAnswer(question, "b"), { isCorrect: true, correctLabel: "正确项" });
  assert.deepEqual(evaluatePracticeAnswer(question, "a"), { isCorrect: false, correctLabel: "正确项" });
});

test("server score counts wrong, timeout, and skipped answers in the denominator", () => {
  const questions = [
    { id: "q1", type: "audio_meaning", correctOptionId: "a" },
    { id: "q2", type: "audio_word", correctOptionId: "b" },
    { id: "q3", type: "word_meaning", correctOptionId: "c" },
    { id: "q4", type: "meaning_word", correctOptionId: "d" }
  ];
  const result = scoreAnswers(questions, [
    { questionId: "q1", status: "answer", isCorrect: true },
    { questionId: "q2", status: "answer", isCorrect: false },
    { questionId: "q3", status: "timeout", isCorrect: false },
    { questionId: "q4", status: "skipped", isCorrect: false }
  ]);
  assert.deepEqual({ correct: result.correct, wrong: result.wrong, timeout: result.timeout, skipped: result.skipped, total: result.total, score: result.score }, {
    correct: 1, wrong: 1, timeout: 1, skipped: 1, total: 4, score: 25
  });
  assert.equal(result.byType.audio_meaning.correct, 1);
  assert.equal(result.byType.meaning_word.correct, 0);
});

test("CSV quotes cells and neutralizes spreadsheet formulas", () => {
  const output = csv([["student", "answer"], ["=2+2", 'says "yes", please']]);
  assert.match(output, /"'=2\+2"/);
  assert.match(output, /"says ""yes"", please"/);
});


test("visual questions do not expose the answer in an audio URL", () => {
  for (const question of generateQuestions(getWords([1]), { mode: "recognition", question_count: 10 })) {
    assert.equal("audioUrl" in publicQuestion(question), false);
  }
});
