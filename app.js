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
  const audioPlayer = document.querySelector("#wordAudio");

  let currentUnit = null;
  let filteredWords = [];
  let playQueue = [];
  let queueIndex = 0;
  let currentCard = null;
  const audioVersion = "local-mp3-20260705";

  function label(unit) { return "Unit " + unit.unit; }
  function padded(unit) { return String(unit.unit).padStart(2, "0"); }
  function cleanWord(word) { return word.replace(/[^A-Za-z0-9-]/g, ""); }
  function audioPath(unit, word) {
    const path = word.audio || "audio/unit-" + padded(unit) + "/" + word.no + "-" + cleanWord(word.word) + ".mp3";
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
      card.classList.remove("is-playing");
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

  function speak(word, card, onEnd) {
    const status = card.querySelector(".audio-status");
    if (status) status.textContent = "";
    audioPlayer.pause();
    audioPlayer.currentTime = 0;
    if (currentCard) currentCard.classList.remove("is-playing");
    currentCard = card;
    currentCard.classList.add("is-playing");
    audioPlayer.src = audioPath(currentUnit, word);
    audioPlayer.load();
    audioPlayer.onended = function () {
      card.classList.remove("is-playing");
      if (currentCard === card) currentCard = null;
      if (onEnd) onEnd();
    };
    audioPlayer.onerror = function () {
      if (status) status.textContent = "本地音频播放失败，正在尝试浏览器发音";
      speakWithBrowserVoice(word, card, status, onEnd);
    };
    audioPlayer.play().catch(function () {
      if (status) status.textContent = "播放被拦截，正在尝试浏览器发音";
      speakWithBrowserVoice(word, card, status, onEnd);
    });
  }

  function renderHome() {
    stopSpeaking();
    currentUnit = null;
    document.body.classList.remove("hide-chinese");
    homeView.hidden = false;
    unitView.hidden = true;
    pageTitle.textContent = "选择背诵单元";
    wordCount.textContent = units.length + " units";
    homeBtn.disabled = true;
    toggleChineseBtn.textContent = "隐藏中文";
    toggleChineseBtn.setAttribute("aria-pressed", "false");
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
    homeView.hidden = true;
    unitView.hidden = false;
    homeBtn.disabled = false;
    pageTitle.textContent = label(unit);
    wordCount.textContent = unit.words.length + " words";
    searchInput.value = "";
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

  homeBtn.addEventListener("click", function () { location.hash = ""; });
  searchInput.addEventListener("input", applySearch);
  stopBtn.addEventListener("click", stopSpeaking);
  playAllBtn.addEventListener("click", function () {
    stopSpeaking();
    playQueue = filteredWords.slice();
    queueIndex = 0;
    playNext();
  });
  toggleChineseBtn.addEventListener("click", function () {
    const isHidden = document.body.classList.toggle("hide-chinese");
    toggleChineseBtn.setAttribute("aria-pressed", String(isHidden));
    toggleChineseBtn.textContent = isHidden ? "显示中文" : "隐藏中文";
  });
  window.addEventListener("hashchange", applyRoute);
  applyRoute();
})();
