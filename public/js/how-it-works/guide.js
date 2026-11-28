// Interactive Hub Tabs
document.querySelectorAll("#hubTabs .tab-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#hubTabs .tab-btn").forEach(b => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
    btn.classList.add("active");
    const target = document.getElementById(btn.dataset.tab);
    if (target) target.classList.add("active");
  });
});

// Interactive FAQ Accordion
document.querySelectorAll(".faq-q").forEach(q => {
  q.addEventListener("click", () => {
    q.closest(".faq-item").classList.toggle("open");
  });
});

// Instant Guide Search Filter
const searchInput = document.getElementById("guideSearch");
const clearBtn = document.getElementById("clearSearchBtn");

function applyGuideSearch() {
  const q = (searchInput.value || "").trim().toLowerCase();
  clearBtn.style.display = q ? "inline-flex" : "none";

  // Filter sections & FAQ items & cheat table rows
  document.querySelectorAll(".searchable").forEach(sec => {
    if (!q) {
      sec.classList.remove("search-hidden");
      return;
    }
    const match = sec.textContent.toLowerCase().includes(q);
    sec.classList.toggle("search-hidden", !match);
  });

  document.querySelectorAll(".cheat-table tbody tr").forEach(tr => {
    tr.classList.toggle("search-hidden", Boolean(q) && !tr.textContent.toLowerCase().includes(q));
  });

  document.querySelectorAll(".faq-item").forEach(item => {
    const hit = !q || item.textContent.toLowerCase().includes(q);
    item.classList.toggle("search-hidden", !hit);
    if (q && hit) item.classList.add("open");
  });

  // Auto-switch hub tab if a specific non-active tab matches the query
  if (q) {
    const matchingTab = Array.from(document.querySelectorAll(".tab-panel")).find(p =>
      p.textContent.toLowerCase().includes(q)
    );
    if (matchingTab) {
      document.querySelectorAll("#hubTabs .tab-btn").forEach(b => {
        b.classList.toggle("active", b.dataset.tab === matchingTab.id);
      });
      document.querySelectorAll(".tab-panel").forEach(p => {
        p.classList.toggle("active", p.id === matchingTab.id);
      });
    }
  }
}

searchInput.addEventListener("input", applyGuideSearch);
clearBtn.addEventListener("click", () => {
  searchInput.value = "";
  applyGuideSearch();
  searchInput.focus();
});
