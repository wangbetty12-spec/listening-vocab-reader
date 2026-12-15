(function () {
  const byId = (id) => document.getElementById(id);
  const loginPanel = byId("loginPanel");
  const dashboardPanel = byId("dashboardPanel");
  const loginForm = byId("loginForm");
  const assignmentForm = byId("assignmentForm");
  const statusBox = byId("teacherStatus");
  const assignmentList = byId("assignmentList");
  const previewBox = byId("assignmentPreview");
  const reportPanel = byId("reportPanel");
  const state = { pendingId: "", report: null, selectedAttemptId: "" };

  function status(text, isError) {
    statusBox.textContent = text;
    statusBox.hidden = !text;
    statusBox.classList.toggle("error", Boolean(isError));
  }

  async function api(action, method, body, query) {
    const tail = query ? "&" + new URLSearchParams(query).toString() : "";
    const response = await fetch("/api/assessment?action=" + encodeURIComponent(action) + tail, {
      method: method || "GET",
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const type = response.headers.get("content-type") || "";
    if (type.includes("text/csv")) return { blob: await response.blob(), filename: response.headers.get("content-disposition") || "report.csv" };
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "请求没有完成，请稍后重试");
    return result;
  }

  function showDashboard() {
    loginPanel.hidden = true;
    dashboardPanel.hidden = false;
    status("");
    renderTeacherUnitChoices();
    refreshAssignments().catch((error) => status(error.message, true));
  }

  function renderTeacherUnitChoices() {
    const container = byId("teacherUnitChoices");
    container.innerHTML = "";
    (window.VOCAB_UNITS || []).forEach((unit, index) => {
      const label = document.createElement("label"); label.className = "unit-choice";
      const input = document.createElement("input"); input.type = "checkbox"; input.name = "assignmentUnit"; input.value = String(unit.unit); input.checked = index === 0;
      const text = document.createElement("span"); text.textContent = (unit.title || "Unit " + unit.unit) + " · " + unit.words.length;
      label.append(input, text); container.appendChild(label);
    });
  }

  function unitsSelected() {
    return Array.from(byId("teacherUnitChoices").querySelectorAll("input:checked")).map((item) => Number(item.value));
  }

  function countValues() {
    return Object.fromEntries(Array.from(byId("teacherCustomCounts").querySelectorAll("[data-question-type]")).map((input) => [input.dataset.questionType, Number(input.value || 0)]));
  }

  function renderPreview(assignment, preview) {
    state.pendingId = assignment.id;
    previewBox.hidden = false;
    previewBox.innerHTML = "";
    const heading = document.createElement("div"); heading.className = "preview-heading";
    const title = document.createElement("h4"); title.textContent = "题目预览 · " + assignment.question_count + " 题";
    const publishButton = document.createElement("button"); publishButton.type = "button"; publishButton.className = "primary-button small-button"; publishButton.textContent = "发布并生成链接";
    publishButton.addEventListener("click", () => publish(assignment.id));
    heading.append(title, publishButton); previewBox.appendChild(heading);
    const explanation = document.createElement("p"); explanation.className = "muted-copy"; explanation.textContent = "先检查题干和正确答案。发布后题目快照会固定，之后的词库更新不会改变这份任务。"; previewBox.appendChild(explanation);
    preview.forEach((question, index) => {
      const row = document.createElement("div"); row.className = "preview-question";
      const type = document.createElement("span"); type.textContent = (index + 1) + ". " + question.type.replaceAll("_", " → ");
      const prompt = document.createElement("strong");
      prompt.textContent = question.promptKind === "audio" ? "♫ 听音题 · " + question.word + "（仅老师预览）" : question.promptText;
      const answer = document.createElement("span"); answer.textContent = "正确答案：" + question.correctAnswer;
      const options = document.createElement("span");
      options.textContent = (question.options || []).map((option, optionIndex) => String.fromCharCode(65 + optionIndex) + ". " + option.label).join(" / ");
      row.append(type, prompt, options, answer); previewBox.appendChild(row);
    });
  }

  async function publish(assignmentId) {
    try {
      status("正在发布任务…");
      const result = await api("teacher.publish", "POST", { assignmentId });
      const link = new URL("./assessment.html", window.location.href);
      link.searchParams.set("task", result.token);
      const wrap = document.createElement("div"); wrap.className = "published-link-box";
      const label = document.createElement("strong"); label.textContent = "测试链接已生成";
      const input = document.createElement("input"); input.readOnly = true; input.value = link.toString();
      const copy = document.createElement("button"); copy.type = "button"; copy.className = "secondary-button small-button"; copy.textContent = "复制链接";
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(input.value); copy.textContent = "已复制"; }
        catch { input.focus(); input.select(); copy.textContent = "请手动复制"; }
      });
      wrap.append(label, input, copy); previewBox.appendChild(wrap);
      status("任务已发布。请把链接发给学生。", false);
      await refreshAssignments();
    } catch (error) { status(error.message, true); }
  }

  async function refreshAssignments() {
    const result = await api("teacher.assignments", "GET");
    assignmentList.innerHTML = "";
    if (!result.assignments.length) {
      const empty = document.createElement("p"); empty.className = "muted-copy"; empty.textContent = "还没有测试任务。创建一份任务后，这里会显示提交情况。"; assignmentList.appendChild(empty); return;
    }
    result.assignments.forEach((assignment) => {
      const card = document.createElement("article"); card.className = "assignment-list-item";
      const heading = document.createElement("h4"); heading.textContent = assignment.title;
      const meta = document.createElement("p");
      const unitText = (assignment.settings?.unit_numbers || []).map((item) => "Unit " + item).join(", ");
      meta.textContent = unitText + " · " + assignment.question_count + " 题 · " + statusLabel(assignment.status) + " · " + assignment.completed + " 人完成" + (assignment.averageScore == null ? "" : " · 均分 " + Number(assignment.averageScore).toFixed(1));
      const actions = document.createElement("div"); actions.className = "assignment-list-actions";
      const detailButton = smallButton("查看成绩", "secondary-button", () => openReport(assignment.id)); actions.appendChild(detailButton);
      if (assignment.status === "draft") actions.appendChild(smallButton("继续预览", "secondary-button", () => reopenDraft(assignment.id)));
      if (assignment.status === "published") {
        actions.appendChild(smallButton("重新生成链接", "secondary-button", () => copyNewLink(assignment.id)));
        actions.appendChild(smallButton("关闭任务", "text-button", () => closeAssignment(assignment.id)));
      }
      card.append(heading, meta, actions); assignmentList.appendChild(card);
    });
  }

  function statusLabel(value) { return ({ draft: "草稿", published: "进行中", closed: "已关闭", archived: "已归档", in_progress: "答题中", submitted: "已提交", interrupted: "技术中断", voided: "已作废" })[value] || value; }

  function smallButton(text, className, handler) {
    const button = document.createElement("button"); button.type = "button"; button.className = className + " small-button"; button.textContent = text; button.addEventListener("click", handler); return button;
  }

  async function copyNewLink(id) {
    if (!window.confirm("重新生成后，旧链接将停止接受新学生。已开始的答题不受影响。继续生成？")) return;
    try {
      const result = await api("teacher.link", "POST", { assignmentId: id });
      const link = new URL("./assessment.html", window.location.href); link.searchParams.set("task", result.token);
      try {
        await navigator.clipboard.writeText(link.toString());
        status("已生成并复制新的测试链接。之前的链接将停止接受新学生。", false);
      } catch {
        window.prompt("新链接已生成，请复制。之前的链接已失效：", link.toString());
        status("新链接已生成。请使用刚才显示的新链接。", false);
      }
    } catch (error) { status(error.message, true); }
  }

  async function closeAssignment(id) {
    if (!window.confirm("关闭后，新学生将不能加入。已经开始的答题仍可继续。")) return;
    try { await api("teacher.close", "POST", { assignmentId: id }); status("任务已关闭。", false); await refreshAssignments(); }
    catch (error) { status(error.message, true); }
  }

  async function reopenDraft(id) {
    try {
      const result = await api("teacher.detail", "GET", null, { id });
      renderPreview(result.assignment, result.questions.map((question) => ({ ...question, correctAnswer: question.correctAnswer })));
      previewBox.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (error) { status(error.message, true); }
  }

  async function openReport(id) {
    try {
      status("正在读取成绩…");
      const result = await api("teacher.detail", "GET", null, { id });
      state.report = result;
      state.selectedAttemptId = "";
      renderReport(result);
      status("");
      reportPanel.hidden = false;
      reportPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) { status(error.message, true); }
  }

  async function downloadCsv(id, kind) {
    try {
      const result = await api("teacher.export", "GET", null, { id, kind });
      const url = URL.createObjectURL(result.blob);
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = "emma-vocabulary-" + (kind === "questions" ? "questions" : "scores") + ".csv";
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(url);
    } catch (error) { status(error.message, true); }
  }

  function accuracy(answers, questions, predicate) {
    const questionMap = new Map(questions.map((question) => [question.id, question]));
    const relevant = answers.filter((answer) => predicate(questionMap.get(answer.question_id)));
    const right = relevant.filter((answer) => answer.is_correct).length;
    return relevant.length ? Math.round(right * 100 / relevant.length) + "%" : "—";
  }

  function renderReport(report) {
    reportPanel.innerHTML = "";
    const heading = document.createElement("div"); heading.className = "report-heading";
    const titleWrap = document.createElement("div");
    const title = document.createElement("h3"); title.textContent = report.assignment.title;
    const sub = document.createElement("p"); sub.className = "muted-copy"; sub.textContent = statusLabel(report.assignment.status) + " · " + report.assignment.question_count + " 题 · " + (report.assignment.settings.unit_numbers || []).map((unit) => "Unit " + unit).join(", ");
    titleWrap.append(title, sub);
    const actions = document.createElement("div"); actions.className = "assignment-list-actions";
    actions.append(smallButton("导出成绩 CSV", "secondary-button", () => downloadCsv(report.assignment.id, "scores")), smallButton("导出逐题 CSV", "secondary-button", () => downloadCsv(report.assignment.id, "questions")));
    heading.append(titleWrap, actions); reportPanel.appendChild(heading);

    const completed = report.attempts.filter((attempt) => attempt.status === "submitted");
    const average = completed.length ? completed.reduce((sum, attempt) => sum + Number(attempt.score), 0) / completed.length : null;
    const allAnswers = report.attempts.flatMap((attempt) => attempt.answers || []);
    const audioAcc = accuracy(allAnswers, report.questions, (question) => question?.question_type.startsWith("audio_"));
    const visualAcc = accuracy(allAnswers, report.questions, (question) => question && !question.question_type.startsWith("audio_"));
    const stats = document.createElement("div"); stats.className = "report-stats";
    [[completed.length, "已完成"], [average == null ? "—" : average.toFixed(1) + "%", "完成者均分"], [audioAcc, "听觉题正确率"], [visualAcc, "视觉题正确率"]].forEach(([value, label]) => {
      const item = document.createElement("div"); item.className = "report-stat";
      const strong = document.createElement("strong"); strong.textContent = String(value);
      const span = document.createElement("span"); span.textContent = label;
      item.append(strong, span); stats.appendChild(item);
    });
    reportPanel.appendChild(stats);

    const studentHeading = document.createElement("h4"); studentHeading.textContent = "学生成绩（姓名未验证；同名记录不会自动合并）"; studentHeading.className = "report-subsection-title"; reportPanel.appendChild(studentHeading);
    const tableWrap = document.createElement("div"); tableWrap.className = "table-scroll";
    const table = document.createElement("table"); table.className = "report-table";
    const thead = document.createElement("thead");
    const trh = document.createElement("tr"); ["学生", "状态", "分数", "听觉题", "视觉题", "用时", "提交时间", "详情"].forEach((label) => { const th = document.createElement("th"); th.textContent = label; trh.appendChild(th); });
    thead.appendChild(trh); table.appendChild(thead);
    const tbody = document.createElement("tbody");
    report.attempts.forEach((attempt) => {
      const row = document.createElement("tr");
      const values = [attempt.student_name, statusLabel(attempt.status), attempt.status === "submitted" ? Number(attempt.score).toFixed(1) + "%" : "—", accuracy(attempt.answers || [], report.questions, (question) => question?.question_type.startsWith("audio_")), accuracy(attempt.answers || [], report.questions, (question) => question && !question.question_type.startsWith("audio_")), formatDuration(attempt.duration_ms), attempt.submitted_at ? new Date(attempt.submitted_at).toLocaleString() : "—"];
      values.forEach((value) => { const td = document.createElement("td"); td.textContent = String(value ?? "—"); row.appendChild(td); });
      const detailCell = document.createElement("td"); detailCell.appendChild(smallButton("逐题", "secondary-button", () => showAttemptAnswers(report, attempt.id))); row.appendChild(detailCell);
      tbody.appendChild(row);
    });
    table.appendChild(tbody); tableWrap.appendChild(table); reportPanel.appendChild(tableWrap);

    const errorCounts = new Map();
    for (const attempt of report.attempts) {
      for (const answer of attempt.answers || []) {
        if (answer.is_correct) continue;
        const question = report.questions.find((item) => item.id === answer.question_id);
        if (!question) continue;
        const current = errorCounts.get(question.word_id) || { word: question.word, meaning: question.meaning_zh, count: 0, attempts: 0 };
        current.count += 1; current.attempts += 1; errorCounts.set(question.word_id, current);
      }
    }
    const errors = Array.from(errorCounts.values()).sort((a, b) => b.count - a.count).slice(0, 12);
    const errorSection = document.createElement("section"); errorSection.className = "report-subsection";
    const errorTitle = document.createElement("h4"); errorTitle.textContent = "高频错词"; errorSection.appendChild(errorTitle);
    const errorList = document.createElement("div"); errorList.className = "word-error-list";
    if (!errors.length) { const empty = document.createElement("p"); empty.className = "muted-copy"; empty.textContent = "目前还没有错题记录。"; errorList.appendChild(empty); }
    errors.forEach((item) => { const div = document.createElement("div"); div.className = "word-error-item"; const word = document.createElement("strong"); word.textContent = item.word; const meaning = document.createElement("span"); meaning.textContent = item.meaning + " · " + item.count + " 次错答或未答"; div.append(word, meaning); errorList.appendChild(div); });
    errorSection.appendChild(errorList); reportPanel.appendChild(errorSection);

    const detail = document.createElement("div"); detail.id = "attemptQuestionDetails"; detail.className = "report-subsection"; reportPanel.appendChild(detail);
    if (report.assignment.status === "draft") {
      const draftButton = smallButton("预览并发布这份任务", "primary-button", () => renderPreview(report.assignment, report.questions));
      reportPanel.appendChild(draftButton);
    }
  }

  function showAttemptAnswers(report, attemptId) {
    const attempt = report.attempts.find((item) => item.id === attemptId);
    const container = byId("attemptQuestionDetails");
    container.innerHTML = "";
    if (!attempt) return;
    const heading = document.createElement("h4"); heading.textContent = attempt.student_name + " · 逐题记录"; container.appendChild(heading);
    const wrap = document.createElement("div"); wrap.className = "table-scroll";
    const table = document.createElement("table"); table.className = "report-table";
    const head = document.createElement("tr"); ["题号", "题型", "目标词", "学生选择", "正确答案", "结果", "用时", "播放"].forEach((label) => { const th = document.createElement("th"); th.textContent = label; head.appendChild(th); });
    const thead = document.createElement("thead"); thead.appendChild(head); table.appendChild(thead);
    const tbody = document.createElement("tbody");
    (attempt.answers || []).forEach((answer) => {
      const question = report.questions.find((item) => item.id === answer.question_id);
      if (!question) return;
      const selected = question.options.find((option) => option.id === answer.selected_option_id)?.label || "—";
      const correct = question.options.find((option) => option.id === question.correct_option_id)?.label || "—";
      const row = document.createElement("tr");
      [question.position, question.question_type.replaceAll("_", " → "), question.word, selected, correct, resultLabel(answer.result_status), formatDuration(answer.response_ms), answer.play_count].forEach((value) => { const td = document.createElement("td"); td.textContent = String(value); row.appendChild(td); });
      tbody.appendChild(row);
    });
    table.appendChild(tbody); wrap.appendChild(table); container.appendChild(wrap);
  }

  function resultLabel(value) { return value === "correct" ? "答对" : value === "wrong" ? "答错" : value === "timeout" ? "超时" : "跳过"; }
  function formatDuration(value) { if (value == null || !Number.isFinite(Number(value))) return "—"; const s = Math.max(0, Math.round(Number(value) / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    status("正在登录…");
    try {
      await api("teacher.login", "POST", { email: byId("teacherEmail").value, password: byId("teacherPassword").value });
      byId("teacherPassword").value = "";
      showDashboard();
    } catch (error) { status(error.message, true); }
  });

  assignmentForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    status("");
    const mode = byId("assignmentMode").value;
    const body = {
      title: byId("assignmentTitleInput").value.trim(),
      unitNumbers: unitsSelected(),
      mode,
      questionCount: Number(byId("assignmentQuestionCount").value),
      timeLimitSec: Number(byId("timeLimit").value),
      maxPlays: Number(byId("maxPlays").value),
      resultVisibility: byId("resultVisibility").value
    };
    if (mode === "custom") {
      body.questionCounts = countValues();
      const sum = Object.values(body.questionCounts).reduce((a, b) => a + b, 0);
      if (sum !== body.questionCount) return status("自选题型数量之和必须等于题量。", true);
    }
    try {
      const result = await api("teacher.create", "POST", body);
      renderPreview(result.assignment, result.preview);
      status("题目已生成。请检查预览，确认后再发布。", false);
      await refreshAssignments();
      previewBox.scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (error) { status(error.message, true); }
  });

  byId("assignmentMode").addEventListener("change", () => { byId("teacherCustomCounts").hidden = byId("assignmentMode").value !== "custom"; });
  byId("logoutButton").addEventListener("click", async () => {
    try { await api("teacher.logout", "POST", {}); } finally { dashboardPanel.hidden = true; loginPanel.hidden = false; status("已退出登录。"); }
  });

  api("teacher.me", "GET").then(() => showDashboard()).catch(() => { loginPanel.hidden = false; dashboardPanel.hidden = true; });
})();
