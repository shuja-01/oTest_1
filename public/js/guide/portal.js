// ======================================================
// Interactive Role Filter (tool-overview.html)
// ======================================================
(function initRoleFilter() {
  const bar = document.getElementById("roleFilterBar");
  if (!bar) return;

  const cards = Array.from(document.querySelectorAll("[data-role-card]"));
  bar.querySelectorAll("[data-role]").forEach(btn => {
    btn.addEventListener("click", () => {
      const selected = btn.dataset.role;
      bar.querySelectorAll("[data-role]").forEach(b => b.classList.toggle("active", b === btn));
      cards.forEach(card => {
        const show = selected === "all" || card.dataset.roleCard === selected;
        card.classList.toggle("is-hidden", !show);
      });
    });
  });
})();

// ======================================================
// Interactive Page Search & Category Filter (pages-guide.html)
// ======================================================
(function initPagesDirectoryFilter() {
  const searchInput = document.getElementById("pagesSearch");
  const clearBtn = document.getElementById("clearPagesSearchBtn");
  const catBar = document.getElementById("pageCategoryBar");
  const badge = document.getElementById("pagesCountBadge");
  const cards = Array.from(document.querySelectorAll(".page-detail[data-page-cat]"));
  if (!cards.length) return;

  let activeCat = "all";

  function applyFilters() {
    const q = (searchInput?.value || "").trim().toLowerCase();
    if (clearBtn) clearBtn.style.display = q ? "inline-flex" : "none";

    let visibleCount = 0;
    cards.forEach(card => {
      const catMatch = activeCat === "all" || card.dataset.pageCat === activeCat;
      const textMatch = !q || card.textContent.toLowerCase().includes(q);
      const show = catMatch && textMatch;
      card.classList.toggle("is-hidden", !show);
      if (show) visibleCount += 1;
    });

    if (badge) {
      badge.textContent = `Showing ${visibleCount} of ${cards.length} pages`;
    }

    const matrixRows = document.querySelectorAll(".matrix-table tbody tr");
    matrixRows.forEach(row => {
      const hit = !q || row.textContent.toLowerCase().includes(q);
      row.classList.toggle("is-hidden", !hit);
    });
  }

  if (catBar) {
    catBar.querySelectorAll("[data-cat]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeCat = btn.dataset.cat || "all";
        catBar.querySelectorAll("[data-cat]").forEach(b => b.classList.toggle("active", b === btn));
        applyFilters();
      });
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", applyFilters);
  }
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      searchInput.value = "";
      applyFilters();
      searchInput.focus();
    });
  }
})();
