(function () {
  const byId = (id) => document.getElementById(id);
  const state = {
    official: false,
    taskToken: "",
    attemptId: "",
    assignment: null,
    question: null,
    position: 0,
    total: 0,
    selected: "",
    playCount: 0,
    maxPlays: 0,
    practiceQuestions: [],
    practiceAnswers: [],
    practiceIndex: 0,
    feedbackTimer: null,
    practiceTimerId: null,
    practiceDeadline: null,
    practiceTimedOut: false,
    feedbackShown: false,
    timerDeadline: null,
    timerId: null,
    timeoutSent: false,
    submitting: false,
    audioReady: false,
    pendingSubmission: null
  };

  const setupScreen = byId("setupScreen");
  const practiceForm = byId("practiceForm");
  const joinForm = byId("joinForm");
  const questionScreen = byId("questionScreen");
  const resultScreen = byId("resultScreen");
  const message = byId("statusMessage");
  const audio = byId("assessmentAudio");

  function setMessage(text, isError) {
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle("error", Boolean(isError));
  }

  async function request(action, method, body, query) {
    const suffix = query ? "&" + new URLSearchParams(query).toString() : "";
    const response = await fetch("/api/assessment?action=" + encodeURIComponent(action) + suffix, {
      method: method || "GET",
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const type = response.headers.get("content-type") || "";
    const result = type.includes("application/json") ? await response.json() : {};
    if (!response.ok) throw new Error(result.error || "请求没有完成，请稍后重试");
    return result;
  }

  function wordsForUnits(unitNumbers) {
    const selected = new Set(unitNumbers.map(Number));
    return (window.VOCAB_UNITS || []).filter((unit) => selected.has(Number(unit.unit))).flatMap((unit) => unit.words.map((word) => ({
      id: "unit-" + unit.unit + "-word-" + String(word.no).padStart(2, "0"),
      unit: Number(unit.unit),
      unitTitle: unit.title || "Unit " + unit.unit,
      no: String(word.no),
      word: word.word,
      phonetic: word.phonetic || "",
      meaning: word.meaning || "",
      audioUrl: word.audio || "audio/unit-" + String(unit.unit).padStart(2, "0") + "/" + word.no + "-" + word.word.replace(/[^A-Za-z0-9-]/g, "") + ".mp3"
    })));
  }

  function renderUnitChoices(container, name, checkedUnits) {
    container.innerHTML = "";
    (window.VOCAB_UNITS || []).forEach((unit, index) => {
      const label = document.createElement("label");
      label.className = "unit-choice";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = name;
      input.value = String(unit.unit);
      input.checked = checkedUnits.includes(Number(unit.unit)) || (!checkedUnits.length && index === 0);
      const text = document.createElement("span");
      text.textContent = unit.title || "Unit " + unit.unit;
      label.append(input, text);
      container.appendChild(label);
    });
  }

  function selectedUnits(container) {
    return Array.from(container.querySelectorAll("input:checked")).map((input) => Number(input.value));
  }

  function selectedMode(form) {
    return form.querySelector('input[name="mode"]:checked')?.value || "listening";
  }

  function customCounts(container) {
    return Object.fromEntries(Array.from(container.querySelectorAll("[data-question-type]")).map((input) => [input.dataset.questionType, Number(input.value || 0)]));
  }

  function showScreen(screen) {
    setupScreen.hidden = screen !== "setup";
    questionScreen.hidden = screen !== "question";
    resultScreen.hidden = screen !== "result";
  }

  function stopTimer() {
    if (state.timerId) window.clearInterval(state.timerId);
    state.timerId = null;
  }

  function stopPracticeTimer() {
    if (state.practiceTimerId) window.clearInterval(state.practiceTimerId);
    state.practiceTimerId = null;
    state.practiceDeadline = null;
  }

  function updatePracticeTimer() {
    if (!state.practiceDeadline) return;
    const remaining = Math.max(0, Math.ceil((state.practiceDeadline - Date.now()) / 1000));
    const timer = byId("questionTimer");
    timer.hidden = false;
    timer.textContent = "剩余 " + Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0");
    timer.classList.toggle("urgent", remaining <= 60);
    if (remaining <= 0) {
      stopPracticeTimer();
      state.practiceTimedOut = true;
      state.practiceQuestions.forEach((question, index) => {
        if (!state.practiceAnswers[index]) state.practiceAnswers[index] = { question, selected: "", isCorrect: false };
      });
      state.practiceIndex = state.practiceQuestions.length;
      renderLocalResult();
    }
  }

  function startPracticeTimer(seconds) {
    stopPracticeTimer();
    if (!seconds) return;
    state.practiceDeadline = Date.now() + seconds * 1000;
    updatePracticeTimer();
    state.practiceTimerId = window.setInterval(updatePracticeTimer, 250);
  }

  function getAudioUrl(relative) {
    if (!relative) return "";
    return new URL(relative, window.location.href).href;
  }

  async function playWord(word, officialQuestion) {
    const button = byId("questionPlayButton");
    const hint = byId("questionHint");
    if (!word?.audioUrl) throw new Error("这道题没有可播放的音频");
    if (state.official && state.maxPlays > 0 && state.playCount >= state.maxPlays) return;
    let playRegistered = Promise.resolve();
    button.disabled = true;
    button.classList.add("is-playing");
    hint.textContent = "正在播放音频…";
    audio.pause();
    audio.currentTime = 0;
    audio.src = getAudioUrl(word.audioUrl);
    audio.load();
    audio.onended = async function () {
      button.classList.remove("is-playing");
      hint.textContent = "播放结束。选出你听到的单词或意思。";
      if (state.official && officialQuestion) {
        try {
          await playRegistered;
          const event = await request("student.event", "POST", { event: "audio_ended", questionId: officialQuestion.id, attemptId: state.attemptId });
          if (state.question?.id !== officialQuestion.id) return;
          state.audioReady = true;
          byId("nextButton").disabled = !state.selected || state.submitting;
          if (event.deadlineAt) startTimer(new Date(event.deadlineAt).getTime());
        } catch (error) { setMessage(error.message, true); }
      }
    };
    audio.onerror = function () {
      button.classList.remove("is-playing");
      hint.textContent = "本地音频无法播放。请联系老师检查音量或刷新页面。";
    };
    try {
      await audio.play();
    } catch (error) {
      button.classList.remove("is-playing");
      updatePlayCount();
      hint.textContent = "浏览器未能播放音频，请检查音量后重试。本次未消耗播放次数。";
      throw new Error("音频无法播放，请检查设备音量并重试");
    }
    if (state.official && officialQuestion) {
      playRegistered = request("student.event", "POST", { event: "play", questionId: officialQuestion.id, attemptId: state.attemptId });
      try {
        const event = await playRegistered;
        if (state.question?.id !== officialQuestion.id) return;
        state.playCount = Number(event.playCount || state.playCount + 1);
      } catch (error) {
        audio.pause();
        button.classList.remove("is-playing");
        updatePlayCount();
        throw error;
      }
    } else state.playCount += 1;
    updatePlayCount();
  }

  function updatePlayCount() {
    const count = byId("playCount");
    count.textContent = state.maxPlays === 0 ? "已播放 " + state.playCount + " 次" : state.playCount + " / " + state.maxPlays + " 次";
    byId("questionPlayButton").disabled = state.official && state.maxPlays > 0 && state.playCount >= state.maxPlays;
  }

  function startTimer(deadline) {
    stopTimer();
    if (!deadline) return;
    state.timerDeadline = deadline;
    state.timeoutSent = false;
    const timer = byId("questionTimer");
    timer.hidden = false;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((state.timerDeadline - Date.now()) / 1000));
      timer.textContent = "00:" + String(remaining).padStart(2, "0");
      timer.classList.toggle("urgent", remaining <= 5);
      if (remaining <= 0 && state.official && !state.timeoutSent) {
        state.timeoutSent = true;
        stopTimer();
        submitOfficialAnswer("timeout", "").catch(() => {
          state.timeoutSent = false;
          window.setTimeout(() => startTimer(Date.now() + 500), 500);
        });
      }
    };
    tick();
    state.timerId = window.setInterval(tick, 250);
  }

  function renderQuestion(question, position, total, options, isOfficial) {
    if (state.feedbackTimer) window.clearTimeout(state.feedbackTimer);
    state.feedbackTimer = null;
    audio.pause();
    audio.onended = null;
    audio.onerror = null;
    stopTimer();
    state.timerDeadline = null;
    state.question = question;
    state.position = position;
    state.total = total;
    state.selected = "";
    state.feedbackShown = false;
    state.submitting = false;
    state.audioReady = !isOfficial || question.promptKind !== "audio" || Boolean(question.audioEnded);
    state.pendingSubmission = null;
    state.timeoutSent = false;
    byId("questionProgress").textContent = (isOfficial ? state.assignment?.title + " · " : "") + "第 " + position + " / " + total + " 题";
    byId("progressBar").style.width = Math.round(position * 100 / Math.max(1, total)) + "%";
    byId("questionTimer").hidden = true;
    const prompt = byId("questionPrompt");
    const isSpelling = question.type === "audio_spelling";
    prompt.textContent = isSpelling ? "听一听，再拼写单词" : question.promptKind === "audio" ? "听一听，再选择答案" : question.promptText || "请选择正确答案";
    const playButton = byId("questionPlayButton");
    playButton.hidden = question.promptKind !== "audio";
    playButton.classList.remove("is-playing");
    const spellingWrap = byId("spellingAnswerWrap");
    const spellingInput = byId("spellingAnswer");
    spellingWrap.hidden = !isSpelling;
    spellingInput.disabled = !isSpelling;
    spellingInput.value = "";
    spellingInput.classList.remove("answer-correct", "answer-wrong");
    byId("spellingLetterHint").textContent = isSpelling ? question.spellingMask : "";
    if (question.promptKind === "audio") {
      state.playCount = Number(question.playCount || 0);
      state.maxPlays = Number(question.maxPlays ?? (isOfficial ? 2 : 0));
      updatePlayCount();
    } else {
      state.playCount = 0;
      state.maxPlays = 0;
    }
    const optionList = byId("optionList");
    optionList.innerHTML = "";
    optionList.hidden = isSpelling;
    (options || question.options || []).forEach((option, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "option-button";
      button.setAttribute("aria-pressed", "false");
      button.dataset.optionId = option.id;
      const letter = document.createElement("span");
      letter.className = "option-letter";
      letter.textContent = String.fromCharCode(65 + index);
      const text = document.createElement("span");
      text.textContent = option.label;
      button.append(letter, text);
      button.addEventListener("click", () => selectOption(option.id));
      optionList.appendChild(button);
    });
    byId("questionHint").textContent = isSpelling
      ? "按提示输入完整拼写，大小写不影响判定。"
      : question.promptKind === "audio" && isOfficial
      ? "倒计时从首次播放结束后开始。"
      : isOfficial && question.timeLimitSec ? "选择一个答案后继续。" : "选择一个答案后查看反馈。";
    byId("nextButton").textContent = isOfficial ? "确认并继续" : "确认答案";
    byId("nextButton").disabled = true;
    byId("skipButton").hidden = !isOfficial;
    byId("skipButton").disabled = false;
    byId("quitButton").hidden = isOfficial;
    showScreen("question");
    window.scrollTo(0, 0);
  }

  function selectOption(id) {
    state.selected = id;
    document.querySelectorAll(".option-button").forEach((button) => {
      const selected = button.dataset.optionId === id;
      button.setAttribute("aria-pressed", String(selected));
      if (selected) button.focus();
    });
    byId("nextButton").disabled = state.submitting || !state.audioReady;
  }

  function setupQuestionAudio(question, autoplay = false) {
    const button = byId("questionPlayButton");
    button.onclick = null;
    if (question.promptKind !== "audio") return;
    const play = () => {
      if (state.question !== question || state.submitting) return;
      return playWord({ audioUrl: question.audioUrl }, state.official ? question : null).catch((error) => {
        if (state.question === question) setMessage(error.message + "，请点击“播放单词”重试。", true);
      });
    };
    button.onclick = play;
    if (autoplay && (!state.official || state.playCount === 0)) void play();
  }

  function renderLocalQuestion(autoplay = false) {
    const question = state.practiceQuestions[state.practiceIndex];
    if (!question) {
      audio.pause();
      audio.onended = null;
      return renderLocalResult();
    }
    renderQuestion(question, state.practiceIndex + 1, state.practiceQuestions.length, question.options, false);
    if (state.practiceDeadline) updatePracticeTimer();
    byId("nextButton").textContent = "确认答案";
    setupQuestionAudio(question, autoplay);
  }

  function recordLocalAnswer() {
    const question = state.practiceQuestions[state.practiceIndex];
    const { isCorrect, correctLabel } = window.VocabQuiz.evaluatePracticeAnswer(question, state.selected);
    state.practiceAnswers[state.practiceIndex] = { question, selected: state.selected, isCorrect };
    byId("questionHint").textContent = isCorrect
      ? question.type === "audio_spelling" ? "拼写正确。" : "答对了。"
      : (question.type === "audio_spelling" ? "拼写错误。正确答案：" : "这题答错了。正确答案：") + correctLabel;
    if (question.type === "audio_spelling") {
      const input = byId("spellingAnswer");
      input.classList.add(isCorrect ? "answer-correct" : "answer-wrong");
      input.disabled = true;
    } else {
      document.querySelectorAll(".option-button").forEach((button) => {
        const option = question.options.find((item) => item.id === button.dataset.optionId);
        if (option?.isCorrect) button.classList.add("answer-correct");
        else if (button.dataset.optionId === state.selected) button.classList.add("answer-wrong");
        button.disabled = true;
      });
    }
    state.feedbackShown = true;
    if (isCorrect) {
      byId("nextButton").textContent = state.practiceIndex + 1 >= state.practiceQuestions.length ? "即将查看结果…" : "即将进入下一题…";
      byId("nextButton").disabled = true;
    } else {
      byId("nextButton").textContent = state.practiceIndex + 1 >= state.practiceQuestions.length ? "查看结果" : "下一题";
    }
    return isCorrect;
  }

  async function submitOfficialAnswer(action, selectedOptionId) {
    if (state.submitting) return;
    if (action === "answer" && !state.audioReady) throw new Error("请先完整播放一次音频再确认答案");
    state.submitting = true;
    stopTimer();
    audio.pause();
    audio.onended = null;
    byId("nextButton").disabled = true;
    byId("skipButton").disabled = true;
    const pending = state.pendingSubmission;
    const requestId = pending && pending.questionId === state.question.id && pending.action === action && pending.selectedOptionId === selectedOptionId
      ? pending.requestId
      : window.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(16).slice(2);
    state.pendingSubmission = { questionId: state.question.id, action, selectedOptionId, requestId };
    try {
      const result = await request("student.answer", "POST", {
        attemptId: state.attemptId, questionId: state.question.id, selectedOptionId, action, requestId
      });
      if (result.finished) return await loadOfficialResult();
      await loadOfficialQuestion(true);
    } catch (error) {
      state.submitting = false;
      byId("nextButton").disabled = !state.selected || !state.audioReady;
      byId("skipButton").disabled = false;
      setMessage(error.message + "，可以重试；也可以刷新以恢复已保存的进度。", true);
      if (/刷新|顺序/.test(error.message)) await loadOfficialQuestion().catch(() => {});
      else if (state.timerDeadline && !state.timeoutSent) startTimer(state.timerDeadline);
      throw error;
    } finally {
      state.submitting = false;
    }
  }

  async function loadOfficialQuestion(autoplay = false) {
    const result = await request("student.current", "GET", null, { attemptId: state.attemptId });
    if (result.finished) return loadOfficialResult();
    state.assignment = state.assignment || { title: result.title || "词汇测试" };
    if (result.title) state.assignment.title = result.title;
    state.total = result.totalCount;
    state.position = result.position;
    state.playCount = result.playCount;
    state.maxPlays = result.maxPlays;
    state.assignment = state.assignment || { title: result.title };
    const question = { ...result.question, playCount: result.playCount, maxPlays: result.maxPlays, timeLimitSec: result.timeLimitSec, audioEnded: result.audioEnded };
    renderQuestion(question, result.position, result.totalCount, question.options, true);
    if (result.deadlineAt) startTimer(new Date(result.deadlineAt).getTime());
    else if (result.remainingSec !== null && result.remainingSec !== undefined) startTimer(Date.now() + Number(result.remainingSec) * 1000);
    else if (question.promptKind !== "audio" && result.timeLimitSec > 0) startTimer(Date.now() + Number(result.timeLimitSec) * 1000);
    setupQuestionAudio(question, autoplay);
  }

  async function loadOfficialResult() {
    stopTimer();
    const result = await request("student.result", "GET", null, { attemptId: state.attemptId });
    state.assignment = state.assignment || { title: result.title };
    byId("resultTitle").textContent = result.title || "测试结果";
    byId("resultScore").textContent = Number(result.score).toFixed(1) + "%";
    byId("resultSubline").textContent = result.studentName + " · " + result.correct + " / " + result.total + " 题答对";
    const stats = byId("resultStats");
    stats.innerHTML = "";
    [
      [result.correct, "答对"],
      [result.wrong ?? "—", "答错"],
      [result.timeout ?? "—", "超时"],
      [result.skipped ?? "—", "跳过"],
      [formatDuration(result.durationMs), "用时"]
    ].forEach(([value, label]) => stats.appendChild(statCard(value, label)));
    const note = byId("resultVisibilityNote");
    note.textContent = Array.isArray(result.answers) ? "下面可以复习本次错题。" : "老师设置为仅显示分数；提交后，教师后台可查看逐题记录。";
    renderReview((result.answers || []).filter((answer) => !answer.isCorrect));
    byId("restartButton").hidden = true;
    showScreen("result");
    window.scrollTo(0, 0);
  }

  function renderLocalResult() {
    if (state.feedbackTimer) window.clearTimeout(state.feedbackTimer);
    state.feedbackTimer = null;
    stopPracticeTimer();
    stopTimer();
    const answers = state.practiceAnswers.filter(Boolean);
    const correct = answers.filter((item) => item.isCorrect).length;
    const total = state.practiceQuestions.length;
    byId("resultTitle").textContent = "自由练习完成";
    byId("resultScore").textContent = (total ? Math.round(correct * 100 / total) : 0) + "%";
    byId("resultSubline").textContent = correct + " / " + total + " 题答对 · 成绩仅保存在当前页面";
    const stats = byId("resultStats");
    stats.innerHTML = "";
    [ [correct, "答对"], [total - correct, "答错"] ].forEach(([value, label]) => stats.appendChild(statCard(value, label)));
    byId("resultVisibilityNote").textContent = state.practiceTimedOut
      ? "时间到，未完成的题目按未作答计入。自由练习不会进入教师成绩。"
      : "自由练习不会进入教师成绩。可以重新选择 Unit 再练一轮。";
    renderReview(answers.filter((item) => !item.isCorrect).map((item) => ({
      word: item.question.word,
      meaning: item.question.meaning,
      selected: item.question.type === "audio_spelling" ? item.selected || "未作答" : item.question.options.find((option) => option.id === item.selected)?.label || "未作答",
      correct: item.question.type === "audio_spelling" ? item.question.word : item.question.options.find((option) => option.isCorrect)?.label || ""
    })));
    byId("restartButton").hidden = false;
    showScreen("result");
  }

  function statCard(value, label) {
    const div = document.createElement("div");
    div.className = "result-stat";
    const strong = document.createElement("strong"); strong.textContent = String(value);
    const span = document.createElement("span"); span.textContent = label;
    div.append(strong, span); return div;
  }

  function renderReview(items) {
    const box = byId("mistakeReview");
    box.innerHTML = "";
    box.hidden = !items.length;
    if (!items.length) return;
    const heading = document.createElement("h3"); heading.textContent = "错题复习"; box.appendChild(heading);
    items.forEach((item) => {
      const card = document.createElement("div"); card.className = "mistake-item";
      const word = document.createElement("strong"); word.textContent = item.word + (item.meaning ? " · " + item.meaning : "");
      const detail = document.createElement("span"); detail.textContent = "你的选择：" + item.selected + "；正确答案：" + item.correct;
      card.append(word, detail); box.appendChild(card);
    });
  }

  function formatDuration(milliseconds) {
    if (!Number.isFinite(Number(milliseconds))) return "—";
    const seconds = Math.max(0, Math.round(Number(milliseconds) / 1000));
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  }

  async function handleNext() {
    if (state.official) return submitOfficialAnswer("answer", state.selected).catch((error) => {
      setMessage(error.message, true);
    });
    if (!state.feedbackShown) {
      if (recordLocalAnswer()) {
        const answeredIndex = state.practiceIndex;
        state.feedbackTimer = window.setTimeout(() => {
          state.feedbackTimer = null;
          if (state.official || state.practiceIndex !== answeredIndex || !state.feedbackShown) return;
          state.practiceIndex += 1;
          renderLocalQuestion(true);
        }, 700);
      }
      return;
    }
    state.practiceIndex += 1;
    renderLocalQuestion(true);
  }

  async function startPractice(form) {
    setMessage("", false);
    const units = selectedUnits(byId("unitChoices"));
    if (!units.length) throw new Error("请至少选择一个 Unit");
    const mode = selectedMode(form);
    const config = { mode, question_count: Number(byId("questionCount").value), allowSpelling: true };
    if (mode === "custom") config.question_counts = customCounts(byId("customCounts"));
    state.practiceQuestions = window.VocabQuiz.generateQuestions(wordsForUnits(units), config);
    state.practiceAnswers = [];
    state.practiceIndex = 0;
    state.practiceTimedOut = false;
    state.official = false;
    state.assignment = null;
    byId("resultScore").textContent = "—";
    renderLocalQuestion();
    startPracticeTimer(Number(byId("practiceTimeLimit").value));
  }

  async function loadTask() {
    state.taskToken = new URLSearchParams(window.location.search).get("task") || "";
    if (!state.taskToken) return;
    state.official = true;
    practiceForm.hidden = true;
    joinForm.hidden = false;
    byId("setupTitle").textContent = "加入老师布置的测试";
    byId("setupDescription").textContent = "填写姓名或课堂昵称后开始。你的答案会保存给老师查看。";
    const result = await request("student.join", "GET", null, { token: state.taskToken });
    state.assignment = result.assignment;
    byId("assignmentTitle").textContent = result.assignment.title;
    byId("assignmentDetails").textContent = result.assignment.questionCount + " 题 · Unit " + result.assignment.unitNumbers.join(", ") + " · 每题最多播放 " + (result.assignment.maxPlays === 0 ? "不限次" : result.assignment.maxPlays + " 次");
    showScreen("setup");
  }

  async function startOfficial(token, studentName) {
    setMessage("", false);
    const testAudioWord = wordsForUnits([1])[0];
    try {
      const checkAudio = new Audio(getAudioUrl(testAudioWord.audioUrl));
      checkAudio.preload = "auto";
      await checkAudio.play();
      checkAudio.pause();
      checkAudio.currentTime = 0;
    } catch {
      setMessage("音频自检未能播放。请确认设备音量或更换浏览器后再开始。", true);
      return;
    }
    const result = await request("student.start", "POST", { token, studentName });
    state.attemptId = result.attemptId;
    state.assignment = state.assignment || { title: result.title };
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete("task");
    cleanUrl.searchParams.set("attemptId", state.attemptId);
    window.history.replaceState(null, "", cleanUrl.toString());
    await loadOfficialQuestion();
  }

  function renderResultAfterPractice() { state.practiceIndex = state.practiceQuestions.length; renderLocalResult(); }

  byId("practiceForm").addEventListener("submit", (event) => {
    event.preventDefault();
    startPractice(event.currentTarget).catch((error) => setMessage(error.message, true));
  });
  byId("joinForm").addEventListener("submit", (event) => {
    event.preventDefault();
    startOfficial(state.taskToken, byId("studentName").value.trim()).catch((error) => setMessage(error.message, true));
  });
  byId("audioCheckButton").addEventListener("click", () => {
    const word = wordsForUnits([1])[0];
    const check = new Audio(getAudioUrl(word.audioUrl));
    check.play().catch(() => {
      if (window.speechSynthesis) {
        const utterance = new SpeechSynthesisUtterance(word.word);
        utterance.lang = "en-US";
        window.speechSynthesis.speak(utterance);
        setMessage("本地测试音未播放，已尝试浏览器发音。正式测验仍会使用题目 MP3。", false);
      } else setMessage("测试音无法播放，请检查设备音量。", true);
    });
  });
  document.querySelectorAll('input[name="mode"]').forEach((input) => input.addEventListener("change", () => {
    byId("customCounts").hidden = selectedMode(practiceForm) !== "custom";
  }));
  byId("questionPlayButton").addEventListener("click", () => {});
  byId("spellingAnswer").addEventListener("input", (event) => {
    state.selected = event.currentTarget.value;
    byId("nextButton").disabled = !state.selected.trim() || state.submitting || !state.audioReady;
  });
  byId("spellingAnswer").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (!byId("nextButton").disabled) void handleNext();
  });
  byId("nextButton").addEventListener("click", handleNext);
  byId("skipButton").addEventListener("click", () => submitOfficialAnswer("skip", "").catch((error) => setMessage(error.message, true)));
  byId("quitButton").addEventListener("click", () => {
    if (state.feedbackTimer) window.clearTimeout(state.feedbackTimer);
    state.feedbackTimer = null;
    stopPracticeTimer();
    audio.pause(); stopTimer(); showScreen("setup");
  });
  byId("restartButton").addEventListener("click", () => {
    showScreen("setup");
    byId("resultScore").textContent = "—";
    window.scrollTo(0, 0);
  });
  document.addEventListener("keydown", (event) => {
    if (questionScreen.hidden) return;
    if (event.target.matches("input, textarea, select")) return;
    const keys = ["a", "b", "c", "d", "1", "2", "3", "4"];
    const index = keys.indexOf(event.key.toLowerCase());
    if (index >= 0) {
      const button = byId("optionList").children[index % 4];
      if (button) { event.preventDefault(); button.click(); }
    } else if (event.key === "Enter" && !byId("nextButton").disabled) {
      event.preventDefault(); handleNext();
    }
  });

  renderUnitChoices(byId("unitChoices"), "practiceUnit", [1]);
  byId("questionPlayButton").onclick = () => {};
  const attemptId = new URLSearchParams(window.location.search).get("attemptId");
  if (attemptId) {
    state.official = true;
    state.attemptId = attemptId;
    practiceForm.hidden = true;
    joinForm.hidden = true;
    byId("setupDescription").textContent = "正在恢复你的答题进度…";
    request("student.current", "GET", null, { attemptId }).then((result) => {
      state.assignment = { title: result.title || "词汇测试" };
      if (result.finished) return loadOfficialResult();
      state.total = result.totalCount;
      state.position = result.position;
      state.playCount = result.playCount;
      state.maxPlays = result.maxPlays;
      const question = { ...result.question, playCount: result.playCount, maxPlays: result.maxPlays, timeLimitSec: result.timeLimitSec, audioEnded: result.audioEnded };
      renderQuestion(question, result.position, result.totalCount, question.options, true);
      setupQuestionAudio(question);
      if (result.deadlineAt) startTimer(new Date(result.deadlineAt).getTime());
      return undefined;
    }).catch((error) => {
      showScreen("setup");
      setMessage(error.message + "。请重新打开老师发来的测试链接。", true);
    });
  } else {
    loadTask().catch((error) => setMessage(error.message, true));
  }
})();
