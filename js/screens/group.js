// Group Page: Event Banner, Claimed Re-Entry Card, Name Picker, Confirmation

(function (App) {
  const { $, escapeHtml, formatDate } = App.utils;

  function renderEventBanner(g) {
    const isDrawn = g.status === "drawn";
    const statusText = isDrawn
      ? "Names are ready!"
      : "Getting ready — names not drawn yet";

    $("event-banner").innerHTML = `
      <span class="status-pill ${isDrawn ? "drawn" : "open"}">${statusText}</span>
      <h1 class="event-title">${escapeHtml(g.title)}</h1>
      <div class="event-organizer">Organized by ${escapeHtml(g.organizer_name)}</div>

      <div class="event-meta">
        <div class="meta-item">
          <div class="meta-label">Budget</div>
          <div class="meta-value">${escapeHtml(g.budget || "No limit set")}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Gift Day</div>
          <div class="meta-value">${escapeHtml(formatDate(g.exchange_date))}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Place</div>
          <div class="meta-value">${escapeHtml(g.location || "To be decided")}</div>
        </div>
      </div>

      ${g.notes ? `<div class="event-notes">${escapeHtml(g.notes)}</div>` : ""}
    `;
  }

  function renderConfirmCard(g, person) {
    const isDrawn = g.status === "drawn";
    $("confirm-name").textContent = person.name;
    $("confirm-subtext").textContent = isDrawn
      ? `Once you continue, only ${person.name} can be opened on this device (so you can re-check anytime if you forget, and nobody else can tap your name).`
      : `Once you continue, ${person.name} will be linked to this device so only you can view your Secret Santa when names are drawn.`;
    $("confirm-yes-btn").textContent = isDrawn
      ? `Yes, I'm ${person.name} — Show Who I Got`
      : `Yes, I'm ${person.name}`;
  }

  function renderClaimedView(g, myClaim, participants) {
    const isDrawn = g.status === "drawn";
    const myArea = $("my-claimed-area");
    const otherLabel = $("other-names-label");
    const grid = $("name-picker-grid");

    $("picker-heading").textContent = `Welcome back, ${myClaim.name}!`;
    $("picker-subtitle").textContent = isDrawn
      ? "Forgot who you got? Tap your name below anytime to check again."
      : "Tap your name below anytime to check status or update your gift ideas.";

    myArea.classList.remove("hidden");
    myArea.innerHTML = `
      <div class="my-claimed-card">
        <button type="button" class="btn ${isDrawn ? "btn-accent" : "btn-primary"} btn-lg btn-full" id="reopen-my-name-btn">
          🎁 ${escapeHtml(myClaim.name)} — ${isDrawn ? "Tap to See Who You Got" : "Open My Page"}
        </button>
        <p class="my-claimed-note">
          You can come back to this link and tap your name as many times as you need.
        </p>
      </div>
    `;

    $("reopen-my-name-btn").addEventListener("click", () => {
      App.screens.me.claimOrOpen(myClaim.id, myClaim.token);
    });

    const others = participants.filter((p) => p.id !== myClaim.id);
    if (others.length) {
      otherLabel.classList.remove("hidden");
      grid.innerHTML = others
        .map(
          (p) => `
            <button type="button" class="name-pick-btn locked" disabled>
              <span>${escapeHtml(p.name)}</span>
              <span class="name-pick-tag">Locked 🔒</span>
            </button>
          `
        )
        .join("");
    } else {
      otherLabel.classList.add("hidden");
      grid.innerHTML = "";
    }
  }

  function renderUnclaimedView(g, participants) {
    const isDrawn = g.status === "drawn";
    $("my-claimed-area").classList.add("hidden");
    $("other-names-label").classList.add("hidden");

    if (isDrawn) {
      $("picker-heading").textContent = "Tap your name to see who you got!";
      $("picker-subtitle").textContent =
        "Only tap your own name. Once opened, your name locks to this phone so you can re-tap it anytime if you forget — and no one else can open yours.";
    } else {
      $("picker-heading").textContent = "Tap your name to add gift ideas";
      $("picker-subtitle").textContent =
        `Only tap your own name. Your name will link to this phone so you can check who you got once ${g.organizer_name} draws names.`;
    }

    $("name-picker-grid").innerHTML = participants
      .map((p) => {
        if (p.is_claimed) {
          return `
            <button type="button" class="name-pick-btn locked" disabled>
              <span>${escapeHtml(p.name)}</span>
              <span class="name-pick-tag">Already opened 🔒</span>
            </button>
          `;
        }
        return `
          <button
            type="button"
            class="name-pick-btn"
            data-pick-id="${escapeHtml(p.id)}"
            data-pick-name="${escapeHtml(p.name)}"
          >
            <span>${escapeHtml(p.name)}</span>
            <span class="name-pick-tag">Tap if this is you</span>
          </button>
        `;
      })
      .join("");
  }

  // Pure render: reads App.state without mutating localStorage
  function renderGroupPage() {
    const g = App.state.group;
    if (!g) return;

    renderEventBanner(g);

    const pending = App.state.pendingPerson;
    $("picker-card").classList.toggle("hidden", Boolean(pending));
    $("confirm-card").classList.toggle("hidden", !pending);

    if (pending) {
      renderConfirmCard(g, pending);
      return;
    }

    const participants = g.participants || [];
    if (!participants.length) {
      $("my-claimed-area").classList.add("hidden");
      $("other-names-label").classList.add("hidden");
      $("picker-heading").textContent = "Waiting for names";
      $("picker-subtitle").textContent = `${g.organizer_name} has not added the names yet. Check back soon!`;
      $("name-picker-grid").innerHTML = "";
      return;
    }

    if (App.state.activeClaim) {
      renderClaimedView(g, App.state.activeClaim, participants);
    } else {
      renderUnclaimedView(g, participants);
    }
  }

  function bindGroupEvents() {
    $("name-picker-grid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pick-id]");
      if (!btn || btn.disabled) return;
      App.state.pendingPerson = {
        id: btn.dataset.pickId,
        name: btn.dataset.pickName
      };
      renderGroupPage();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    $("confirm-yes-btn").addEventListener("click", async () => {
      if (!App.state.pendingPerson) return;
      const btn = $("confirm-yes-btn");
      btn.disabled = true;
      try {
        await App.screens.me.claimOrOpen(App.state.pendingPerson.id, null);
      } finally {
        btn.disabled = false;
      }
    });

    $("confirm-no-btn").addEventListener("click", () => {
      App.state.pendingPerson = null;
      renderGroupPage();
    });

    $("open-host-btn").addEventListener("click", () => {
      App.state.pendingPerson = null;
      App.screens.host.render();
      App.showScreen("host");
    });
  }

  App.screens = App.screens || {};
  App.screens.group = {
    render: renderGroupPage,
    bind: bindGroupEvents
  };
})((window.SecretSanta = window.SecretSanta || {}));
