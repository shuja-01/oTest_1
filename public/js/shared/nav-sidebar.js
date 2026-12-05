(function initGlobalSidebar() {
  if (document.querySelector(".global-sidebar") || document.querySelector(".home-sidebar")) return;

  const path = (window.location.pathname || "/").toLowerCase();
  const matchPath = targets => targets.some(t => path === t || path.endsWith(t));

  const SECTIONS = [
    {
      label: "Workspaces",
      items: [
        { href: "/home.html", icon: "🏠", text: "Home Launcher", match: ["/home", "/home.html"] },
        { href: "/ai-chat.html", icon: "✦", text: "Unified AI Chat", match: ["/ai-chat", "/ai-chat.html", "/unified-chat"] },
        { href: "/jira-workspace.html", icon: "📊", text: "Jira Workspace", match: ["/jira-workspace.html", "/workspace", "/index.html"] },
        { href: "/issue-finder.html", icon: "🔍", text: "Similar Issue Finder", match: ["/issue-finder", "/issue-finder.html", "/duplicate-finder"] },
        { href: "/testcase-exporter.html", icon: "🧪", text: "Test Case Exporter", match: ["/testcase-exporter", "/testcase-exporter.html", "/test-exporter"] },
        { href: "/bitbucket-hub.html", icon: "📦", text: "Bitbucket Hub", match: ["/bitbucket-hub.html"] },
        { href: "/bitbucket-diagram.html", icon: "🔀", text: "Flow Diagrams", match: ["/bitbucket-diagram.html"] },
        { href: "/confluence-hub.html", icon: "📘", text: "Confluence Hub", match: ["/confluence-hub.html"] },
        { href: "/document-hub.html", icon: "📄", text: "Document Hub", match: ["/document-hub.html"] },
        { href: "/onboarding-hub.html", icon: "🎓", text: "New Joiner KT Studio", match: ["/onboarding-hub.html"] }
      ]
    },
    {
      label: "Documentation",
      items: [
        { href: "/how-it-works.html", icon: "📖", text: "How It Works", match: ["/how-it-works.html", "/guide", "/help"] },
        { href: "/pages-guide.html", icon: "🗂️", text: "Pages Guide", match: ["/pages-guide.html", "/pages", "/pages-guide"] },
        { href: "/tool-overview.html", icon: "🧭", text: "Tool Overview", match: ["/tool-overview.html", "/overview", "/about"] }
      ]
    }
  ];

  const navHtml = SECTIONS.map(sec => {
    const links = sec.items.map(item => {
      const cls = matchPath(item.match) ? "gs-item active" : "gs-item";
      return `<a class="${cls}" href="${item.href}"><span class="gs-ic">${item.icon}</span><span>${item.text}</span></a>`;
    }).join("");
    return `<div class="gs-label">${sec.label}</div>${links}`;
  }).join("");

  const aside = document.createElement("aside");
  aside.className = "global-sidebar";
  aside.setAttribute("aria-label", "Global navigation");
  aside.innerHTML = `
    <a class="gs-brand" href="/home.html">
      <div class="gs-logo">
        <svg width="19" height="19" viewBox="0 0 36 36" fill="none" aria-hidden="true">
          <path d="M18 3L31 29H22.2L18 20.5L13.8 29H5L18 3Z" fill="#FFFFFF"/>
          <path d="M18 14.5L23.5 29H12.5L18 14.5Z" fill="#79E2F2"/>
        </svg>
      </div>
      <div>
        <strong>Knowledge Hub</strong>
        <span>Capgemini • Atlassian</span>
      </div>
    </a>
    <nav class="gs-nav">${navHtml}</nav>
    <div class="gs-footer">
      <a class="gs-item" href="/login.html?switch=1"><span class="gs-ic">🔐</span><span>Switch Jira Account</span></a>
    </div>
  `;

  const backdrop = document.createElement("div");
  backdrop.className = "gs-backdrop";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "gs-mobile-btn";
  toggleBtn.textContent = "☰ Menu";

  const closeMenu = () => {
    aside.classList.remove("open");
    backdrop.classList.remove("open");
  };
  toggleBtn.onclick = () => {
    const isOpen = aside.classList.toggle("open");
    backdrop.classList.toggle("open", isOpen);
  };
  backdrop.onclick = closeMenu;

  document.body.classList.add("has-global-sidebar");
  document.body.prepend(aside);
  document.body.appendChild(backdrop);
  document.body.appendChild(toggleBtn);
})();
