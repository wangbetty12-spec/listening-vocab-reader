(function () {
  const units = window.VOCAB_UNITS || [];
  const homeView = document.querySelector("#homeView");
  const unitView = document.querySelector("#unitView");
  const unitGrid = document.querySelector("#unitGrid");
  const wordGrid = document.querySelector("#wordGrid");
  const unitTemplate = document.querySelector("#unitCardTemplate");
  const wordTemplate = document.querySelector("#wordCardTemplate");
  const pageTitle = document.querySelector("#pageTitle");
  const wordCount = document.querySelector("#wordCount");
  const summaryText = document.querySelector("#summaryText");
  const homeBtn = document.querySelector("#homeBtn");
  const searchInput = document.querySelector("#searchInput");
  const playAllBtn = document.querySelector("#playAllBtn");
  const stopBtn = document.querySelector("#stopBtn");
  const toggleChineseBtn = document.querySelector("#toggleChineseBtn");
  const allBlindBtn = document.querySelector("#allBlindBtn");
  const starredBlindBtn = document.querySelector("#starredBlindBtn");
  const blindTestView = document.querySelector("#blindTestView");
  const blindTitle = document.querySelector("#blindTitle");
  const blindProgress = document.querySelector("#blindProgress");
  const blindPlayBtn = document.querySelector("#blindPlayBtn");
  const blindAnswer = document.querySelector("#blindAnswer");
  const blindWord = document.querySelector("#blindWord");
  const blindPhonetic = document.querySelector("#blindPhonetic");
  const blindMeaning = document.querySelector("#blindMeaning");
  const blindExpansion = document.querySelector("#blindExpansion");
  const blindHint = document.querySelector("#blindHint");
  const markUnknownBtn = document.querySelector("#markUnknownBtn");
  const masteredBtn = document.querySelector("#masteredBtn");
  const showAnswerBtn = document.querySelector("#showAnswerBtn");
  const blindNextBtn = document.querySelector("#blindNextBtn");
  const shuffleAgainBtn = document.querySelector("#shuffleAgainBtn");
  const backToStudyBtn = document.querySelector("#backToStudyBtn");
  const audioPlayer = document.querySelector("#wordAudio");

  let currentUnit = null;
  let filteredWords = [];
  let playQueue = [];
  let queueIndex = 0;
  let currentCard = null;
  let mode = "study";
  let currentView = "unit";
  let blindQueue = [];
  let blindIndex = 0;
  const audioVersion = "local-mp3-20260705";
  const STAR_STORAGE_KEY = "emma-listening-vocab-stars";
  const SEQUENCE_DELAY_MS = 2000;
  let sequenceTimer = null;
  let blindAutoplayTimer = null;
  let blindMode = "all";
  let starredWords = loadStarredWords();

  function wordUnit(word, unitOverride) {
    return unitOverride || word.sourceUnit || currentUnit;
  }

  function starKey(word, unitOverride) {
    const sourceUnit = wordUnit(word, unitOverride);
    const unitKey = sourceUnit ? sourceUnit.unit : "unknown-unit";
    return unitKey + "::" + String(word.word || "").trim().toLowerCase();
  }

  function loadStarredWords() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STAR_STORAGE_KEY) || "[]");
      return new Set(Array.isArray(saved) ? saved : []);
    } catch (error) {
      return new Set();
    }
  }

  function saveStarredWords() {
    try {
      window.localStorage.setItem(STAR_STORAGE_KEY, JSON.stringify(Array.from(starredWords)));
    } catch (error) {
      // Some file:// browser contexts restrict storage; the page remains usable without persistence.
    }
  }

  function isStarred(word, unitOverride) {
    return starredWords.has(starKey(word, unitOverride));
  }

  function setStarred(word, starred) {
    const key = starKey(word, wordUnit(word));
    if (starred) starredWords.add(key);
    else starredWords.delete(key);
    saveStarredWords();
    refreshStarButtons();
    updateWordCount();
  }

  function starredCount(unit) {
    return unit.words.filter(function (word) { return isStarred(word, unit); }).length;
  }

  function totalStarredCount() {
    return units.reduce(function (sum, unit) { return sum + starredCount(unit); }, 0);
  }

  function starredEntries() {
    return units.flatMap(function (unit) {
      return unit.words
        .filter(function (word) { return isStarred(word, unit); })
        .map(function (word) { return Object.assign({}, word, { sourceUnit: unit }); });
    });
  }

  function updateWordCount() {
    if (currentUnit) {
      wordCount.textContent = currentView === "starred"
        ? currentUnit.words.length + " starred words"
        : currentUnit.words.length + " words · " + starredCount(currentUnit) + " starred";
    }
  }

  function refreshStarButtons() {
    document.querySelectorAll(".word-card").forEach(function (card) {
      const index = Number(card.dataset.wordIndex);
      const word = filteredWords[index];
      const button = card.querySelector(".star-button");
      if (!word || !button) return;
      const starred = isStarred(word);
      button.textContent = starred ? "★" : "☆";
      button.title = starred ? "取消星标" : "标记为不熟词";
      button.setAttribute("aria-pressed", String(starred));
    });
  }

  function label(unit) { return unit.title || "Unit " + unit.unit; }
  function padded(unit) { return String(unit.unit).padStart(2, "0"); }
  function cleanWord(word) { return word.replace(/[^A-Za-z0-9-]/g, ""); }
  function audioPath(unit, word) {
    const path = word.audio || "audio/unit-" + padded(unit) + "/" + word.no + "-" + cleanWord(word.word) + ".mp3";
    if (location.protocol === "file:") return path;
    return path + "?v=" + audioVersion;
  }

  function speakWithBrowserVoice(word, card, status, onEnd) {
    if (!window.speechSynthesis) {
      if (status) status.textContent = "音频还未生成，当前浏览器也不支持临时发音";
      return;
    }
    const utterance = new SpeechSynthesisUtterance(word.word);
    utterance.lang = "en-US";
    utterance.rate = 0.85;
    utterance.onend = function () {
      if (card) card.classList.remove("is-playing");
      if (currentCard === card) currentCard = null;
      if (onEnd) onEnd();
    };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    if (status) status.textContent = "正在使用浏览器临时发音";
  }

  function stopSpeaking() {
    audioPlayer.pause();
    audioPlayer.currentTime = 0;
    audioPlayer.onended = null;
    audioPlayer.onerror = null;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (sequenceTimer) window.clearTimeout(sequenceTimer);
    sequenceTimer = null;
    if (blindAutoplayTimer) window.clearTimeout(blindAutoplayTimer);
    blindAutoplayTimer = null;
    playQueue = [];
    queueIndex = 0;
    if (currentCard) currentCard.classList.remove("is-playing");
    currentCard = null;
  }

  function getAudioUnit(word) {
    return wordUnit(word);
  }

  function speak(word, card, onEnd) {
    const status = card ? card.querySelector(".audio-status") : null;
    if (status) status.textContent = "";
    if (!card && blindHint) blindHint.textContent = "正在播放音频...";
    audioPlayer.pause();
    audioPlayer.currentTime = 0;
    if (currentCard) currentCard.classList.remove("is-playing");
    currentCard = card;
    if (currentCard) currentCard.classList.add("is-playing");
    audioPlayer.src = audioPath(getAudioUnit(word), word);
    audioPlayer.load();
    audioPlayer.onended = function () {
      if (card) card.classList.remove("is-playing");
      if (currentCard === card) currentCard = null;
      if (!card && blindHint) blindHint.textContent = "播放结束。先想中文意思；不确定时再显示答案。";
      if (onEnd) onEnd();
    };
    audioPlayer.onerror = function () {
      if (status) status.textContent = "本地音频播放失败，正在尝试浏览器发音";
      if (!card && blindHint) blindHint.textContent = "本地音频播放失败，正在尝试浏览器发音。";
      speakWithBrowserVoice(word, card, status, onEnd);
    };
    audioPlayer.play().catch(function () {
      if (status) status.textContent = "播放被拦截，正在尝试浏览器发音";
      if (!card && blindHint) blindHint.textContent = "播放被浏览器拦截，正在尝试浏览器发音。";
      speakWithBrowserVoice(word, card, status, onEnd);
    });
  }

  function renderHome() {
    stopSpeaking();
    currentUnit = null;
    currentView = "home";
    document.body.classList.remove("hide-chinese");
    mode = "study";
    homeView.hidden = false;
    unitView.hidden = true;
    blindTestView.hidden = true;
    wordGrid.hidden = false;
    pageTitle.textContent = "选择背诵单元";
    wordCount.textContent = units.length + " units · " + totalStarredCount() + " starred";
    homeBtn.disabled = true;
    toggleChineseBtn.textContent = "隐藏中文";
    toggleChineseBtn.setAttribute("aria-pressed", "false");
    allBlindBtn.setAttribute("aria-pressed", "false");
    starredBlindBtn.setAttribute("aria-pressed", "false");
    const totalWords = units.reduce((sum, unit) => sum + unit.words.length, 0);
    summaryText.textContent = "共 " + units.length + " 个单元，" + totalWords + " 个词；当前已标记 " + totalStarredCount() + " 个星标词。点击下方入口开始学习。";
    unitGrid.innerHTML = "";
    const fragment = document.createDocumentFragment();
    const starredNode = unitTemplate.content.cloneNode(true);
    const starredCard = starredNode.querySelector(".unit-card");
    starredCard.classList.add("starred-collection-card");
    starredNode.querySelector(".unit-title").textContent = "星标词汇合集";
    starredNode.querySelector(".unit-meta").textContent = totalStarredCount() + " starred words · 跨单元汇总";
    starredCard.addEventListener("click", function () { location.hash = "starred"; });
    fragment.appendChild(starredNode);
    units.forEach((unit) => {
      const node = unitTemplate.content.cloneNode(true);
      const card = node.querySelector(".unit-card");
      node.querySelector(".unit-title").textContent = label(unit);
      node.querySelector(".unit-meta").textContent = unit.words.length + " words · " + starredCount(unit) + " starred";
      card.addEventListener("click", function () { location.hash = "unit-" + unit.unit; });
      fragment.appendChild(node);
    });
    unitGrid.appendChild(fragment);
  }

  function renderWords(list) {
    wordGrid.innerHTML = "";
    if (!list.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = currentView === "starred"
        ? "还没有星标词汇，请返回单元列表并点击 ☆ 标记不熟的单词。"
        : "没有找到匹配的单词";
      wordGrid.appendChild(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    list.forEach((word, index) => {
      const node = wordTemplate.content.cloneNode(true);
      const card = node.querySelector(".word-card");
      const playButton = node.querySelector(".play-button");
      const wordButton = node.querySelector(".word-text");
      const starButton = node.querySelector(".star-button");
      card.dataset.wordIndex = String(index);
      node.querySelector(".word-no").textContent = word.sourceUnit
        ? "U" + word.sourceUnit.unit + " · " + word.no
        : word.no;
      wordButton.textContent = word.word;
      node.querySelector(".phonetic").textContent = word.phonetic || "";
      node.querySelector(".meaning").textContent = word.meaning || "";
      node.querySelector(".example").textContent = word.example || "";
      node.querySelector(".translation").textContent = word.translation || "";
      const expansion = node.querySelector(".expansion");
      if (word.expansion) expansion.textContent = "拓展：" + word.expansion;
      else expansion.remove();
      starButton.textContent = isStarred(word) ? "★" : "☆";
      starButton.title = isStarred(word) ? "取消星标" : "标记为不熟词";
      starButton.setAttribute("aria-pressed", String(isStarred(word)));
      playButton.addEventListener("click", function () { stopSpeaking(); speak(word, card); });
      wordButton.addEventListener("click", function () { stopSpeaking(); speak(word, card); });
      starButton.addEventListener("click", function () {
        const nextStarred = !isStarred(word);
        setStarred(word, nextStarred);
        if (currentView === "starred" && !nextStarred) renderStarredCollection();
      });
      fragment.appendChild(node);
    });
    wordGrid.appendChild(fragment);
  }

  function renderUnit(unitNumber) {
    const unit = units.find((item) => item.unit === unitNumber);
    if (!unit) { renderHome(); return; }
    stopSpeaking();
    currentUnit = unit;
    currentView = "unit";
    filteredWords = unit.words.slice();
    mode = "study";
    homeView.hidden = true;
    unitView.hidden = false;
    blindTestView.hidden = true;
    wordGrid.hidden = false;
    homeBtn.disabled = false;
    searchInput.disabled = false;
    playAllBtn.disabled = false;
    toggleChineseBtn.disabled = false;
    pageTitle.textContent = label(unit);
    updateWordCount();
    searchInput.value = "";
    allBlindBtn.setAttribute("aria-pressed", "false");
    starredBlindBtn.setAttribute("aria-pressed", "false");
    renderWords(filteredWords);
    window.scrollTo(0, 0);
  }

  function renderStarredCollection() {
    stopSpeaking();
    currentUnit = {
      unit: "starred",
      title: "星标词汇合集",
      words: starredEntries()
    };
    currentView = "starred";
    filteredWords = currentUnit.words.slice();
    mode = "study";
    homeView.hidden = true;
    unitView.hidden = false;
    blindTestView.hidden = true;
    wordGrid.hidden = false;
    homeBtn.disabled = false;
    searchInput.disabled = false;
    playAllBtn.disabled = false;
    toggleChineseBtn.disabled = false;
    pageTitle.textContent = currentUnit.title;
    updateWordCount();
    searchInput.value = "";
    allBlindBtn.setAttribute("aria-pressed", "false");
    starredBlindBtn.setAttribute("aria-pressed", "false");
    renderWords(filteredWords);
    window.scrollTo(0, 0);
  }

  function applyRoute() {
    const match = location.hash.match(/^#unit-(\d+)$/);
    if (match) renderUnit(Number(match[1]));
    else if (location.hash === "#starred") renderStarredCollection();
    else renderHome();
  }

  function applySearch() {
    if (!currentUnit) return;
    if (mode === "blind") stopBlindTest();
    const query = searchInput.value.trim().toLowerCase();
    filteredWords = currentUnit.words.filter((word) => {
      return !query ||
        word.word.toLowerCase().includes(query) ||
        (word.phonetic || "").toLowerCase().includes(query) ||
        (word.meaning || "").toLowerCase().includes(query) ||
        (word.example || "").toLowerCase().includes(query) ||
        (word.translation || "").toLowerCase().includes(query) ||
        (word.expansion || "").toLowerCase().includes(query);
    });
    stopSpeaking();
    renderWords(filteredWords);
  }

  function playNext() {
    if (queueIndex >= playQueue.length) {
      playQueue = [];
      queueIndex = 0;
      sequenceTimer = null;
      return;
    }
    const word = playQueue[queueIndex];
    const card = Array.from(document.querySelectorAll(".word-card"))[queueIndex];
    queueIndex += 1;
    speak(word, card, function () {
      sequenceTimer = window.setTimeout(playNext, SEQUENCE_DELAY_MS);
    });
  }

  function shuffleWords(words) {
    const shuffled = words.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = temp;
    }
    return shuffled;
  }

  function currentBlindWord() {
    return blindQueue[blindIndex] || null;
  }

  function renderBlindQuestion() {
    const word = currentBlindWord();
    if (!word) {
      const noStarredWords = blindMode === "starred" && blindQueue.length === 0;
      blindProgress.textContent = noStarredWords
        ? "暂无星标词汇"
        : blindMode === "starred" && currentView === "starred" ? "星标合集已完成" : "本单元已完成";
      blindPlayBtn.disabled = true;
      markUnknownBtn.disabled = true;
      masteredBtn.disabled = true;
      showAnswerBtn.disabled = true;
      blindNextBtn.disabled = true;
      blindAnswer.hidden = false;
      blindWord.textContent = "完成";
      blindPhonetic.textContent = "";
      blindMeaning.textContent = noStarredWords
        ? "请先回到词汇列表，点击☆标记不熟的单词。"
        : blindMode === "starred" && currentView === "starred"
          ? "这一轮星标词汇已完成，可以重新打乱再练一遍。"
          : "这一轮盲听测试结束了，可以重新打乱再练一遍。";
      blindExpansion.textContent = "";
      blindHint.textContent = noStarredWords
        ? "星标会保存在当前浏览器中，不需要登录。"
        : "做得不错。再来一轮时顺序会重新随机。";
      return;
    }
    blindProgress.textContent = "第 " + (blindIndex + 1) + " / " + blindQueue.length + " 题";
    blindPlayBtn.disabled = false;
    markUnknownBtn.disabled = false;
    masteredBtn.disabled = false;
    showAnswerBtn.disabled = false;
    blindNextBtn.disabled = false;
    blindAnswer.hidden = true;
    blindWord.textContent = word.word;
    blindPhonetic.textContent = word.phonetic || "";
    blindMeaning.textContent = word.meaning || "";
    blindExpansion.textContent = word.expansion ? "拓展：" + word.expansion : "";
    masteredBtn.textContent = blindMode === "starred" ? "会了，取消星标" : "会了，下一个";
    blindHint.textContent = "先听音频，在心里想中文意思；不确定时再显示答案。";
    blindAutoplayTimer = window.setTimeout(function () {
      blindAutoplayTimer = null;
      speak(word, null);
    }, 120);
  }

  function startBlindTest(nextMode) {
    if (!currentUnit) return;
    stopSpeaking();
    mode = "blind";
    blindMode = nextMode || "all";
    const sourceWords = blindMode === "starred"
      ? currentView === "starred" ? starredEntries() : currentUnit.words.filter(function (word) { return isStarred(word); })
      : currentUnit.words;
    blindQueue = shuffleWords(sourceWords);
    blindIndex = 0;
    blindTitle.textContent = blindMode === "starred"
      ? (currentView === "starred" ? "星标词汇合集 · 盲听" : label(currentUnit) + " · 星标盲听") + "（共 " + sourceWords.length + " 个）"
      : label(currentUnit) + " · 全部盲听";
    blindTestView.hidden = false;
    wordGrid.hidden = true;
    allBlindBtn.setAttribute("aria-pressed", String(blindMode === "all"));
    starredBlindBtn.setAttribute("aria-pressed", String(blindMode === "starred"));
    renderBlindQuestion();
    window.scrollTo(0, 0);
  }

  function stopBlindTest() {
    stopSpeaking();
    mode = "study";
    blindTestView.hidden = true;
    wordGrid.hidden = false;
    allBlindBtn.setAttribute("aria-pressed", "false");
    starredBlindBtn.setAttribute("aria-pressed", "false");
  }

  function revealBlindAnswer() {
    const word = currentBlindWord();
    if (!word) return;
    blindAnswer.hidden = false;
    blindHint.textContent = "看完答案后，点“下一个”继续；也可以直接点下方按钮进入下一题。";
  }

  function nextBlindQuestion() {
    stopSpeaking();
    if (blindIndex < blindQueue.length) blindIndex += 1;
    renderBlindQuestion();
  }

  function markCurrentBlindUnknown() {
    const word = currentBlindWord();
    if (!word) return;
    setStarred(word, true);
    nextBlindQuestion();
  }

  function masterCurrentBlindWord() {
    const word = currentBlindWord();
    if (!word) return;
    if (blindMode === "starred") setStarred(word, false);
    nextBlindQuestion();
  }

  homeBtn.addEventListener("click", function () { location.hash = ""; });
  searchInput.addEventListener("input", applySearch);
  stopBtn.addEventListener("click", stopSpeaking);
  playAllBtn.addEventListener("click", function () {
    if (mode === "blind") stopBlindTest();
    stopSpeaking();
    playQueue = filteredWords.slice();
    queueIndex = 0;
    playNext();
  });
  allBlindBtn.addEventListener("click", function () { startBlindTest("all"); });
  starredBlindBtn.addEventListener("click", function () { startBlindTest("starred"); });
  backToStudyBtn.addEventListener("click", stopBlindTest);
  shuffleAgainBtn.addEventListener("click", function () { startBlindTest(blindMode); });
  blindPlayBtn.addEventListener("click", function () {
    const word = currentBlindWord();
    if (word) speak(word, null);
  });
  markUnknownBtn.addEventListener("click", markCurrentBlindUnknown);
  masteredBtn.addEventListener("click", masterCurrentBlindWord);
  showAnswerBtn.addEventListener("click", revealBlindAnswer);
  blindNextBtn.addEventListener("click", nextBlindQuestion);
  toggleChineseBtn.addEventListener("click", function () {
    if (mode === "blind") stopBlindTest();
    const isHidden = document.body.classList.toggle("hide-chinese");
    toggleChineseBtn.setAttribute("aria-pressed", String(isHidden));
    toggleChineseBtn.textContent = isHidden ? "显示中文" : "隐藏中文";
  });
  window.addEventListener("hashchange", applyRoute);
  applyRoute();
})();
