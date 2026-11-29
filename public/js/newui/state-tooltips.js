const $ = id => document.getElementById(id);

// ======================================================
// Smart Floating Tooltip Engine (Event-Delegated)
// ======================================================
(function initSmartTooltips() {
  const tipEl = $("smartTooltip");
  let activeTarget = null;
  let showTimer = null;

  function positionTooltip(target) {
    if (!target || !tipEl.classList.contains("visible")) return;
    const rect = target.getBoundingClientRect();
    const tipRect = tipEl.getBoundingClientRect();
    const pad = 10;

    let top = rect.top - tipRect.height - 9;
    if (top < pad) {
      top = rect.bottom + 9;
    }
    if (top + tipRect.height > window.innerHeight - pad) {
      top = Math.max(pad, window.innerHeight - tipRect.height - pad);
    }

    let left = rect.left + (rect.width - tipRect.width) / 2;
    if (left < pad) left = pad;
    if (left + tipRect.width > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - tipRect.width - pad);
    }

    tipEl.style.top = `${Math.round(top)}px`;
    tipEl.style.left = `${Math.round(left)}px`;
  }

  function showTooltip(target) {
    const text = target?.getAttribute("data-tip");
    if (!text) return;
    clearTimeout(showTimer);
    activeTarget = target;
    showTimer = setTimeout(() => {
      if (activeTarget !== target) return;
      tipEl.textContent = text;
      tipEl.classList.add("visible");
      positionTooltip(target);
    }, 150);
  }

  function hideTooltip() {
    clearTimeout(showTimer);
    activeTarget = null;
    tipEl.classList.remove("visible");
  }

  document.addEventListener("mouseover", e => {
    const target = e.target.closest("[data-tip]");
    if (target && target !== activeTarget) {
      showTooltip(target);
    } else if (!target && activeTarget) {
      hideTooltip();
    }
  });

  document.addEventListener("mouseout", e => {
    if (!activeTarget) return;
    const related = e.relatedTarget?.closest?.("[data-tip]");
    if (related !== activeTarget) {
      hideTooltip();
    }
  });

  document.addEventListener("focusin", e => {
    const target = e.target.closest?.("[data-tip]");
    if (target) showTooltip(target);
  });

  document.addEventListener("focusout", hideTooltip);
  document.addEventListener("mousedown", hideTooltip);
  window.addEventListener("scroll", hideTooltip, true);
  window.addEventListener("resize", hideTooltip);
})();

// ======================================================
// Core Application State (100% Parity with index.html)
// ======================================================
let jiraConnected = false;
let connectedUser = null;
let domain = "";
let application = "";
let showAllSources = false;
let metadataLoaded = false;
let activeAnalyticsSource = "jira";
let programFilter = {
  domain: "",
  application: "",
  filteredResult: null
};
let unifiedEnabledSources = {
  jira: true,
  program: true,
  bitbucket: true,
  confluence: true,
  document: true
};

let jiraMetadata = {
  domains: [],
  applications: [],
  programProjects: []
};

let liveState = {
  ai: { enabled: false, model: "" },
  jiraContext: null,
  programStatus: { loaded: false, totalIssues: 0, projectName: "" },
  bitbucketStatus: { loaded: false, totalFiles: 0, repository: null, branch: "", files: [] },
  confluenceStatus: { loaded: false, totalPages: 0, spaceKey: "", spaceName: "", rootPageTitle: "", pages: [] },
  documentStatus: { loaded: false, totalChunks: 0, fileName: "" }
};

let welcomeMessageText =
  "Hello. Connect to Jira and load context (or switch Knowledge Source to Program, Bitbucket, Confluence, or Document) to start asking grounded questions.";

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getStartersForSource(src) {
  if (src === "all") {
    return [
      "Give a unified summary combining all currently loaded knowledge sources",
      "Cross-check requirements/docs, code, and Jira tickets - what gaps or mismatches exist?",
      "Identify key risks, open defects, and missing test coverage across all loaded sources",
      "Create a concise onboarding brief for a new joiner from all loaded sources"
    ];
  }
  if (src === "program") {
    const pName = liveState.programStatus?.projectName || "this Program/Project";
    return [
      `Summarize the loaded issues for ${pName}`,
      `Group ${pName} issues by issue type and status`,
      `Highlight open or critical items in ${pName}`
    ];
  }
  if (src === "bitbucket") {
    const repo = liveState.bitbucketStatus?.repository || "this repository";
    return [
      `Summarize ${repo} and its architecture`,
      `List the main modules and entry points in ${repo}`,
      `What changed in the recent commits?`,
      `Summarize open and merged pull requests`
    ];
  }
  if (src === "confluence") {
    const pageTitle = liveState.confluenceStatus?.rootPageTitle || liveState.confluenceStatus?.spaceKey || "the loaded Confluence pages";
    return [
      `Summarize ${pageTitle} and its key takeaways`,
      `List action items, owners, and decisions in the loaded Confluence pages`,
      `Which Jira tickets or requirements are referenced in Confluence?`,
      `Summarize comments and attachments on the loaded pages`
    ];
  }
  if (src === "document") {
    const totalDocs = liveState.documentStatus?.totalDocuments || 0;
    if (totalDocs > 1) {
      return [
        `Summarize all ${totalDocs} uploaded documents`,
        `Compare the uploaded documents and highlight key differences`,
        `List key requirements and validations across all documents`,
        `Identify potential gaps or inconsistencies across the uploaded documents`
      ];
    }
    const doc = liveState.documentStatus?.fileName || "the uploaded document";
    return [
      `Summarize ${doc}`,
      `List key requirements and areas covered in ${doc}`,
      `Identify potential gaps or missing details`
    ];
  }
  const appLabel = application || "this application";
  return [
    `Summarize the loaded Jira test cases for ${appLabel}`,
    `Group the loaded Jira test cases by scenario and test phase`,
    `Identify similar or potentially duplicate Jira test cases`,
    `List the main validations and negative scenarios covered`
  ];
}

