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
  const blindModeBtn = document.querySelector("#blindModeBtn");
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
  let blindQueue = [];
  let blindIndex = 0;
  const audioVersion = "local-mp3-20260705";

  function label(unit) { return "Unit " + unit.unit; }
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
    playQueue = [];
    queueIndex = 0;
    if (currentCard) currentCard.classList.remove("is-playing");
    currentCard = null;
  }

  function getAudioUnit() {
    return currentUnit;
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
    audioPlayer.src = audioPath(getAudioUnit(), word);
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
    document.body.classList.remove("hide-chinese");
    mode = "study";
    homeView.hidden = false;
    unitView.hidden = true;
    blindTestView.hidden = true;
    wordGrid.hidden = false;
    pageTitle.textContent = "选择背诵单元";
    wordCount.textContent = units.length + " units";
    homeBtn.disabled = true;
    toggleChineseBtn.textContent = "隐藏中文";
    toggleChineseBtn.setAttribute("aria-pressed", "false");
    blindModeBtn.textContent = "盲听测试";
    blindModeBtn.setAttribute("aria-pressed", "false");
    const totalWords = units.reduce((sum, unit) => sum + unit.words.length, 0);
    summaryText.textContent = "共 " + units.length + " 个单元，" + totalWords + " 个词。点击任意 Unit 开始点读背诵。";
    unitGrid.innerHTML = "";
    const fragment = document.createDocumentFragment();
    units.forEach((unit) => {
      const node = unitTemplate.content.cloneNode(true);
      const card = node.querySelector(".unit-card");
      node.querySelector(".unit-title").textContent = label(unit);
      node.querySelector(".unit-meta").textContent = unit.words.length + " words";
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
      empty.textContent = "没有找到匹配的单词";
      wordGrid.appendChild(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    list.forEach((word) => {
      const node = wordTemplate.content.cloneNode(true);
      const card = node.querySelector(".word-card");
      const playButton = node.querySelector(".play-button");
      const wordButton = node.querySelector(".word-text");
      node.querySelector(".word-no").textContent = word.no;
      wordButton.textContent = word.word;
      node.querySelector(".phonetic").textContent = word.phonetic || "";
      node.querySelector(".meaning").textContent = word.meaning || "";
      node.querySelector(".example").textContent = word.example || "";
      node.querySelector(".translation").textContent = word.translation || "";
      const expansion = node.querySelector(".expansion");
      if (word.expansion) expansion.textContent = "拓展：" + word.expansion;
      else expansion.remove();
      playButton.addEventListener("click", function () { speak(word, card); });
      wordButton.addEventListener("click", function () { speak(word, card); });
      fragment.appendChild(node);
    });
    wordGrid.appendChild(fragment);
  }

  function renderUnit(unitNumber) {
    const unit = units.find((item) => item.unit === unitNumber);
    if (!unit) { renderHome(); return; }
    stopSpeaking();
    currentUnit = unit;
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
    wordCount.textContent = unit.words.length + " words";
    searchInput.value = "";
    blindModeBtn.textContent = "盲听测试";
    blindModeBtn.setAttribute("aria-pressed", "false");
    renderWords(filteredWords);
    window.scrollTo(0, 0);
  }

  function applyRoute() {
    const match = location.hash.match(/^#unit-(\d+)$/);
    if (match) renderUnit(Number(match[1]));
    else renderHome();
  }

  function applySearch() {
    if (!currentUnit) return;
    if (mode === "blind") stopBlindTest();
    const query = searchInput.value.trim().toLowerCase();
    filteredWords = currentUnit.words.filter((word) => {
      return !query ||
        word.word.toLowerCase().includes(query) ||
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
      return;
    }
    const word = playQueue[queueIndex];
    const card = Array.from(document.querySelectorAll(".word-card"))[queueIndex];
    queueIndex += 1;
    speak(word, card, function () { window.setTimeout(playNext, 520); });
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
      blindProgress.textContent = "本单元已完成";
      blindPlayBtn.disabled = true;
      showAnswerBtn.disabled = true;
      blindNextBtn.disabled = true;
      blindAnswer.hidden = false;
      blindWord.textContent = "完成";
      blindPhonetic.textContent = "";
      blindMeaning.textContent = "这一轮盲听测试结束了，可以重新打乱再练一遍。";
      blindExpansion.textContent = "";
      blindHint.textContent = "做得不错。再来一轮时顺序会重新随机。";
      return;
    }
    blindProgress.textContent = "第 " + (blindIndex + 1) + " / " + blindQueue.length + " 题";
    blindPlayBtn.disabled = false;
    showAnswerBtn.disabled = false;
    blindNextBtn.disabled = false;
    blindAnswer.hidden = true;
    blindWord.textContent = word.word;
    blindPhonetic.textContent = word.phonetic || "";
    blindMeaning.textContent = word.meaning || "";
    blindExpansion.textContent = word.expansion ? "拓展：" + word.expansion : "";
    blindHint.textContent = "先听音频，在心里想中文意思；不确定时再显示答案。";
    window.setTimeout(function () { speak(word, null); }, 120);
  }

  function startBlindTest() {
    if (!currentUnit) return;
    stopSpeaking();
    mode = "blind";
    blindQueue = shuffleWords(currentUnit.words);
    blindIndex = 0;
    blindTitle.textContent = label(currentUnit) + " 盲听测试";
    blindTestView.hidden = false;
    wordGrid.hidden = true;
    blindModeBtn.textContent = "正在盲听";
    blindModeBtn.setAttribute("aria-pressed", "true");
    renderBlindQuestion();
    window.scrollTo(0, 0);
  }

  function stopBlindTest() {
    stopSpeaking();
    mode = "study";
    blindTestView.hidden = true;
    wordGrid.hidden = false;
    blindModeBtn.textContent = "盲听测试";
    blindModeBtn.setAttribute("aria-pressed", "false");
  }

  function revealBlindAnswer() {
    const word = currentBlindWord();
    if (!word) return;
    blindAnswer.hidden = false;
    blindHint.textContent = "看完答案后，点“下一个”继续。";
  }

  function nextBlindQuestion() {
    stopSpeaking();
    if (blindIndex < blindQueue.length) blindIndex += 1;
    renderBlindQuestion();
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
  blindModeBtn.addEventListener("click", function () {
    if (mode === "blind") stopBlindTest();
    else startBlindTest();
  });
  backToStudyBtn.addEventListener("click", stopBlindTest);
  shuffleAgainBtn.addEventListener("click", startBlindTest);
  blindPlayBtn.addEventListener("click", function () {
    const word = currentBlindWord();
    if (word) speak(word, null);
  });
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
