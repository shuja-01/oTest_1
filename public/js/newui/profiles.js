// ======================================================
// One-Click Application Workspace Profiles UI
// ======================================================
let savedWorkspaceProfiles = [];

async function loadWorkspaceProfilesList() {
  try {
    const data = await api("/api/profiles");
    savedWorkspaceProfiles = Array.isArray(data.profiles) ? data.profiles : [];
    const sel = $("workspaceProfileSelect");
    if (savedWorkspaceProfiles.length === 0) {
      sel.innerHTML = `<option value="">No saved profiles yet</option>`;
      $("loadWorkspaceProfileBtn").disabled = true;
    } else {
      const prev = sel.value;
      sel.innerHTML = `<option value="">Select Workspace Profile (${savedWorkspaceProfiles.length})...</option>` +
        savedWorkspaceProfiles.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}${p.application ? ` — ${escapeHtml(p.application)}` : ""}</option>`).join("");
      if (prev && savedWorkspaceProfiles.some(p => p.id === prev)) sel.value = prev;
      $("loadWorkspaceProfileBtn").disabled = false;
    }
    renderProfileModalList();
  } catch {
    // Ignore transient profile load errors
  }
}

function renderProfileModalList() {
  const box = $("profileModalList");
  if (!box) return;
  if (savedWorkspaceProfiles.length === 0) {
    box.innerHTML = `<div class="muted" style="font-size:12px;padding:10px 0">No saved workspace profiles yet. Create one below or click "Save Current".</div>`;
    return;
  }
  box.innerHTML = savedWorkspaceProfiles.map(p => {
    const tags = [
      p.jira?.enabled ? `Jira (${p.jira.programProject || p.jira.mode})` : "",
      p.bitbucket?.enabled ? `BB (${p.bitbucket.projectKey}/${p.bitbucket.repoSlug})` : "",
      p.confluence?.enabled ? `Conf (${(p.confluence.pageInputs || []).length || p.confluence.spaceKey})` : ""
    ].filter(Boolean).join(" • ");
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border:1px solid var(--border);border-radius:11px;margin-bottom:7px;background:var(--surface-soft)">
        <div style="min-width:0;flex:1">
          <div style="font-size:12.5px;font-weight:700;color:var(--text)">${escapeHtml(p.name)}</div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">${escapeHtml(tags || "No hubs configured")}</div>
        </div>
        <button type="button" class="btn sm danger-soft" data-del-profile="${escapeHtml(p.id)}" data-tip="Delete this saved workspace profile from workspace-profiles.json.">Delete</button>
      </div>
    `;
  }).join("");

  box.querySelectorAll("[data-del-profile]").forEach(btn => {
    btn.onclick = async () => {
      if (!confirm("Delete this workspace profile?")) return;
      try {
        await api("/api/profiles/delete", {
          method: "POST",
          body: JSON.stringify({ id: btn.dataset.delProfile })
        });
        await loadWorkspaceProfilesList();
      } catch (err) {
        alert(err.message || "Delete failed.");
      }
    };
  });
}

$("saveCurrentProfileBtn").onclick = async () => {
  const defaultName =
    (liveState.jiraContext?.application || liveState.programStatus?.projectName || liveState.bitbucketStatus?.repoSlug || "My App") + " Workspace";
  const name = prompt("Enter a name for this Application Workspace Profile:", defaultName);
  if (!name || !name.trim()) return;

  try {
    const res = await api("/api/profiles", {
      method: "POST",
      body: JSON.stringify({
        fromCurrentState: true,
        name: name.trim(),
        domain,
        application
      })
    });
    await loadWorkspaceProfilesList();
    if (res.saved?.id) $("workspaceProfileSelect").value = res.saved.id;
    addMessage("assistant", `Saved workspace profile **${res.saved?.name}** locally! Next time, select it and click **🚀 Load Full Workspace** to reload all linked hubs in one click.`);
  } catch (err) {
    alert("Failed to save profile: " + err.message);
  }
};

