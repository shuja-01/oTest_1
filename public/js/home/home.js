const $ = id => document.getElementById(id);

function getInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function setBadge(id, text, isActive) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("active", Boolean(isActive));
}

function setPill(id, text, isOn) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("on", Boolean(isOn));
}

async function loadHomeSummary() {
  try {
    const res = await fetch("/api/dashboard/summary");
    if (!res.ok) return;
    const s = await res.json();

    const connected = Boolean(s.connected);
    const displayName = s.user?.displayName || s.user?.username || "Guest";
    $("homeAvatar").textContent = connected ? getInitials(displayName) : "?";
    $("homeUserName").textContent = connected ? displayName : "Not Signed In";
    $("homeConnDot").classList.toggle("ok", connected);
    $("homeConnLabel").textContent = connected ? "Connected" : "Not Connected";
    $("homeConnSub").textContent = connected ? displayName : "Sign in to load Jira & Confluence";
    $("homeConnectLink").textContent = connected ? "Switch Account" : "Sign In to Jira";
    $("signOutBtn").textContent = connected ? "Sign Out" : "Sign In";

    if (connected && s.user?.displayName) {
      const firstName = s.user.displayName.split(/\s+/)[0];
      $("welcomeHeading").textContent = `Welcome back, ${firstName}`;
    } else {
      $("welcomeHeading").textContent = "Welcome to Application Knowledge Hub";
    }

    const jiraCount = (s.jira?.count || 0) + (s.program?.totalIssues || 0);
    const bbFiles = s.bitbucket?.totalFiles || 0;
    const confPages = s.confluence?.totalPages || 0;
    const docCount = s.document?.totalDocuments || (s.document?.loaded ? 1 : 0);

    const loadedSourcesCount = [
      (s.jira?.count || 0) > 0,
      Boolean(s.program?.loaded),
      bbFiles > 0,
      confPages > 0,
      docCount > 0
    ].filter(Boolean).length;

    setBadge("badgeUnifiedAi", `${loadedSourcesCount}/5 loaded`, loadedSourcesCount > 0);
    setBadge("badgeJira", jiraCount > 0 ? `${jiraCount.toLocaleString()} issues` : "Ready", jiraCount > 0);
    setBadge("badgeBB", bbFiles > 0 ? `${bbFiles.toLocaleString()} files` : "0 files", bbFiles > 0);
    setBadge("badgeConf", confPages > 0 ? `${confPages.toLocaleString()} pages` : "0 pages", confPages > 0);
    setBadge("badgeDoc", docCount > 0 ? `${docCount} doc${docCount === 1 ? "" : "s"}` : "0 docs", docCount > 0);

    setPill("pillJira", `Jira: ${(s.jira?.count || 0).toLocaleString()}`, (s.jira?.count || 0) > 0);
    setPill("pillProgram", s.program?.loaded ? `Program: ${s.program.projectName} (${(s.program.totalIssues || 0).toLocaleString()})` : "Program KB: Not loaded", Boolean(s.program?.loaded));
    setPill("pillBB", `Bitbucket: ${bbFiles.toLocaleString()} files`, bbFiles > 0);
    setPill("pillConf", `Confluence: ${confPages.toLocaleString()} pages`, confPages > 0);
    setPill("pillDoc", `Docs: ${docCount}`, docCount > 0);
    setPill("pillAi", s.ai?.enabled ? `AI: ${s.ai.model || "Active"}` : "AI: Disabled", Boolean(s.ai?.enabled));

    let readiness = 0;
    if (connected) readiness += 20;
    if (jiraCount > 0) readiness += 25;
    if (bbFiles > 0) readiness += 20;
    if (confPages > 0) readiness += 15;
    if (docCount > 0) readiness += 20;
    readiness = Math.min(100, readiness);
    $("homeReadinessPct").textContent = `${readiness}%`;
    $("homeReadinessFill").style.width = `${readiness}%`;
    $("homeSyncTime").textContent = `Synced ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  } catch {
    $("homeConnLabel").textContent = "Server Unavailable";
  }
}

$("hubSearchInput").addEventListener("input", () => {
  const q = $("hubSearchInput").value.trim().toLowerCase();
  let visible = 0;
  document.querySelectorAll("#hubCardsGrid .hub-card").forEach(card => {
    const hay = `${card.textContent} ${card.dataset.keywords || ""}`.toLowerCase();
    const match = !q || hay.includes(q);
    card.classList.toggle("hidden", !match);
    if (match) visible += 1;
  });
  $("cardMatchCount").textContent = `${visible} module${visible === 1 ? "" : "s"} shown`;
});

$("refreshHomeBtn").addEventListener("click", () => loadHomeSummary());

$("signOutBtn").addEventListener("click", async () => {
  try {
    await fetch("/api/disconnect", { method: "POST" });
  } catch { /* ignore */ }
  window.location.href = "/login.html";
});

loadHomeSummary();
