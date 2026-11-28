const $ = id => document.getElementById(id);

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

function setConnection(ok, text) {
  jiraConnected = Boolean(ok);
  $("jiraDot").classList.toggle("ok", jiraConnected);
  $("connectionText").textContent = text;
}

async function api(path, options = {}) {
  const r = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });
  const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(body.error || body.message || `HTTP ${r.status}`);
  return body;
}

function getStartersForSource(src) {
  if (src === "all") {
    return [
      "Give a unified summary combining all currently loaded knowledge sources",
      "Cross-check requirements/docs, code, and Jira tickets — what gaps or mismatches exist?",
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
    .map(p => `<button class="starter">${escapeHtml(p)}</button>`)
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
  $("factDomain").textContent = domain || "—";
  $("factApplication").textContent = application || (loadedAppCount > 1 ? `${loadedAppCount} applications` : "—");

  const prog = $("contextProgramProject")?.value || liveState.jiraContext?.programProject || liveState.programStatus?.projectName || "";
  $("factProgram").textContent = prog || "—";

  if (application) {
    $("question").placeholder = `Ask anything about ${application}...`;
    $("heroSubtitle").textContent = `Active workspace for ${application}${domain ? ` (${domain})` : ""}. All metrics, analytics, and sources below reflect live loaded data.`;
  } else if (loadedAppCount > 1) {
    $("question").placeholder = `Ask across all ${loadedAppCount} loaded applications...`;
    $("heroSubtitle").textContent = `Showing ${loadedAppCount} applications${domain ? ` in ${domain}` : ""}. Pick any application on the right to filter instantly with zero Jira API calls.`;
  }
}

function fillDomainMenu() {
  const domainsList = jiraMetadata.domains || [];
  if (domainsList.length === 0) {
    $("domainMenu").innerHTML = `<div class="muted" style="padding:8px;font-size:11px">Connect to Jira to load domains</div>`;
    return;
  }
  $("domainMenu").innerHTML = domainsList
    .map(d => `<button class="btn" style="width:100%;margin:2px 0;height:32px;font-size:11px;justify-content:flex-start" data-domain="${escapeHtml(d)}">${escapeHtml(d)}</button>`)
    .join("");
}

function buildApplicationOptionsHtml(loadedHealthRows, allMetaApps) {
  const loadedRows = (loadedHealthRows || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );
  const loadedSet = new Set(loadedRows.map(r => r.application));
  const remainingApps = (allMetaApps || []).filter(a => a && !loadedSet.has(a));

  if (loadedRows.length === 0) {
    if (remainingApps.length === 0) {
      return `<option value="">No application loaded</option>`;
    }
    return remainingApps.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("");
  }

  const parts = [];
  if (loadedRows.length > 1) {
    parts.push(`<option value="">All Loaded Applications (${loadedRows.length} apps)</option>`);
  }
  parts.push(
    `<optgroup label="In Loaded Tickets (${loadedRows.length})">` +
    loadedRows.map(r => `<option value="${escapeHtml(r.application)}">${escapeHtml(r.application)} (${r.total.toLocaleString()})</option>`).join("") +
    `</optgroup>`
  );
  if (remainingApps.length > 0) {
    parts.push(
      `<optgroup label="All Jira Applications">` +
      remainingApps.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("") +
      `</optgroup>`
    );
  }
  return parts.join("");
}

function syncDropdownsFromLoadedAnalytics(analytics, { preserveSelection = false } = {}) {
  if (!analytics) return;

  const detectedDomains = (analytics.domains || []).filter(Boolean);
  if (detectedDomains.length > 0) {
    const primaryDomain = detectedDomains[0];
    domain = primaryDomain;

    const domSelect = $("contextDomain");
    if (domSelect) {
      const existingVals = new Set(Array.from(domSelect.options).map(o => o.value));
      detectedDomains.forEach(d => {
        if (!existingVals.has(d)) {
          const opt = document.createElement("option");
          opt.value = d;
          opt.textContent = d;
          domSelect.appendChild(opt);
        }
      });
      domSelect.disabled = false;
      domSelect.value = primaryDomain;
    }
    if (!(jiraMetadata.domains || []).includes(primaryDomain)) {
      jiraMetadata.domains = [primaryDomain, ...(jiraMetadata.domains || [])];
      fillDomainMenu();
    }
  }

  const loadedHealthRows = (analytics.applicationHealth || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );
  const allMetaApps = jiraMetadata.applications || [];
  const optionsHtml = buildApplicationOptionsHtml(loadedHealthRows, allMetaApps);

  if ($("contextApp")) {
    $("contextApp").innerHTML = optionsHtml;
    $("contextApp").disabled = loadedHealthRows.length === 0 && allMetaApps.length === 0;
  }
  if ($("appSelect")) {
    $("appSelect").innerHTML = optionsHtml;
    $("appSelect").disabled = loadedHealthRows.length === 0 && allMetaApps.length === 0;
  }

  if (!preserveSelection) {
    if (loadedHealthRows.length === 1) {
      application = loadedHealthRows[0].application;
    } else if (loadedHealthRows.length > 1) {
      application = "";
    }
  }

  if ($("contextApp")) $("contextApp").value = application;
  if ($("appSelect")) $("appSelect").value = application;

  updateSelectedWorkspaceLabels();
  renderStarters();
}

function fillAppSelectDropdown() {
  const activeAnalytics =
    (activeAnalyticsSource === "program" && liveState.programStatus?.analytics)
      ? liveState.programStatus.analytics
      : (liveState.jiraContext?.analytics || liveState.programStatus?.analytics);
  const loadedRows = (activeAnalytics?.applicationHealth || []).filter(
    r => r.application && r.application !== "Unspecified Application"
  );
  if (loadedRows.length > 0) {
    syncDropdownsFromLoadedAnalytics(activeAnalytics, { preserveSelection: true });
    return;
  }

  const apps = jiraMetadata.applications || [];
  const s = $("appSelect");
  if (apps.length === 0) {
    s.innerHTML = `<option value="">No application loaded</option>`;
    s.disabled = true;
    return;
  }
  s.disabled = false;
  s.innerHTML = apps.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("");
  if (application && apps.includes(application)) {
    s.value = application;
  } else {
    application = apps[0];
    s.value = application;
  }
  updateSelectedWorkspaceLabels();
  renderStarters();
}
