const $ = id => document.getElementById(id);

let summaryState = null;
const enabledSources = { jira: true, program: true, bitbucket: true, confluence: true, document: true };
const transcript = [];

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatMarkdown(text) {
  if (!text) return "";
  let html = escapeHtml(text);
  html = html.replace(/\n{3,}/g, "\n\n");
  html = html.replace(/^#{2,3}\s+(.*)$/gm, '<div class="ai-sec-title">$1</div>');
  html = html.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:4px;font-size:12px">$1</code>');
  html = html.replace(/^[-*]\s+(.*)$/gm, '<div class="ai-bul">• $1</div>');
  return html.replace(/\n/g, "<br>");
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  if (!res.ok) throw new Error(body.error || body.message || `HTTP ${res.status}`);
  return body;
}

function buildSourceList(s) {
  const jiraCnt = s?.jira?.count || 0;
  const progLoaded = Boolean(s?.program?.loaded);
  const bbFiles = s?.bitbucket?.totalFiles || 0;
  const confPages = s?.confluence?.totalPages || 0;
  const docCount = s?.document?.totalDocuments || (s?.document?.loaded ? 1 : 0);

  return [
    { key: "jira", name: "Jira Context", loaded: jiraCnt > 0, meta: jiraCnt > 0 ? `${jiraCnt.toLocaleString()} issues loaded` : "Not loaded", href: "/jira-workspace.html" },
    { key: "program", name: "Program KB", loaded: progLoaded, meta: progLoaded ? `${s.program.projectName} (${(s.program.totalIssues || 0).toLocaleString()})` : "Not loaded", href: "/jira-workspace.html" },
    { key: "bitbucket", name: "Bitbucket", loaded: bbFiles > 0, meta: bbFiles > 0 ? `${bbFiles.toLocaleString()} files indexed` : "Not loaded", href: "/bitbucket-hub.html" },
    { key: "confluence", name: "Confluence", loaded: confPages > 0, meta: confPages > 0 ? `${confPages.toLocaleString()} pages loaded` : "Not loaded", href: "/confluence-hub.html" },
    { key: "document", name: "Documents", loaded: docCount > 0, meta: docCount > 0 ? `${docCount} doc${docCount === 1 ? "" : "s"} loaded` : "Not loaded", href: "/document-hub.html" }
  ];
}

function renderSourcesStrip() {
  const list = buildSourceList(summaryState);
  const loadedCount = list.filter(x => x.loaded).length;
  $("sourcesReadyDot").classList.toggle("ok", loadedCount > 0);
  $("sourcesReadyText").textContent = loadedCount > 0
    ? `${loadedCount} of 5 sources loaded`
    : "No sources loaded yet";

  if (summaryState?.ai) {
    $("aiModelTag").textContent = summaryState.ai.enabled ? (summaryState.ai.model || "AI Active") : "AI Disabled";
  }

  $("sourceCardsGrid").innerHTML = list.map(src => {
    const isChecked = src.loaded && enabledSources[src.key] !== false;
    return `
      <div class="src-card ${src.loaded ? "loaded" : ""} ${isChecked ? "checked" : ""}">
        <div class="src-top">
          <label class="src-label">
            <input type="checkbox" data-src-key="${src.key}" ${isChecked ? "checked" : ""} ${src.loaded ? "" : "disabled"} />
            <span>${src.name}</span>
          </label>
          <a class="src-link" href="${src.href}">${src.loaded ? "Manage" : "Load →"}</a>
        </div>
        <div class="src-meta" title="${escapeHtml(src.meta)}">${escapeHtml(src.meta)}</div>
      </div>
    `;
  }).join("");

  $("sourceCardsGrid").querySelectorAll("input[data-src-key]").forEach(chk => {
    chk.onchange = () => {
      enabledSources[chk.dataset.srcKey] = chk.checked;
      chk.closest(".src-card")?.classList.toggle("checked", chk.checked);
    };
  });
}

async function syncLoadedSources() {
  try {
    summaryState = await api("/api/dashboard/summary");
    renderSourcesStrip();
  } catch (err) {
    $("sourcesReadyText").textContent = err.message || "Sync failed";
  }
}

function appendMessage(role, text, sources = [], activeSources = []) {
  const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  transcript.push({ role, text, timeStr });

  const row = document.createElement("div");
  row.className = `msg-row ${role}`;

  const queriedHtml = role === "assistant" && Array.isArray(activeSources) && activeSources.length
    ? `<div class="queried-row">${activeSources.map(s => `<span class="q-badge">✦ ${escapeHtml(s.label || s)}${s.detail ? `: ${escapeHtml(s.detail)}` : ""}</span>`).join("")}</div>`
    : "";

  const citeHtml = role === "assistant" && Array.isArray(sources) && sources.length
    ? sources.slice(0, 6).map((s, i) => `
        <div class="src-cite">
          <strong>Source ${s.sourceId || s.chunkId || i + 1}${s.title ? `: ${escapeHtml(s.title)}` : ""}</strong><br>
          ${escapeHtml(s.preview || "")}
        </div>
      `).join("")
    : "";

  row.innerHTML = `
    <div class="msg-bubble">
      ${queriedHtml}
      <div>${formatMarkdown(text)}</div>
      ${citeHtml}
      <div class="msg-meta">
        <span>${timeStr}</span>
        ${role === "assistant" ? `<button type="button" class="copy-btn">Copy</button>` : ""}
      </div>
    </div>
  `;

  const copyBtn = row.querySelector(".copy-btn");
  if (copyBtn) {
    copyBtn.onclick = () => {
      navigator.clipboard?.writeText(String(text || ""));
      copyBtn.textContent = "Copied ✓";
      setTimeout(() => { copyBtn.textContent = "Copy"; }, 1400);
    };
  }

  $("aiMessages").appendChild(row);
  $("aiMessages").scrollTop = $("aiMessages").scrollHeight;
}

async function runQueuedQuestion({ question, mode }, signal) {
  appendMessage("user", question);

  const loading = document.createElement("div");
  loading.className = "msg-row assistant";
  loading.innerHTML = `<div class="msg-bubble">⟳ Thinking across your loaded context... <button type="button" class="inline-stop-btn">⏹ Stop</button></div>`;
  loading.querySelector(".inline-stop-btn")?.addEventListener("click", () => unifiedQueue.stopCurrent());
  $("aiMessages").appendChild(loading);
  $("aiMessages").scrollTop = $("aiMessages").scrollHeight;

  try {
    let result;
    if (mode === "all") {
      const list = buildSourceList(summaryState);
      const selected = list.filter(x => x.loaded && enabledSources[x.key] !== false).map(x => x.key);
      if (!selected.length) {
        loading.remove();
        appendMessage("assistant", "No active knowledge sources are selected. Use the cards above to load Jira, Program KB, Bitbucket, Confluence, or Documents first.");
        return;
      }
      result = await api("/api/unified/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({ question, sources: selected })
      });
    } else if (mode === "program") {
      result = await api("/api/program-project/chat", { method: "POST", signal, body: JSON.stringify({ question }) });
    } else if (mode === "bitbucket") {
      result = await api("/api/bitbucket/chat", { method: "POST", signal, body: JSON.stringify({ question }) });
    } else if (mode === "confluence") {
      result = await api("/api/confluence/chat", { method: "POST", signal, body: JSON.stringify({ question }) });
    } else if (mode === "document") {
      result = await api("/api/document/chat", { method: "POST", signal, body: JSON.stringify({ question }) });
    } else {
      result = await api("/api/ai/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({ prompt: question, jiraContext: summaryState?.jira?.context || "" })
      });
    }

    loading.remove();
    appendMessage("assistant", result.content || result.answer || "No response received.", result.sources || [], result.activeSources || []);
  } catch (err) {
    loading.remove();
    if (window.ChatQueue?.isAbortError(err)) {
      const row = document.createElement("div");
      row.className = "msg-row assistant";
      row.innerHTML = `<div class="msg-bubble msg-stopped">⏹ Response stopped by user.</div>`;
      $("aiMessages").appendChild(row);
      $("aiMessages").scrollTop = $("aiMessages").scrollHeight;
      return;
    }
    appendMessage("assistant", "AI request failed: " + err.message);
  }
}

