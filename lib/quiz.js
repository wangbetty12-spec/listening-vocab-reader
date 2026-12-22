const QUESTION_TYPES = ["audio_meaning", "audio_word", "meaning_word", "word_meaning"];
const SPELLING_TYPE = "audio_spelling";
const MIXED_PRACTICE_COUNTS = { audio_meaning: 0.36, audio_word: 0.18, meaning_word: 0.18, word_meaning: 0.18, [SPELLING_TYPE]: 0.1 };

const MODE_COUNTS = {
  listening: { audio_meaning: 0.7, audio_word: 0.3 },
  recognition: { meaning_word: 0.5, word_meaning: 0.5 },
  mixed: { audio_meaning: 0.4, audio_word: 0.2, meaning_word: 0.2, word_meaning: 0.2 }
};

const POS_TOKENS = ["n.", "v.", "adj.", "adv.", "prep.", "conj.", "pron.", "num.", "art.", "phrase"];

function cleanMeaning(value) {
  return String(value || "")
    .replace(/\b(?:n|v|adj|adv|prep|conj|pron|num|art)\s*\./gi, " ")
    .replace(/[；;，,、|/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function meaningKey(value) {
  return cleanMeaning(value).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
}

function posSet(value) {
  const text = String(value || "").toLowerCase();
  return new Set(POS_TOKENS.filter((token) => text.includes(token)));
}

function sharePos(a, b) {
  const left = posSet(a);
  const right = posSet(b);
  if (!left.size || !right.size) return true;
  return Array.from(left).some((token) => right.has(token));
}

function levenshtein(left, right) {
  const a = String(left).toLowerCase();
  const b = String(right).toLowerCase();
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}

function allocateCounts(total, ratios) {
  const entries = Object.entries(ratios).filter(([, ratio]) => ratio > 0);
  const ratioSum = entries.reduce((sum, [, ratio]) => sum + ratio, 0);
  const parts = entries.map(([type, ratio], order) => {
    const exact = total * ratio / ratioSum;
    return { type, order, count: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = total - parts.reduce((sum, part) => sum + part.count, 0);
  parts.slice().sort((a, b) => b.remainder - a.remainder || a.order - b.order)
    .slice(0, left).forEach((part) => { parts.find((item) => item.type === part.type).count += 1; });
  return Object.fromEntries(parts.map(({ type, count }) => [type, count]));
}

function resolveCounts(config) {
  const mode = config.mode || "listening";
  if (mode === "custom") {
    const counts = {};
    const questionTypes = config.allowSpelling ? [...QUESTION_TYPES, SPELLING_TYPE] : QUESTION_TYPES;
    for (const type of questionTypes) {
      const value = Number((config.question_counts || {})[type] || 0);
      if (!Number.isInteger(value) || value < 0) throw new Error("题型题数必须是非负整数");
      if (value) counts[type] = value;
    }
    if (!Object.keys(counts).length) throw new Error("请至少为一种题型设置题数");
    const customTotal = Object.values(counts).reduce((sum, count) => sum + count, 0);
    if (customTotal > 100) throw new Error("总题量不能超过 100 题");
    if (config.question_count !== undefined && Number(config.question_count) !== customTotal) {
      throw new Error("自选题型数量之和必须等于总题量");
    }
    return counts;
  }
  const total = Number(config.question_count || 20);
  if (!Number.isInteger(total) || total < 1 || total > 100) throw new Error("题量需为 1–100 的整数");
  const ratios = mode === "mixed" && config.allowSpelling ? MIXED_PRACTICE_COUNTS : MODE_COUNTS[mode];
  if (!ratios) throw new Error("不支持的测试模式");
  return allocateCounts(total, ratios);
}

function spellingMask(word, random) {
  const chars = [...word];
  const letterCount = chars.filter((char) => /[a-z]/i.test(char)).length;
  if (letterCount < 2) return "";
  const hintMode = ["first", "second", "first_two"][Math.floor(random() * 3)];
  const revealed = hintMode === "first" ? new Set([0]) : hintMode === "second" ? new Set([1]) : new Set([0, 1]);
  let letterIndex = 0;
  const mask = chars.map((char) => {
    if (!/[a-z]/i.test(char)) return char;
    const value = revealed.has(letterIndex) ? char.toUpperCase() : "_";
    letterIndex += 1;
    return value;
  }).join(" ");
  return mask;
}

function shuffled(items, random = Math.random) {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function candidateScore(target, candidate, type) {
  const samePos = sharePos(target.meaning, candidate.meaning);
  const posPenalty = samePos ? 0 : 18;
  if (type === "audio_meaning" || type === "word_meaning") {
    const targetKey = meaningKey(target.meaning);
    const candidateKey = meaningKey(candidate.meaning);
    if (!targetKey || targetKey === candidateKey) return Infinity;
    const overlap = Array.from(new Set(targetKey)).filter((char) => candidateKey.includes(char)).length;
    const overlapRatio = overlap / Math.max(1, Math.min(targetKey.length, candidateKey.length));
    return posPenalty + overlapRatio * 10 + Math.abs(targetKey.length - candidateKey.length) * 0.04;
  }
  const targetWord = target.word.toLowerCase();
  const candidateWord = candidate.word.toLowerCase();
  if (!candidateWord || targetWord === candidateWord) return Infinity;
  const edit = levenshtein(targetWord, candidateWord);
  const lengthPenalty = Math.abs(targetWord.length - candidateWord.length) * 0.45;
  return posPenalty + edit + lengthPenalty;
}

function makeOptions(target, candidates, type, random) {
  const display = (word) => type === "audio_meaning" || type === "word_meaning" ? cleanMeaning(word.meaning) : word.word;
  const targetValue = display(target);
  const targetKey = meaningKey(targetValue);
  const ranked = candidates
    .filter((candidate) => candidate.id !== target.id)
    .map((candidate) => ({ candidate, score: candidateScore(target, candidate, type) }))
    .filter(({ candidate, score }) => Number.isFinite(score) && display(candidate) && meaningKey(display(candidate)) !== targetKey)
    .sort((a, b) => a.score - b.score || String(a.candidate.id).localeCompare(String(b.candidate.id)));

  const unique = [];
  const seen = new Set([targetKey]);
  for (const item of ranked) {
    const key = meaningKey(display(item.candidate));
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(item.candidate);
    if (unique.length === 3) break;
  }
  if (unique.length < 3) return null;

  // Assign IDs after shuffling so no ID consistently identifies the answer.
  return shuffled([target, ...unique], random).map((word, index) => ({
    id: "option-" + index,
    label: display(word),
    isCorrect: word.id === target.id
  }));
}

function generateQuestions(words, config = {}, random = Math.random) {
  const counts = resolveCounts(config);
  const requested = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const pool = shuffled(words.filter((word) => word.word && word.meaning), random);
  const usedTargets = new Set();
  const questions = [];

  const questionTypes = config.allowSpelling ? [...QUESTION_TYPES, SPELLING_TYPE] : QUESTION_TYPES;
  for (const type of questionTypes) {
    const count = counts[type] || 0;
    let made = 0;
    const targets = type === SPELLING_TYPE
      ? pool.filter((word) => /^[a-z]+(?:[-'][a-z]+)*$/i.test(word.word) && [...word.word].filter((char) => /[a-z]/i.test(char)).length >= 2)
      : pool;
    for (const target of targets) {
      if (made >= count) break;
      if (usedTargets.has(target.id)) continue;
      const options = type === SPELLING_TYPE ? [] : makeOptions(target, pool, type, random);
      if (type !== SPELLING_TYPE && !options) continue;
      usedTargets.add(target.id);
      made += 1;
      const audio = type.startsWith("audio_");
      questions.push({
        wordId: target.id,
        unit: target.unit,
        unitTitle: target.unitTitle,
        word: target.word,
        phonetic: target.phonetic,
        meaning: target.meaning,
        audioUrl: target.audioUrl,
        type,
        promptKind: audio ? "audio" : "text",
        promptText: type === SPELLING_TYPE ? "听一听，再拼写单词" : type === "meaning_word" ? cleanMeaning(target.meaning) : type === "word_meaning" ? target.word : "",
        spellingMask: type === SPELLING_TYPE ? spellingMask(target.word, random) : "",
        options,
        correctOptionId: options.find((option) => option.isCorrect)?.id || ""
      });
    }
    if (made !== count) {
      const error = new Error("题库只能生成 " + questions.length + " / " + requested + " 道合格题目，请减少题量或增加 Unit");
      error.code = "INSUFFICIENT_QUESTIONS";
      error.generated = questions.length;
      error.requested = requested;
      throw error;
    }
  }

  return shuffled(questions, random).map((question, index) => ({
    ...question,
    position: index + 1,
    id: "q-" + (index + 1)
  }));
}

function publicQuestion(question, optionOrder) {
  const optionIds = optionOrder || question.options.map((option) => option.id);
  const byId = new Map(question.options.map((option) => [option.id, option]));
  return {
    id: question.id,
    position: question.position,
    unit: question.unit,
    type: question.type,
    promptKind: question.promptKind,
    promptText: question.promptText,
    ...(question.promptKind === "audio" ? { audioUrl: question.audioUrl } : {}),
    ...(question.type === "word_meaning" ? { word: question.word } : {}),
    options: optionIds.map((id) => {
      const option = byId.get(id);
      return option && { id: option.id, label: option.label };
    }).filter(Boolean)
  };
}

function evaluatePracticeAnswer(question, selectedOptionId) {
  if (question.type === SPELLING_TYPE) {
    const answer = String(selectedOptionId || "").trim().toLocaleLowerCase("en-US");
    return { isCorrect: answer === question.word.toLocaleLowerCase("en-US"), correctLabel: question.word };
  }
  const selected = question.options.find((option) => option.id === selectedOptionId);
  const correct = question.options.find((option) => option.isCorrect);
  return { isCorrect: Boolean(selected?.isCorrect), correctLabel: correct?.label || "" };
}

function scoreAnswers(questions, answers) {
  const answerById = new Map(answers.map((answer) => [answer.questionId, answer]));
  let correct = 0;
  let wrong = 0;
  let timeout = 0;
  let skipped = 0;
  const byType = {};
  for (const question of questions) {
    const answer = answerById.get(question.id);
    const type = byType[question.type] || (byType[question.type] = { correct: 0, presented: 0 });
    type.presented += 1;
    if (!answer || answer.status === "timeout") timeout += 1;
    else if (answer.status === "skipped") skipped += 1;
    else if (answer.isCorrect) { correct += 1; type.correct += 1; }
    else wrong += 1;
  }
  return { correct, wrong, timeout, skipped, total: questions.length, score: questions.length ? correct * 100 / questions.length : 0, byType };
}

const api = {
  QUESTION_TYPES,
  MODE_COUNTS,
  allocateCounts,
  cleanMeaning,
  evaluatePracticeAnswer,
  generateQuestions,
  spellingMask,
  publicQuestion,
  resolveCounts,
  scoreAnswers
};

if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.VocabQuiz = api;
