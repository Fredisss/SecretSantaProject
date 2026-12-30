(function () {
  const DB = window.SecretSantaDB;
  const RECENT_KEY = "secret_santa_recent_groups_v1";

  const SCREENS = ["home", "create", "group", "me", "host"];

  const state = {
    code: null,
    group: null,
    pendingPerson: null, // { id, name } waiting on "Are you [Name]?" confirmation
    portalData: null,
    matchHidden: false,
    adminPin: null,
    adminData: null
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDate(dateStr) {
    if (!dateStr) return "Not set yet";
    const parts = String(dateStr).split("-");
    if (parts.length !== 3) return dateStr;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric"
    });
  }

  function buildGroupUrl(code, extraParams) {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("group", code);
    if (extraParams) {
      Object.entries(extraParams).forEach(([k, v]) => {
        if (v) url.searchParams.set(k, v);
      });
    }
    return url.toString();
  }

  let toastTimer = null;
  function showToast(message, isError = false) {
    const el = $("toast");
    el.textContent = message;
    el.className = "toast show" + (isError ? " error" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, 3600);
  }

  async function copyText(text, successMsg = "Copied!") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(successMsg);
    }
  }

  function parseSafeLinks(rawText) {
    return String(rawText || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const candidate = /^https?:\/\//i.test(line) ? line : "https://" + line;
        try {
          const parsed = new URL(candidate);
          if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            return { href: parsed.toString(), label: line };
          }
        } catch (_) {
          // fall back to plain text
        }
        return { href: null, label: line };
      });
  }

  // Recent groups
  function getRecentGroups() {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function rememberGroup(code, title) {
    const list = getRecentGroups().filter((item) => item.code !== code);
    list.unshift({ code, title });
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 5)));
    renderRecentGroups();
  }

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
      .map(
        (g) => `
          <button type="button" class="recent-card" data-open-code="${escapeHtml(g.code)}">
            <div>
              <div class="recent-card-title">${escapeHtml(g.title)}</div>
              <div class="recent-card-sub">Tap to open</div>
            </div>
            <span class="recent-arrow" aria-hidden="true">&rarr;</span>
          </button>
        `
      )
      .join("");
  }

  // Screen switching
  function showScreen(name) {
    SCREENS.forEach((s) => {
      const el = $("screen-" + s);
      if (el) el.classList.toggle("hidden", s !== name);
    });
    $("nav-home-btn").classList.toggle("hidden", name === "home");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function setUrlParams(params, replace = false) {
    const url = new URL(window.location.href);
    url.search = "";
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v) url.searchParams.set(k, v);
    });
    if (replace) {
      window.history.replaceState({}, "", url.toString());
    } else {
      window.history.pushState({}, "", url.toString());
    }
  }

  function goHome(updateUrl = true) {
    state.code = null;
    state.group = null;
    state.pendingPerson = null;
    state.portalData = null;
    state.matchHidden = false;
    state.adminPin = null;
    state.adminData = null;

    if (updateUrl) setUrlParams({});
    renderRecentGroups();
    showScreen("home");
  }

  // Open a group
  async function openGroup(code, options = {}) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!cleanCode) return;

    try {
      const groupData = await DB.getGroupPublic(cleanCode);
      state.code = groupData.code;
      state.group = groupData;
      state.pendingPerson = null;

      if (!options.keepSession) {
        state.portalData = null;
        state.matchHidden = false;
        state.adminPin = null;
        state.adminData = null;
      }

      rememberGroup(groupData.code, groupData.title);

      if (options.updateUrl !== false) {
        const urlParams = { group: groupData.code };
        if (options.token) urlParams.token = options.token;
        setUrlParams(urlParams, Boolean(options.replaceUrl));
      }

      renderGroupPage();

      if (options.token) {
        await openPersonByToken(options.token);
        return;
      }

      if (options.openHost) {
        renderHostScreen();
        showScreen("host");
        if (options.adminPin) {
          await unlockHost(options.adminPin);
        }
        return;
      }

      showScreen("group");
    } catch (err) {
      showToast(err.message || "Could not find that group.", true);
      if (!state.group) goHome(false);
    }
  }

  async function refreshPublicGroup() {
    if (!state.code) return;
    state.group = await DB.getGroupPublic(state.code);
    rememberGroup(state.group.code, state.group.title);
    renderGroupPage();
  }

  // =========================================================
  // RENDER: GROUP PAGE (SHARED LINK — TAP YOUR NAME)
  // =========================================================
  function renderGroupPage() {
    const g = state.group;
    if (!g) return;

    const isDrawn = g.status === "drawn";
    const participants = g.participants || [];
    const statusText = isDrawn
      ? "Names are ready — tap your name below!"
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

    // Picker vs Confirmation card
    const showingConfirm = Boolean(state.pendingPerson);
    $("picker-card").classList.toggle("hidden", showingConfirm);
    $("confirm-card").classList.toggle("hidden", !showingConfirm);

    if (showingConfirm) {
      $("confirm-name").textContent = state.pendingPerson.name;
      $("confirm-subtext").textContent = isDrawn
        ? "Make sure nobody else is looking at your screen!"
        : "You can add your gift ideas while waiting for the draw.";
      $("confirm-yes-btn").textContent = isDrawn
        ? `Yes, I'm ${state.pendingPerson.name} — Show Who I Got`
        : `Yes, I'm ${state.pendingPerson.name}`;
      return;
    }

    if (!participants.length) {
      $("picker-heading").textContent = "Waiting for names";
      $("picker-subtitle").textContent = `${g.organizer_name} has not added the names yet. Check back soon!`;
      $("name-picker-grid").innerHTML = "";
      return;
    }

    if (isDrawn) {
      $("picker-heading").textContent = "Tap your name to see who you got!";
      $("picker-subtitle").textContent = "Only tap your own name so you don't spoil someone else's surprise.";
    } else {
      $("picker-heading").textContent = "Tap your name to add gift ideas";
      $("picker-subtitle").textContent = `${g.organizer_name} has not drawn names yet, but you can pick your name and write what gifts you like.`;
    }

    $("name-picker-grid").innerHTML = participants
      .map((p) => {
        let tag = "";
        if (isDrawn && p.has_opened) {
          tag = `<span class="name-pick-tag">Checked ✓</span>`;
        } else if (!isDrawn && p.has_wishlist) {
          tag = `<span class="name-pick-tag">Gift ideas added ✓</span>`;
        }
        return `
          <button
            type="button"
            class="name-pick-btn"
            data-pick-id="${escapeHtml(p.id)}"
            data-pick-name="${escapeHtml(p.name)}"
          >
            <span>${escapeHtml(p.name)}</span>
            ${tag}
          </button>
        `;
      })
      .join("");
  }

  // =========================================================
  // SCREEN: MY SECRET SANTA (MATCH & GIFT IDEAS)
  // =========================================================
  async function openPersonById(participantId) {
    try {
      const data = await DB.openParticipantById({ code: state.code, participantId });
      state.portalData = data;
      state.matchHidden = false;
      state.pendingPerson = null;

      if (data.group.status === "drawn" && data.match) {
        // Record that this person opened their match (fire-and-forget safe)
        DB.markMatchOpened({ code: state.code, participantId }).catch(() => {});
      }

      renderMyScreen();
      showScreen("me");
    } catch (err) {
      showToast(err.message || "Could not load your Secret Santa.", true);
    }
  }

  async function openPersonByToken(token) {
    try {
      const data = await DB.getParticipantPortal({ code: state.code, token });
      state.portalData = data;
      state.matchHidden = false;
      state.pendingPerson = null;
      if (data.group.status === "drawn" && data.match) {
        DB.markMatchOpened({ code: state.code, participantId: data.participant.id }).catch(() => {});
      }
      renderMyScreen();
      showScreen("me");
    } catch (err) {
      showToast(err.message || "Could not open that link.", true);
      renderGroupPage();
      showScreen("group");
    }
  }

  function renderMyScreen() {
    const data = state.portalData;
    if (!data) return;

    const p = data.participant;
    const g = data.group;
    const m = data.match;
    const isDrawn = g.status === "drawn";
    const hostName = g.organizer_name || (state.group && state.group.organizer_name) || "the organizer";

    $("me-greeting").textContent = `Hi, ${p.name}!`;
    $("me-group-subtitle").textContent = g.title;

    $("edit-wishlist").value = p.wishlist || "";
    $("edit-dislikes").value = p.dislikes || "";
    $("edit-links").value = p.gift_links || "";
    $("edit-links-details").open = Boolean(p.gift_links && p.gift_links.trim());

    const matchArea = $("me-match-area");

    if (!isDrawn) {
      matchArea.innerHTML = `
        <div class="reveal-box">
          <div class="reveal-gift-icon" aria-hidden="true">⏳</div>
          <h2 class="card-title">Names have not been drawn yet</h2>
          <p class="reveal-secret-note" style="margin-bottom:0;">
            Check back once <strong>${escapeHtml(hostName)}</strong> draws names. You can write your gift ideas below right now!
          </p>
        </div>
      `;
      return;
    }

    if (!m) {
      matchArea.innerHTML = `
        <div class="alert alert-warn">
          We could not find a match for you yet. Please check with ${escapeHtml(hostName)}.
        </div>
      `;
      return;
    }

    if (state.matchHidden) {
      matchArea.innerHTML = `
        <div class="reveal-box">
          <div class="reveal-gift-icon" aria-hidden="true">🎁</div>
          <h2 class="card-title">Your Secret Santa name is hidden</h2>
          <p class="reveal-secret-note">Tap below whenever you want to look at it again.</p>
          <button type="button" class="btn btn-accent btn-lg btn-full" id="show-match-again-btn">
            Show Who I Got
          </button>
        </div>
      `;
      $("show-match-again-btn").addEventListener("click", () => {
        state.matchHidden = false;
        renderMyScreen();
      });
      return;
    }

    const links = parseSafeLinks(m.gift_links);
    const linksHtml = links.length
      ? `<div class="link-list">${links
          .map((item) =>
            item.href
              ? `<a href="${escapeHtml(item.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.label)}</a>`
              : `<span>${escapeHtml(item.label)}</span>`
          )
          .join("")}</div>`
      : null;

    const reminderBits = [];
    if (g.budget) reminderBits.push(`<span><strong>Budget:</strong> ${escapeHtml(g.budget)}</span>`);
    if (g.exchange_date) reminderBits.push(`<span><strong>Gift Day:</strong> ${escapeHtml(formatDate(g.exchange_date))}</span>`);
    if (g.location) reminderBits.push(`<span><strong>Place:</strong> ${escapeHtml(g.location)}</span>`);

    matchArea.innerHTML = `
      <div class="reveal-box revealed">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.75rem; flex-wrap:wrap;">
          <div>
            <p class="card-subtitle">Shhh! You are buying a gift for:</p>
            <div class="reveal-recipient">${escapeHtml(m.name)}</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="hide-match-btn">Hide Name</button>
        </div>

        ${
          reminderBits.length
            ? `<div class="match-event-reminder">${reminderBits.join("")}</div>`
            : ""
        }

        <div class="wishlist-grid">
          <div class="wishlist-block">
            <h4>What ${escapeHtml(m.name)} would like</h4>
            <p>${m.wishlist ? escapeHtml(m.wishlist) : "They have not written gift ideas yet. Check back later!"}</p>
          </div>
          ${
            m.dislikes
              ? `<div class="wishlist-block">
                  <h4>Allergies or things to avoid</h4>
                  <p>${escapeHtml(m.dislikes)}</p>
                </div>`
              : ""
          }
          ${
            linksHtml
              ? `<div class="wishlist-block">
                  <h4>Gift links</h4>
                  ${linksHtml}
                </div>`
              : ""
          }
        </div>
      </div>
    `;

    $("hide-match-btn").addEventListener("click", () => {
      state.matchHidden = true;
      renderMyScreen();
    });
  }

  // =========================================================
  // SCREEN: ORGANIZER CONTROLS
  // =========================================================
  async function unlockHost(pin) {
    try {
      const data = await DB.adminGetGroup({ code: state.code, adminPin: pin });
      state.adminPin = pin;
      state.adminData = data;
      renderHostScreen();
    } catch (err) {
      showToast(err.message || "Wrong organizer passcode. Please try again.", true);
    }
  }

  function renderHostScreen() {
    const data = state.adminData;
    $("host-login-card").classList.toggle("hidden", Boolean(data));
    $("host-content").classList.toggle("hidden", !data);
    $("host-lock-btn").classList.toggle("hidden", !data);

    if (!data) return;

    const g = data.group;
    const participants = data.participants || [];
    const exclusions = data.exclusions || [];
    const isDrawn = g.status === "drawn";

    // Step 1: Add & list names
    $("host-people-count").textContent = String(participants.length);
    $("host-new-name").disabled = isDrawn;
    $("host-add-name-btn").disabled = isDrawn;
    $("bulk-add-details").classList.toggle("hidden", isDrawn);

    const partListEl = $("host-participants-list");
    if (!participants.length) {
      partListEl.innerHTML = `<div class="empty-state">No names added yet. Type your first name above!</div>`;
    } else {
      partListEl.innerHTML = participants
        .map((p) => {
          const statusBadge = isDrawn
            ? p.has_opened
              ? `<span class="status-tag-opened">Checked match ✓</span>`
              : `<span class="status-tag-waiting">Has not checked yet</span>`
            : `<span class="list-item-sub">${p.has_wishlist ? "Gift ideas added" : "Ready"}</span>`;

          return `
            <div class="list-item">
              <div class="list-item-info">
                <span class="list-item-name">${escapeHtml(p.name)}</span>
                <div>${statusBadge}</div>
              </div>
              <div class="list-item-actions">
                ${
                  !isDrawn
                    ? `<button
                        type="button"
                        class="btn btn-danger-ghost"
                        data-remove-participant="${escapeHtml(p.id)}"
                        data-remove-name="${escapeHtml(p.name)}"
                      >Remove</button>`
                    : `<button
                        type="button"
                        class="btn btn-secondary btn-sm"
                        data-copy-token="${escapeHtml(p.reveal_token)}"
                        data-copy-name="${escapeHtml(p.name)}"
                      >Direct Link</button>`
                }
              </div>
            </div>
          `;
        })
        .join("");
    }

    // Step 2: Keep pairs apart
    const giverSelect = $("excl-giver");
    const recipientSelect = $("excl-recipient");
    const addExclBtn = $("host-add-excl-btn");

    if (participants.length < 2) {
      const emptyOpt = `<option value="">Add at least 2 names first</option>`;
      giverSelect.innerHTML = emptyOpt;
      recipientSelect.innerHTML = emptyOpt;
      addExclBtn.disabled = true;
    } else {
      const opts = participants
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
        .join("");
      giverSelect.innerHTML = opts;
      recipientSelect.innerHTML = opts;
      recipientSelect.selectedIndex = 1;
      addExclBtn.disabled = isDrawn;
    }
    giverSelect.disabled = isDrawn || participants.length < 2;
    recipientSelect.disabled = isDrawn || participants.length < 2;
    $("excl-bidirectional").disabled = isDrawn || participants.length < 2;

    const exclListEl = $("host-exclusions-list");
    if (!exclusions.length) {
      exclListEl.innerHTML = `<div class="empty-state">No pair rules added. Anyone can draw anyone else.</div>`;
    } else {
      exclListEl.innerHTML = exclusions
        .map(
          (e) => `
            <div class="list-item">
              <div class="list-item-info">
                <span class="list-item-name">${escapeHtml(e.giver_name)} will not draw ${escapeHtml(e.excluded_recipient_name)}</span>
              </div>
              <div class="list-item-actions">
                <button
                  type="button"
                  class="btn btn-danger-ghost"
                  data-remove-exclusion="${escapeHtml(e.id)}"
                  ${isDrawn ? "disabled" : ""}
                >Remove</button>
              </div>
            </div>
          `
        )
        .join("");
    }

    // Step 3: Draw names
    const statusBox = $("host-draw-status");
    const drawBtn = $("host-draw-btn");
    const resetBtn = $("host-reset-btn");

    if (isDrawn) {
      const openedCount = participants.filter((p) => p.has_opened).length;
      statusBox.className = "alert alert-info";
      statusBox.textContent = `All drawn for ${participants.length} people! (${openedCount} of ${participants.length} have checked their match so far.) Share the link below.`;
      drawBtn.classList.add("hidden");
      resetBtn.classList.remove("hidden");
    } else if (participants.length < 3) {
      const needed = 3 - participants.length;
      statusBox.className = "alert alert-warn";
      statusBox.textContent = `Add ${needed} more ${needed === 1 ? "name" : "names"} in Step 1 before drawing (minimum 3 people).`;
      drawBtn.classList.remove("hidden");
      drawBtn.disabled = true;
      resetBtn.classList.add("hidden");
    } else {
      statusBox.className = "alert alert-info";
      statusBox.textContent = `${participants.length} people are ready! Tap below to secretly match everyone.`;
      drawBtn.classList.remove("hidden");
      drawBtn.disabled = false;
      resetBtn.classList.add("hidden");
    }

    // Step 4: Share link
    $("host-share-link-input").value = buildGroupUrl(g.code);

    // Step 5: Edit event
    $("host-edit-title").value = g.title || "";
    $("host-edit-budget").value = g.budget || "";
    $("host-edit-date").value = g.exchange_date || "";
    $("host-edit-location").value = g.location || "";
    $("host-edit-notes").value = g.notes || "";
  }

  // =========================================================
  // EVENT LISTENERS
  // =========================================================
  function bindEvents() {
    // Global Show/Hide passcode toggles
    document.addEventListener("click", (e) => {
      const toggle = e.target.closest("[data-toggle-pin]");
      if (!toggle) return;
      const input = $(toggle.dataset.togglePin);
      if (!input) return;
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      toggle.textContent = showing ? "Show" : "Hide";
    });

    // Global Back to Group Page
    document.addEventListener("click", async (e) => {
      if (!e.target.closest("[data-back-group]")) return;
      if (state.code) {
        state.pendingPerson = null;
        setUrlParams({ group: state.code }, true);
        await refreshPublicGroup();
        showScreen("group");
      } else {
        goHome(true);
      }
    });

    $("brand-home-btn").addEventListener("click", () => goHome(true));
    $("nav-home-btn").addEventListener("click", () => goHome(true));
    $("create-back-btn").addEventListener("click", () => goHome(true));
    $("go-create-btn").addEventListener("click", () => showScreen("create"));

    // Recent groups click
    $("recent-groups-list").addEventListener("click", (e) => {
      const card = e.target.closest("[data-open-code]");
      if (!card) return;
      openGroup(card.dataset.openCode);
    });

    // Home fallback code form
    $("home-join-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = $("home-group-code").value.trim().toUpperCase();
      if (!code) return;
      await openGroup(code);
    });

    // Create group
    $("create-group-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const adminPin = $("create-admin-pin").value.trim();
        const created = await DB.createGroup({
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
        await openGroup(created.code, { openHost: true, adminPin });
      } catch (err) {
        showToast(err.message || "Could not create group.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Group Page: tap a name -> show "Are you [Name]?" confirmation
    $("name-picker-grid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pick-id]");
      if (!btn) return;
      state.pendingPerson = {
        id: btn.dataset.pickId,
        name: btn.dataset.pickName
      };
      renderGroupPage();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    $("confirm-yes-btn").addEventListener("click", async () => {
      if (!state.pendingPerson) return;
      const btn = $("confirm-yes-btn");
      btn.disabled = true;
      try {
        await openPersonById(state.pendingPerson.id);
      } finally {
        btn.disabled = false;
      }
    });

    $("confirm-no-btn").addEventListener("click", () => {
      state.pendingPerson = null;
      renderGroupPage();
    });

    // Open Organizer Controls
    $("open-host-btn").addEventListener("click", () => {
      state.pendingPerson = null;
      renderHostScreen();
      showScreen("host");
    });

    // My Secret Santa: Save Gift Ideas
    $("update-wishlist-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.portalData) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const updated = await DB.updateParticipantWishlist({
          code: state.code,
          token: state.portalData.participant.reveal_token,
          wishlist: $("edit-wishlist").value,
          dislikes: $("edit-dislikes").value,
          giftLinks: $("edit-links").value
        });
        state.portalData.participant.wishlist = updated.wishlist;
        state.portalData.participant.dislikes = updated.dislikes;
        state.portalData.participant.gift_links = updated.gift_links;
        showToast("Your gift ideas have been saved!");
      } catch (err) {
        showToast(err.message || "Could not save gift ideas.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Organizer unlock & lock
    $("host-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = $("host-pin-input").value.trim();
      if (!pin) return;
      await unlockHost(pin);
      e.target.reset();
    });

    $("host-lock-btn").addEventListener("click", () => {
      state.adminPin = null;
      state.adminData = null;
      renderHostScreen();
    });

    // Organizer Step 1: Add one name
    $("host-add-name-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminPin) return;
      const input = $("host-new-name");
      const name = input.value.trim();
      if (!name) return;
      const btn = $("host-add-name-btn");
      btn.disabled = true;
      try {
        state.adminData = await DB.adminAddParticipant({
          code: state.code,
          adminPin: state.adminPin,
          name
        });
        input.value = "";
        input.focus();
        await refreshPublicGroup();
        renderHostScreen();
        showToast(`Added ${name}!`);
      } catch (err) {
        showToast(err.message || "Could not add name.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Organizer Step 1: Bulk add names
    $("host-bulk-add-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminPin) return;
      const raw = $("host-bulk-names").value;
      const names = raw
        .split(/[\r\n,]+/)
        .map((n) => n.trim())
        .filter((n) => n.length >= 2);

      if (!names.length) {
        showToast("Type or paste at least one name.", true);
        return;
      }

      const btn = $("host-bulk-add-btn");
      btn.disabled = true;
      let added = 0;
      const skipped = [];

      for (const name of names) {
        try {
          state.adminData = await DB.adminAddParticipant({
            code: state.code,
            adminPin: state.adminPin,
            name
          });
          added++;
        } catch (_) {
          skipped.push(name);
        }
      }

      btn.disabled = false;
      $("host-bulk-names").value = "";
      $("bulk-add-details").open = false;
      await refreshPublicGroup();
      renderHostScreen();

      if (added > 0 && skipped.length === 0) {
        showToast(`Added ${added} ${added === 1 ? "name" : "names"}!`);
      } else if (added > 0) {
        showToast(`Added ${added} names (${skipped.length} skipped as duplicates).`);
      } else {
        showToast("Those names are already on the list.", true);
      }
    });

    // Organizer Step 1: Remove name or copy direct link
    $("host-participants-list").addEventListener("click", async (e) => {
      const copyBtn = e.target.closest("[data-copy-token]");
      if (copyBtn) {
        const link = buildGroupUrl(state.code, { token: copyBtn.dataset.copyToken });
        copyText(link, `Direct link copied for ${copyBtn.dataset.copyName}.`);
        return;
      }

      const removeBtn = e.target.closest("[data-remove-participant]");
      if (removeBtn && state.adminPin) {
        if (!window.confirm(`Remove ${removeBtn.dataset.removeName} from the list?`)) {
          return;
        }
        try {
          state.adminData = await DB.adminRemoveParticipant({
            code: state.code,
            adminPin: state.adminPin,
            participantId: removeBtn.dataset.removeParticipant
          });
          await refreshPublicGroup();
          renderHostScreen();
          showToast(`Removed ${removeBtn.dataset.removeName}.`);
        } catch (err) {
          showToast(err.message || "Could not remove name.", true);
        }
      }
    });

    // Organizer Step 2: Pair rules
    $("host-exclusion-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminPin) return;
      try {
        state.adminData = await DB.adminAddExclusion({
          code: state.code,
          adminPin: state.adminPin,
          giverId: $("excl-giver").value,
          excludedRecipientId: $("excl-recipient").value,
          bidirectional: $("excl-bidirectional").checked
        });
        renderHostScreen();
        showToast("Pair rule added.");
      } catch (err) {
        showToast(err.message || "Could not add pair rule.", true);
      }
    });

    $("host-exclusions-list").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-remove-exclusion]");
      if (!btn || !state.adminPin) return;
      try {
        state.adminData = await DB.adminRemoveExclusion({
          code: state.code,
          adminPin: state.adminPin,
          exclusionId: btn.dataset.removeExclusion
        });
        renderHostScreen();
        showToast("Pair rule removed.");
      } catch (err) {
        showToast(err.message || "Could not remove pair rule.", true);
      }
    });

    // Organizer Step 3: Draw & Reset
    $("host-draw-btn").addEventListener("click", async () => {
      if (!state.adminPin) return;
      if (!window.confirm("Draw Secret Santa names now? You can then share the link with everyone.")) {
        return;
      }
      const btn = $("host-draw-btn");
      btn.disabled = true;
      try {
        state.adminData = await DB.adminDrawNames({
          code: state.code,
          adminPin: state.adminPin
        });
        await refreshPublicGroup();
        renderHostScreen();
        showToast("Names drawn! Share the link in Step 4 below.");
      } catch (err) {
        showToast(err.message || "Could not draw names.", true);
      } finally {
        btn.disabled = false;
      }
    });

    $("host-reset-btn").addEventListener("click", async () => {
      if (!state.adminPin) return;
      if (!window.confirm("Start over and clear all current matches? You will need to draw names again.")) {
        return;
      }
      try {
        state.adminData = await DB.adminResetDraw({
          code: state.code,
          adminPin: state.adminPin
        });
        await refreshPublicGroup();
        renderHostScreen();
        showToast("Draw reset. You can add or remove names again.");
      } catch (err) {
        showToast(err.message || "Could not reset draw.", true);
      }
    });

    // Organizer Step 4: Share or Copy Link
    $("host-share-btn").addEventListener("click", async () => {
      if (!state.group) return;
      const url = buildGroupUrl(state.group.code);
      const text = `${state.group.title} Secret Santa is ready! Open this link and tap your own name to see who you got:`;
      if (navigator.share) {
        try {
          await navigator.share({ title: state.group.title, text, url });
          return;
        } catch (_) {
          // fall back to copy
        }
      }
      copyText(`${text} ${url}`, "Invite message & link copied! Paste it in your group chat.");
    });

    $("host-copy-btn").addEventListener("click", () => {
      if (!state.group) return;
      copyText(buildGroupUrl(state.group.code), "Link copied!");
    });

    // Organizer Step 5: Update event details
    $("host-event-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminPin) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        state.adminData = await DB.adminUpdateEvent({
          code: state.code,
          adminPin: state.adminPin,
          title: $("host-edit-title").value,
          budget: $("host-edit-budget").value,
          exchangeDate: $("host-edit-date").value || null,
          location: $("host-edit-location").value,
          notes: $("host-edit-notes").value
        });
        await refreshPublicGroup();
        renderHostScreen();
        showToast("Event details updated!");
      } catch (err) {
        showToast(err.message || "Could not save changes.", true);
      } finally {
        btn.disabled = false;
      }
    });

    window.addEventListener("popstate", () => {
      routeFromUrl();
    });
  }

  function routeFromUrl() {
    const params = new URLSearchParams(window.location.search);
    // Support both ?group= (new) and ?code= (previous links)
    const code = params.get("group") || params.get("code");
    const token = params.get("token");
    if (code) {
      openGroup(code, { token, updateUrl: false });
    } else {
      goHome(false);
    }
  }

  function init() {
    if (DB.mode !== "supabase") {
      $("preview-banner").classList.remove("hidden");
    }
    bindEvents();
    routeFromUrl();
  }

  init();
})();