const unifiedQueue = window.ChatQueue.createChatQueue({
  queueBarEl: $("aiChatQueueBar"),
  stopBtnEl: $("aiStopBtn"),
  sendBtnEl: $("aiSendBtn"),
  sendIdleHtml: "Send ➤",
  sendBusyHtml: "+ Queue",
  executor: runQueuedQuestion
});

function submitQuestion(prefill) {
  const q = (prefill !== undefined ? String(prefill) : $("aiQuestionInput").value).trim();
  if (!q) return;
  if (prefill === undefined) $("aiQuestionInput").value = "";
  unifiedQueue.enqueue({ question: q, mode: $("chatModeSelect").value }, q);
}

$("aiSendBtn").onclick = () => submitQuestion();
$("aiQuestionInput").onkeydown = e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    submitQuestion();
  }
};
$("aiStarters").onclick = e => {
  const btn = e.target.closest("[data-prompt]");
  if (btn) submitQuestion(btn.dataset.prompt);
};
$("syncSourcesBtn").onclick = () => syncLoadedSources();
$("clearAiChatBtn").onclick = () => {
  transcript.length = 0;
  $("aiMessages").innerHTML = `<div class="msg-row assistant"><div class="msg-bubble">Chat cleared. Your loaded knowledge sources remain active in server memory.</div></div>`;
};
$("exportChatBtn").onclick = () => {
  if (!transcript.length) return alert("Ask at least one question before exporting the chat.");
  const md = [
    "# Unified AI Knowledge Chat Transcript",
    `Exported: ${new Date().toISOString()}`,
    "",
    ...transcript.map(m => `## ${m.role === "user" ? "User" : "AI Assistant"} (${m.timeStr})\n\n${m.text}\n`)
  ].join("\n");
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `unified-ai-chat_${new Date().toISOString().slice(0, 10)}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

syncLoadedSources();
