// Home & Create Group screens

(function (App) {
  const { $, escapeHtml, showToast, getClaim, getRecentGroups } = App.utils;

  function renderRecentGroups() {
    const list = getRecentGroups();
    const section = $("recent-groups-section");
    const container = $("recent-groups-list");

    if (!list.length) {
      section.classList.add("hidden");
      return;
    }

    section.classList.remove("hidden");
    container.innerHTML = list
      .map((g) => {
        const claim = getClaim(g.code);
        const sub = claim
          ? `Your name: ${claim.name} · Tap to re-check anytime`
          : "Tap to open";
        return `
          <button type="button" class="recent-card" data-open-code="${escapeHtml(g.code)}">
            <div>
              <div class="recent-card-title">${escapeHtml(g.title)}</div>
              <div class="recent-card-sub">${escapeHtml(sub)}</div>
            </div>
            <span class="recent-arrow" aria-hidden="true">&rarr;</span>
          </button>
        `;
      })
      .join("");
  }

  function bindHomeEvents() {
    $("go-create-btn").addEventListener("click", () => App.showScreen("create"));
    $("create-back-btn").addEventListener("click", () => App.goHome(true));

    $("recent-groups-list").addEventListener("click", (e) => {
      const card = e.target.closest("[data-open-code]");
      if (!card) return;
      App.openGroup(card.dataset.openCode);
    });

    $("home-join-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = $("home-group-code").value.trim().toUpperCase();
      if (!code) return;
      await App.openGroup(code);
    });

    $("create-group-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const adminPin = $("create-admin-pin").value.trim();
        const created = await App.db.createGroup({
          title: $("create-title").value,
          organizerName: $("create-organizer").value,
          adminPin,
          budget: $("create-budget").value,
          exchangeDate: $("create-date").value || null,
          location: $("create-location").value,
          notes: $("create-notes").value
        });
        e.target.reset();
        showToast("Group created! Now add everyone's names.");
        await App.openGroup(created.code, { openHost: true, adminPin });
      } catch (err) {
        showToast(err.message || "Could not create group.", true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  App.screens = App.screens || {};
  App.screens.home = {
    renderRecentGroups,
    bind: bindHomeEvents
  };
})((window.SecretSanta = window.SecretSanta || {}));