$("loadWorkspaceProfileBtn").onclick = async () => {
  const id = $("workspaceProfileSelect").value;
  if (!id) {
    alert("Please select a Workspace Profile first.");
    return;
  }
  const btn = $("loadWorkspaceProfileBtn");
  const statusBar = $("profileLoadStatusBar");
  btn.disabled = true;
  btn.innerHTML = `<span class="spin">⟳</span> Loading Workspace...`;
  statusBar.classList.remove("hidden");
  statusBar.innerHTML = `<span class="pill">Loading Jira, Bitbucket, and Confluence from profile...</span>`;

  try {
    const res = await api("/api/profiles/load", {
      method: "POST",
      body: JSON.stringify({ id })
    });
    statusBar.innerHTML = (res.steps || []).map(st => {
      const icon = st.status === "ok" ? "✓" : st.status === "error" ? "✕" : "–";
      const bg = st.status === "ok" ? "#ecfdf5" : st.status === "error" ? "#fef2f2" : "#f1f5f9";
      const col = st.status === "ok" ? "#047857" : st.status === "error" ? "#b91c1c" : "#64748b";
      return `<span class="pill" style="background:${bg};color:${col};border-color:transparent">${icon} <strong>${escapeHtml(st.source.toUpperCase())}:</strong> ${escapeHtml(st.summary)}</span>`;
    }).join("");

    activeAnalyticsSource = res.profile?.jira?.mode === "program" ? "program" : "jira";
    programFilter = { domain: "", application: "", filteredResult: null };
    $("knowledgeSource").value = "all";
    await refreshDashboardSummary();
    const loadedAnalytics =
      activeAnalyticsSource === "program"
        ? liveState.programStatus?.analytics
        : liveState.jiraContext?.analytics;
    if (loadedAnalytics) {
      syncDropdownsFromLoadedAnalytics(loadedAnalytics, { preserveSelection: false });
    }
    $("knowledgeSource").onchange();

    addMessage(
      "assistant",
      `Loaded Workspace Profile **${res.profile?.name}**! Chat is now in **✦ All Loaded Sources (Unified)** mode — ask cross-source questions below or open **🎓 KT Pack** to generate a Day-1 Onboarding Guide.`
    );
  } catch (err) {
    statusBar.innerHTML = `<span class="pill" style="background:#fef2f2;color:#b91c1c">✕ ${escapeHtml(err.message)}</span>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "🚀 Load Full Workspace";
  }
};

$("manageProfilesBtn").onclick = () => {
  $("profileManagerModal").classList.remove("hidden");
  renderProfileModalList();
};
$("closeProfileModalBtn").onclick = () => {
  $("profileManagerModal").classList.add("hidden");
};
$("profileManagerModal").onclick = e => {
  if (e.target === $("profileManagerModal")) $("profileManagerModal").classList.add("hidden");
};
$("createProfileFormBtn").onclick = async () => {
  const name = $("pmName").value.trim();
  if (!name) return alert("Profile Name is required.");
  try {
    await api("/api/profiles", {
      method: "POST",
      body: JSON.stringify({
        name,
        domain: $("pmDomain").value.trim(),
        application: $("pmApp").value.trim(),
        jira: {
          enabled: Boolean($("pmProgram").value.trim() || $("pmJql").value.trim()),
          mode: $("pmProgram").value.trim() ? "program" : "context",
          programProject: $("pmProgram").value.trim(),
          jql: $("pmJql").value.trim(),
          maxResults: "all"
        },
        bitbucket: {
          enabled: Boolean($("pmBbProject").value.trim() && $("pmBbSlug").value.trim()),
          projectKey: $("pmBbProject").value.trim(),
          repoSlug: $("pmBbSlug").value.trim(),
          branch: $("pmBbBranch").value.trim(),
          maxFiles: 30
        },
        confluence: {
          enabled: Boolean($("pmConfUrls").value.trim()),
          pageInput: $("pmConfUrls").value.trim(),
          includeChildren: true,
          includeComments: true,
          includeAttachments: true
        }
      })
    });
    ["pmName", "pmDomain", "pmApp", "pmProgram", "pmJql", "pmBbProject", "pmBbSlug", "pmBbBranch", "pmConfUrls"].forEach(id => { $(id).value = ""; });
    await loadWorkspaceProfilesList();
  } catch (err) {
    alert(err.message || "Failed to create profile.");
  }
};

// Initialize dynamic UI on page load
renderStarters();
fillDomainMenu();
updateDynamicDashboard();
refreshDashboardSummary();
loadWorkspaceProfilesList();
