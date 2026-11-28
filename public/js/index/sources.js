function buildDynamicSources() {
  const items = [];

  if (liveState.jiraContext && Array.isArray(liveState.jiraContext.issues)) {
    liveState.jiraContext.issues.forEach(issue => {
      const extra = [issue.issuetype, issue.status, issue.testPhase, issue.priority].filter(Boolean).join(" • ");
      items.push({
        type: "Jira",
        icon: "J",
        iconClass: "violet",
        title: `${issue.key} - ${issue.summary || "(No summary)"}`,
        meta: `Jira • ${extra || "Loaded"}`,
        askPrompt: `Give details and coverage summary for Jira issue ${issue.key}`
      });
    });
  }

  if (liveState.programStatus?.loaded) {
    items.push({
      type: "Program",
      icon: "P",
      iconClass: "blue",
      title: `Program KB: ${liveState.programStatus.projectName}`,
      meta: `Program • ${liveState.programStatus.totalIssues || 0} issues • ${liveState.programStatus.totalChunks || 0} chunks`,
      askPrompt: `Summarize the loaded Program/Project ${liveState.programStatus.projectName}`
    });
  }

  if (liveState.bitbucketStatus?.loaded) {
    items.push({
      type: "Bitbucket",
      icon: "B",
      iconClass: "cyan",
      title: `Repo: ${liveState.bitbucketStatus.repository} (${liveState.bitbucketStatus.branch || "default"})`,
      meta: `Bitbucket • ${liveState.bitbucketStatus.totalFiles || 0} files • ${liveState.bitbucketStatus.totalCommits || 0} commits`,
      href: "/bitbucket-hub.html"
    });
    (liveState.bitbucketStatus.files || []).slice(0, 12).forEach(f => {
      items.push({
        type: "Bitbucket",
        icon: "F",
        iconClass: "cyan",
        title: f.path,
        meta: `Bitbucket File • ${f.size || 0} chars`,
        href: "/bitbucket-hub.html"
      });
    });
  }

  if (liveState.confluenceStatus?.loaded) {
    items.push({
      type: "Confluence",
      icon: "C",
      iconClass: "blue",
      title: `Confluence: ${liveState.confluenceStatus.rootPageTitle || liveState.confluenceStatus.spaceName || liveState.confluenceStatus.spaceKey || "Loaded Pages"}`,
      meta: `Confluence • ${liveState.confluenceStatus.totalPages || 0} pages • ${liveState.confluenceStatus.totalChunks || 0} chunks`,
      href: "/confluence-hub.html"
    });
    (liveState.confluenceStatus.pages || []).slice(0, 12).forEach(p => {
      items.push({
        type: "Confluence",
        icon: "P",
        iconClass: "blue",
        title: p.title || `Page ${p.id}`,
        meta: `Confluence Page • ${p.spaceKey || ""} • v${p.version || 1}`,
        href: "/confluence-hub.html"
      });
    });
  }

  if (liveState.documentStatus?.loaded) {
    const docs = Array.isArray(liveState.documentStatus.documents) ? liveState.documentStatus.documents : [];
    if (docs.length > 0) {
      docs.forEach(d => {
        items.push({
          type: "Document",
          icon: "D",
          iconClass: "amber",
          title: `Document: ${d.fileName}`,
          meta: `Document • ${d.totalChunks || 0} chunks • ${(d.totalCharacters || 0).toLocaleString()} chars${d.enabled === false ? " (excluded)" : ""}`,
          href: "/document-hub.html"
        });
      });
    } else {
      items.push({
        type: "Document",
        icon: "D",
        iconClass: "amber",
        title: `Document: ${liveState.documentStatus.fileName}`,
        meta: `Document • ${liveState.documentStatus.totalChunks || 0} chunks • ${liveState.documentStatus.totalCharacters || 0} chars`,
        href: "/document-hub.html"
      });
    }
  }

  return items;
}

function renderSources() {
  const q = $("sourceSearch").value.toLowerCase().trim();
  const f = $("sourceFilter").value;
  const allItems = buildDynamicSources();
  const filtered = allItems.filter(s =>
    (f === "All" || s.type === f) &&
    (s.title.toLowerCase().includes(q) || s.meta.toLowerCase().includes(q))
  );

  const visible = showAllSources ? filtered : filtered.slice(0, 8);
  const toggleBtn = $("toggleAllSourcesBtn");

  if (filtered.length <= 8) {
    toggleBtn.classList.add("hidden");
  } else {
    toggleBtn.classList.remove("hidden");
    toggleBtn.textContent = showAllSources
      ? "Show fewer sources"
      : `Show all ${filtered.length} loaded sources`;
  }

  if (visible.length === 0) {
    $("sourceList").innerHTML = `<p class="muted" style="text-align:center;padding:18px;font-size:12px">${allItems.length === 0 ? "No sources loaded yet. Load Jira context, Program KB, Bitbucket repo, Confluence pages, or a document." : "No matching sources"}</p>`;
    return;
  }

  $("sourceList").innerHTML = visible
    .map((s, idx) => `
      <div class="source" data-source-idx="${idx}">
        <div class="source-icon ${s.iconClass}">${escapeHtml(s.icon)}</div>
        <div>
          <div class="source-title">${escapeHtml(s.title)}</div>
          <div class="source-meta">${escapeHtml(s.meta)}</div>
        </div>
      </div>
    `)
    .join("");

  $("sourceList").querySelectorAll(".source").forEach((el, idx) => {
    el.onclick = () => {
      const item = visible[idx];
      if (!item) return;
      if (item.href) {
        window.location.href = item.href;
      } else if (item.askPrompt) {
        if (item.type === "Program") $("knowledgeSource").value = "program";
        if (item.type === "Jira") $("knowledgeSource").value = "jira";
        renderStarters();
        ask(item.askPrompt);
        $("chatCard").scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };
  });
}