function renderStarters() {
  const src = $("knowledgeSource").value || "jira";
  const list = getStartersForSource(src);
  $("starters").innerHTML = list
    .map(p => `<button class="starter" type="button" data-tip="Click to send this suggested prompt immediately.">${escapeHtml(p)}</button>`)
    .join("");
}

function applyUserProfile(user) {
  if (!user) return;
  connectedUser = user;
  const display = user.displayName || user.username || "Jira User";
  $("userProfileInfo").style.display = "block";
  $("profileName").textContent = display;

  const initials = display
    .split(" ")
    .filter(Boolean)
    .map(x => x[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  $("userAvatar").textContent = initials || "U";

  welcomeMessageText = `Hello ${display}. I can help you understand this application using approved Jira, Program, Bitbucket, Confluence, and Document knowledge. Ask about architecture, flows, dependencies, test coverage, or scenarios.`;
  if ($("welcome")) $("welcome").textContent = welcomeMessageText;
}

function getLoadedAppCountLabel() {
  const activeAnalytics =
    (activeAnalyticsSource === "program" && liveState.programStatus?.analytics)
      ? liveState.programStatus.analytics
      : (liveState.jiraContext?.analytics || liveState.programStatus?.analytics);
  const rows = (activeAnalytics?.applicationHealth || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );
  return rows.length;
}

function updateSelectedWorkspaceLabels() {
  const loadedAppCount = getLoadedAppCountLabel();
  const activeDomain = domain || "No domain selected";
  const activeApp = application
    ? application
    : (loadedAppCount > 1
      ? `All Loaded Applications (${loadedAppCount} apps)`
      : (liveState.programStatus?.projectName || "Connect to Jira to load workspace"));

  $("domainSide").textContent = domain || "Not selected";
  $("domainCrumb").textContent = activeDomain;
  $("appTitle").textContent = activeApp;
  $("factDomain").textContent = domain || "-";
  $("factApplication").textContent = application || (loadedAppCount > 1 ? `${loadedAppCount} applications` : "-");

  const prog = $("contextProgramProject")?.value || liveState.jiraContext?.programProject || liveState.programStatus?.projectName || "";
  $("factProgram").textContent = prog || "-";

  if (application) {
    $("question").placeholder = `Ask anything about ${application}...`;
    $("heroSubtitle").textContent = `Active workspace for ${application}${domain ? ` (${domain})` : ""}. All metrics, analytics, and sources reflect live loaded data.`;
  } else if (loadedAppCount > 1) {
    $("question").placeholder = `Ask across all ${loadedAppCount} loaded applications...`;
    $("heroSubtitle").textContent = `Showing ${loadedAppCount} applications${domain ? ` in ${domain}` : ""}. Pick any application on the right to filter instantly with zero Jira API calls.`;
  }
}

function renderContextSummaryChips(items) {
  const box = $("contextOutput");
  if (!box) return;
  box.className = "context-output success chips-mode";
  box.innerHTML = (items || [])
    .filter(item => item && item.value)
    .map(item => `<span class="ctx-chip"><strong>${escapeHtml(item.label)}:</strong> ${escapeHtml(item.value)}</span>`)
    .join("");
}

function restoreProgramProjectSelection() {
  const prog = liveState.jiraContext?.programProject || liveState.programStatus?.projectName || "";
  const progSelect = $("contextProgramProject");
  if (!progSelect || !prog) return;
  const exists = Array.from(progSelect.options).some(o => o.value === prog);
  if (!exists) {
    const opt = document.createElement("option");
    opt.value = prog;
    opt.textContent = prog;
    progSelect.appendChild(opt);
  }
  progSelect.disabled = false;
  progSelect.value = prog;
}

function getActiveLoadedAnalytics() {
  return (activeAnalyticsSource === "program" && liveState.programStatus?.analytics)
    ? liveState.programStatus.analytics
    : (liveState.jiraContext?.analytics || liveState.programStatus?.analytics || null);
}
