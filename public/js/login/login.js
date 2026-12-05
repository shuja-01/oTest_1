const $ = id => document.getElementById(id);

function getSafeNextUrl() {
  const params = new URLSearchParams(window.location.search);
  const next = (params.get("next") || "").trim();
  if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login")) {
    return next;
  }
  return "/home.html";
}

function showError(msg) {
  const box = $("loginErrorBox");
  if (!box) return;
  box.textContent = msg;
  box.classList.remove("hidden");
}

function clearError() {
  const box = $("loginErrorBox");
  if (box) box.classList.add("hidden");
}

async function initLoginPage() {
  const params = new URLSearchParams(window.location.search);
  const isSwitch = params.get("switch") === "1";

  try {
    const res = await fetch("/api/dashboard/summary");
    if (!res.ok) return;
    const summary = await res.json();

    if (summary.defaultJiraUrl && $("jiraUrl") && !$("jiraUrl").value.trim()) {
      $("jiraUrl").value = summary.defaultJiraUrl;
    }

    if (summary.connected) {
      if (!isSwitch) {
        window.location.replace(getSafeNextUrl());
        return;
      }
      const userLabel = summary.user?.displayName || summary.user?.username || "Active Jira Session";
      $("activeSessionUser").textContent = `Connected as ${userLabel}`;
      $("activeSessionBanner").classList.remove("hidden");
    }
  } catch {
    // Ignore transient network errors on initial check
  }
}

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  clearError();

  const baseUrl = $("jiraUrl").value.trim();
  const username = $("jiraUser").value.trim();
  const secret = $("jiraSecret").value;
  const authType = $("authType").value;

  if (!baseUrl || !username || !secret) {
    showError("Please enter Jira Base URL, Login ID, and Password / Token.");
    return;
  }

  const btn = $("loginSubmitBtn");
  btn.disabled = true;
  btn.textContent = "⟳ Signing in to Jira...";

  try {
    const res = await fetch("/api/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseUrl, username, secret, authType })
    });
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (!res.ok) {
      throw new Error(body.error || body.message || "Jira authentication failed.");
    }
    $("jiraSecret").value = "";
    window.location.href = getSafeNextUrl();
  } catch (err) {
    showError("Sign-in failed: " + (err.message || "Unable to connect to Jira."));
    btn.disabled = false;
    btn.textContent = "Sign In & Open Home Hub →";
  }
});

initLoginPage();
