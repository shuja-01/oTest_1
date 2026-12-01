function formatMessage(text) {
  if (!text) return "";
  let html = escapeHtml(text);
  html = html.replace(/\n{3,}/g, "\n\n");
  html = html.replace(/^###\s+(.*)$/gm, '<div class="ai-section-title">$1</div>');
  html = html.replace(/^##\s+(.*)$/gm, '<div class="ai-section-title">$1</div>');
  html = html.replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/`([^`]+)`/g, '<code style="background:#f1f5f9;padding:1px 5px;border-radius:5px;font-size:12px;color:#0f172a">$1</code>');
  html = html.replace(/^[-*]\s+(.*)$/gm, '<div class="ai-bullet">• $1</div>');
  html = html.replace(/\n/g, "<br>");
  return html;
}

function addMessage(role, text, sources = [], queriedSources = []) {
  const row = document.createElement("div");
  row.className = `message-row ${role}`;
  const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const queriedHtml = role === "assistant" && Array.isArray(queriedSources) && queriedSources.length > 0
    ? `<div class="queried-sources-row">${queriedSources.map(s => `<span class="queried-badge">✦ ${escapeHtml(s.label)}${s.detail ? `: ${escapeHtml(s.detail)}` : ""}</span>`).join("")}</div>`
    : "";

  const sourcesHtml = Array.isArray(sources) && sources.length > 0
    ? `<div style="margin-top:10px">${sources.slice(0, 6).map((s, i) => `
        <div class="source-citation">
          <strong>Source ${s.sourceId || s.chunkId || i + 1}${s.title ? `: ${escapeHtml(s.title)}` : ""}</strong><br>
          ${escapeHtml(s.preview || "")}
        </div>
      `).join("")}</div>`
    : "";

  const copyBtnHtml = role === "assistant"
    ? `<button class="copy-btn" type="button" data-tip="Copy this AI response to your clipboard.">Copy</button>`
    : "";

  row.innerHTML = `
    <div class="message">
      ${queriedHtml}
      <div>${formatMessage(text)}</div>
      ${sourcesHtml}
      <div class="msg-meta">
        <span>${timeStr}</span>
        ${copyBtnHtml}
      </div>
    </div>
  `;

  if (role === "assistant") {
    const copyBtn = row.querySelector(".copy-btn");
    if (copyBtn) {
      copyBtn.onclick = () => {
        navigator.clipboard?.writeText(String(text || ""));
        copyBtn.textContent = "Copied ✓";
        setTimeout(() => { copyBtn.textContent = "Copy"; }, 1500);
      };
    }
  }

  $("messages").appendChild(row);
  $("messages").scrollTop = $("messages").scrollHeight;
}

async function executeQueuedAsk({ question: q, selectedSource }, signal) {
  addMessage("user", q);

  const loading = document.createElement("div");
  loading.className = "message-row assistant";
  loading.innerHTML = `<div class="message"><span class="spin">⟳</span> Thinking... <button type="button" class="inline-stop-btn">⏹ Stop</button></div>`;
  loading.querySelector(".inline-stop-btn")?.addEventListener("click", () => mainChatQueue.stopCurrent());
  $("messages").appendChild(loading);
  $("messages").scrollTop = $("messages").scrollHeight;

  try {
    let result;

    if (selectedSource === "all") {
      const map = getLoadedSourceMap();
      const selectedKeys = Object.entries(map)
        .filter(([k, info]) => info.loaded && unifiedEnabledSources[k] !== false)
        .map(([k]) => k);

      if (selectedKeys.length === 0) {
        loading.remove();
        addMessage(
          "assistant",
          "No active knowledge sources are selected. Load at least one source (Jira Context, Program KB, Bitbucket, Confluence, or Documents) and ensure its pill is checked above."
        );
        return;
      }

      result = await api("/api/unified/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({
          question: q,
          sources: selectedKeys
        })
      });

      if (result.model) {
        $("aiProviderText").dataset.custom = "1";
        $("aiProviderText").textContent = `Model: ${result.model}${result.processingTimeMs ? ` • Last reply ${result.processingTimeMs} ms` : ""}`;
      }
    } else if (selectedSource === "program") {
      const programStatus = await api("/api/program-project/status", { signal });
      if (!programStatus.loaded) {
        loading.remove();
        addMessage("assistant", "Please load Program Knowledge first by selecting a Program/Project and clicking 'Load Program KB'.");
        return;
      }
      result = await api("/api/program-project/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({
          question: q,
          domain: programFilter.domain || "",
          application: programFilter.application || ""
        })
      });
    } else if (selectedSource === "bitbucket") {
      const bbStatus = await api("/api/bitbucket/status", { signal });
      if (!bbStatus.loaded) {
        loading.remove();
        addMessage("assistant", "Please load a Bitbucket repository first in Bitbucket Hub.");
        return;
      }
      result = await api("/api/bitbucket/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({ question: q })
      });
    } else if (selectedSource === "confluence") {
      const confStatus = await api("/api/confluence/status", { signal });
      if (!confStatus.loaded) {
        loading.remove();
        addMessage("assistant", "Please load Confluence pages first in Confluence Hub.");
        return;
      }
      result = await api("/api/confluence/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({ question: q })
      });
    } else if (selectedSource === "document") {
      const docStatus = await api("/api/document/status", { signal });
      if (!docStatus.loaded) {
        loading.remove();
        addMessage("assistant", "Please upload a document first in Document Processing.");
        return;
      }
      result = await api("/api/document/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({ question: q })
      });
    } else {
      result = await api("/api/ai/chat", {
        method: "POST",
        signal,
        body: JSON.stringify({
          prompt: q,
          jiraContext: window.JiraContext?.context || ""
        })
      });
      if (result.model) {
        $("aiProviderText").dataset.custom = "1";
        $("aiProviderText").textContent = `Model: ${result.model}${result.processingTimeMs ? ` • Last reply ${result.processingTimeMs} ms` : ""}`;
      }
    }

    loading.remove();
    addMessage("assistant", result.content || result.answer, result.sources || [], result.activeSources || []);
  } catch (err) {
    loading.remove();
    if (window.ChatQueue?.isAbortError(err)) {
      const stoppedRow = document.createElement("div");
      stoppedRow.className = "message-row assistant";
      stoppedRow.innerHTML = `<div class="message msg-stopped">⏹ Response stopped by user.</div>`;
      $("messages").appendChild(stoppedRow);
      $("messages").scrollTop = $("messages").scrollHeight;
      return;
    }
    addMessage("assistant", "Unable to contact AI service: " + err.message);
  }
}

const mainChatQueue = window.ChatQueue.createController({
  runTask: executeQueuedAsk,
  queueBarEl: $("chatQueueBar"),
  stopBtnEl: $("stopChatBtn")
});

function ask(text) {
  const q = (text || $("question").value).trim();
  if (!q) return;
  if (!text) $("question").value = "";
  mainChatQueue.enqueue({
    question: q,
    selectedSource: $("knowledgeSource").value
  });
}

// ======================================================
// Event Wiring
// ======================================================
$("knowledgeSource").onchange = () => {
  const src = $("knowledgeSource").value;
  if (src === "all") {
    renderUnifiedSourcesBar();
    renderStarters();
    return;
  }
  const labels = {
    jira: "✓ Grounded in loaded Jira test cases",
    program: "✓ Grounded in loaded Program/Project issues",
    bitbucket: "✓ Grounded in indexed Bitbucket repository",
    confluence: "✓ Grounded in loaded Confluence pages",
    document: "✓ Grounded in uploaded document chunks"
  };
  $("chatGroundSubtitle").textContent = labels[src] || "✓ Answers grounded in approved sources";
  renderUnifiedSourcesBar();
  renderStarters();
};

$("domainSelector").onclick = () => $("domainMenu").classList.toggle("hidden");

document.addEventListener("click", e => {
  if (!e.target.closest(".selector-wrap")) {
    $("domainMenu").classList.add("hidden");
  }
});

$("domainMenu").onclick = e => {
  const btn = e.target.closest("[data-domain]");
  const d = btn?.dataset.domain;
  if (!d) return;
  domain = d;
  if ($("contextDomain")) $("contextDomain").value = d;
  $("domainMenu").classList.add("hidden");
  updateSelectedWorkspaceLabels();
};

$("appSelect").onchange = e => {
  application = e.target.value;
  if ($("contextApp")) $("contextApp").value = application;
  updateSelectedWorkspaceLabels();
  renderStarters();
  if (liveState.programStatus?.loaded && activeAnalyticsSource === "program") {
    applyProgramZeroApiFilter(programFilter.domain, application);
  }
};

$("contextApp").onchange = e => {
  application = e.target.value;
  if ($("appSelect")) $("appSelect").value = application;
  updateSelectedWorkspaceLabels();
  renderStarters();
  if (liveState.programStatus?.loaded && activeAnalyticsSource === "program") {
    applyProgramZeroApiFilter(programFilter.domain, application);
  }
};

$("contextProgramProject").onchange = () => {
  const selectedProg = $("contextProgramProject").value.trim();
  const currentJql = $("contextJql").value.trim();
  if (selectedProg) {
    if (/^issuetype\s*=\s*"Test Cases"/i.test(currentJql)) {
      $("contextJql").value = "";
    }
  } else if (!currentJql) {
    $("contextJql").value = connectedUser?.username
      ? `issuetype = "Test Cases" AND assignee = "${connectedUser.username}"`
      : 'issuetype = "Test Cases"';
  }
  updateSelectedWorkspaceLabels();
};

$("syncBtn").onclick = async () => {
  const b = $("syncBtn");
  b.innerHTML = `<span class="spin">⟳</span> Syncing`;
  b.disabled = true;
  try {
    await refreshDashboardSummary();
  } finally {
    b.innerHTML = `↻ Sync Sources`;
    b.disabled = false;
  }
};

$("metricCardJira").onclick = () => {
  activeAnalyticsSource = "jira";
  updateDynamicDashboard();
  $("knowledgeSource").value = "jira";
  $("knowledgeSource").onchange();
  ($("jiraAnalyticsStrip").classList.contains("hidden") ? $("chatCard") : $("jiraAnalyticsStrip")).scrollIntoView({ behavior: "smooth", block: "start" });
};
$("metricCardProgram").onclick = () => {
  activeAnalyticsSource = "program";
  updateDynamicDashboard();
  $("knowledgeSource").value = "program";
  $("knowledgeSource").onchange();
  ($("jiraAnalyticsStrip").classList.contains("hidden") ? $("chatCard") : $("jiraAnalyticsStrip")).scrollIntoView({ behavior: "smooth", block: "start" });
};
$("metricCardBitbucket").onclick = () => { window.location.href = "/bitbucket-hub.html"; };
$("metricCardDoc").onclick = () => { window.location.href = "/document-hub.html"; };
