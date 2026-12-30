(function () {
  const DB = window.SecretSantaDB;
  const RECENT_KEY = "secret_santa_recent_groups_v1";
  const SAVED_PROFILES_KEY = "secret_santa_saved_profiles_v1";

  const SCREENS = ["home", "create", "group", "join", "signin", "me", "host"];

  const state = {
    code: null,
    group: null,
    selectedSignInName: null,
    portalData: null,
    matchRevealed: false,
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
    url.searchParams.set("code", code);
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

  // Device memory: recent groups & remembered participant per group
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

  function getSavedProfiles() {
    try {
      const raw = localStorage.getItem(SAVED_PROFILES_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function getSavedProfile(code) {
    if (!code) return null;
    return getSavedProfiles()[code] || null;
  }

  function saveProfile(code, name, token) {
    if (!code || !token) return;
    const all = getSavedProfiles();
    all[code] = { name, token };
    localStorage.setItem(SAVED_PROFILES_KEY, JSON.stringify(all));
  }

  function clearSavedProfile(code) {
    if (!code) return;
    const all = getSavedProfiles();
    delete all[code];
    localStorage.setItem(SAVED_PROFILES_KEY, JSON.stringify(all));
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
    state.selectedSignInName = null;
    state.portalData = null;
    state.matchRevealed = false;
    state.adminPin = null;
    state.adminData = null;

    if (updateUrl) setUrlParams({});
    renderRecentGroups();
    showScreen("home");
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
      .map((g) => {
        const saved = getSavedProfile(g.code);
        const sub = saved
          ? `Code: ${g.code} · Signed in as ${saved.name}`
          : `Code: ${g.code}`;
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

  // Open a group by code
  async function openGroup(code, options = {}) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!cleanCode) return;

    try {
      const groupData = await DB.getGroupPublic(cleanCode);
      state.code = groupData.code;
      state.group = groupData;

      if (!options.keepSession) {
        state.selectedSignInName = null;
        state.portalData = null;
        state.matchRevealed = false;
        state.adminPin = null;
        state.adminData = null;
      }

      rememberGroup(groupData.code, groupData.title);

      if (options.updateUrl !== false) {
        const urlParams = { code: groupData.code };
        if (options.token) urlParams.token = options.token;
        setUrlParams(urlParams, Boolean(options.replaceUrl));
      }

      renderGroupLobby();

      if (options.token) {
        await openParticipantByToken(options.token);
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
      showToast(err.message || "Could not find that group code.", true);
      if (!state.group) goHome(false);
    }
  }

  async function refreshPublicGroup() {
    if (!state.code) return;
    state.group = await DB.getGroupPublic(state.code);
    rememberGroup(state.group.code, state.group.title);
    renderGroupLobby();
  }

  // =========================================================
  // RENDER: GROUP LOBBY
  // =========================================================
  function renderGroupLobby() {
    const g = state.group;
    if (!g) return;

    const isDrawn = g.status === "drawn";
    const statusText = isDrawn
      ? "Names are drawn — time to see who you got!"
      : "Open for people to join";

    $("event-banner").innerHTML = `
      <span class="status-pill ${isDrawn ? "drawn" : "open"}">${statusText}</span>
      <h1 class="event-title">${escapeHtml(g.title)}</h1>
      <div class="event-organizer">Hosted by ${escapeHtml(g.organizer_name)} · Group Code: <strong>${escapeHtml(g.code)}</strong></div>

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

    // Roster chips
    const participants = g.participants || [];
    $("roster-count").textContent =
      participants.length === 1 ? "1 person" : `${participants.length} people`;

    const chipsEl = $("roster-chips");
    if (!participants.length) {
      chipsEl.innerHTML = `<span class="empty-state">Nobody has joined yet. Be the first!</span>`;
    } else {
      chipsEl.innerHTML = participants
        .map((p) => `<span class="chip">${escapeHtml(p.name)}</span>`)
        .join("");
    }

    // Guided Action Card (adapts cleanly to user's situation)
    const saved = getSavedProfile(g.code);
    const savedStillInGroup =
      saved && participants.some((p) => p.name.toLowerCase() === saved.name.toLowerCase());
    if (saved && !savedStillInGroup) {
      clearSavedProfile(g.code);
    }

    const actionCard = $("group-action-card");

    if (savedStillInGroup) {
      actionCard.innerHTML = `
        <h2 class="card-title">Welcome back, ${escapeHtml(saved.name)}!</h2>
        <p class="card-subtitle" style="margin-bottom:1.15rem;">
          ${isDrawn
            ? "Names have been drawn. Tap below to see who you got!"
            : "Tap below to check status or update your gift ideas."}
        </p>
        <div class="button-stack">
          <button type="button" class="btn ${isDrawn ? "btn-accent" : "btn-primary"} btn-lg btn-full" id="lobby-continue-saved-btn">
            ${isDrawn ? `See Who ${escapeHtml(saved.name)} Got` : `Continue as ${escapeHtml(saved.name)}`}
          </button>
          <div class="button-row">
            ${!isDrawn ? `<button type="button" class="btn btn-secondary" id="lobby-join-btn">Add Another Person</button>` : ""}
            <button type="button" class="btn btn-secondary" id="lobby-signin-btn">Sign In as Someone Else</button>
          </div>
        </div>
      `;

      $("lobby-continue-saved-btn").addEventListener("click", () => {
        openParticipantByToken(saved.token);
      });
    } else if (!isDrawn) {
      actionCard.innerHTML = `
        <h2 class="card-title">What would you like to do?</h2>
        <p class="card-subtitle" style="margin-bottom:1.15rem;">
          First time here? Tap the green button to add your name.
        </p>
        <div class="button-stack">
          <button type="button" class="btn btn-primary btn-lg btn-full" id="lobby-join-btn">
            I'm New — Join This Group
          </button>
          ${
            participants.length > 0
              ? `<button type="button" class="btn btn-secondary btn-lg btn-full" id="lobby-signin-btn">
                  I Already Joined — Update My Gift Ideas
                </button>`
              : ""
          }
        </div>
      `;
    } else {
      actionCard.innerHTML = `
        <h2 class="card-title">Names are ready!</h2>
        <p class="card-subtitle" style="margin-bottom:1.15rem;">
          Tap below, pick your name, and enter your secret code to see who you are buying a gift for.
        </p>
        <button type="button" class="btn btn-accent btn-lg btn-full" id="lobby-signin-btn">
          See Who I Got
        </button>
      `;
    }

    const joinBtn = $("lobby-join-btn");
    if (joinBtn) {
      joinBtn.addEventListener("click", () => openJoinScreen());
    }

    const signInBtn = $("lobby-signin-btn");
    if (signInBtn) {
      signInBtn.addEventListener("click", () => openSignInScreen());
    }
  }

  // =========================================================
  // SCREEN: JOIN GROUP
  // =========================================================
  function openJoinScreen(prefillName = "") {
    if (!state.group) return;
    if (state.group.status === "drawn") {
      showToast("Names have already been drawn for this group.", true);
      return;
    }
    $("join-group-title").textContent = state.group.title;
    $("join-participant-form").reset();
    if (prefillName) {
      $("join-name").value = prefillName;
    }
    showScreen("join");
  }

  // =========================================================
  // SCREEN: SIGN IN (TAP YOUR NAME)
  // =========================================================
  function openSignInScreen() {
    if (!state.group) return;
    const participants = state.group.participants || [];
    state.selectedSignInName = null;

    const grid = $("signin-name-grid");
    const form = $("signin-pin-form");
    $("signin-host-name").textContent = state.group.organizer_name || "the host";
    form.classList.add("hidden");
    $("signin-pin-input").value = "";

    if (!participants.length) {
      grid.innerHTML = `<p class="empty-state">Nobody has joined this group yet.</p>`;
    } else {
      grid.innerHTML = participants
        .map(
          (p) => `
            <button type="button" class="name-pick-btn" data-pick-name="${escapeHtml(p.name)}">
              ${escapeHtml(p.name)}
            </button>
          `
        )
        .join("");
    }

    showScreen("signin");
  }

  // =========================================================
  // SCREEN: MY SECRET SANTA (MATCH & WISHLIST)
  // =========================================================
  async function openParticipantByToken(token) {
    try {
      const data = await DB.getParticipantPortal({ code: state.code, token });
      state.portalData = data;
      state.matchRevealed = false;
      saveProfile(state.code, data.participant.name, data.participant.reveal_token);
      renderMyScreen();
      showScreen("me");
    } catch (err) {
      clearSavedProfile(state.code);
      showToast(err.message || "Could not open your profile. Please sign in with your name and secret code.", true);
      renderGroupLobby();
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
    const hostName = (state.group && state.group.organizer_name) || "the host";

    $("me-greeting").textContent = `Hi, ${p.name}!`;
    $("me-switch-name").textContent = p.name;
    $("me-group-subtitle").textContent = g.title;

    $("me-personal-link").value = buildGroupUrl(g.code, { token: p.reveal_token });
    $("edit-wishlist").value = p.wishlist || "";
    $("edit-dislikes").value = p.dislikes || "";
    $("edit-links").value = p.gift_links || "";
    $("edit-links-details").open = Boolean(p.gift_links && p.gift_links.trim());

    // 3-step visual progress
    $("me-progress").innerHTML = `
      <div class="prog-step done">1. You Joined ✓</div>
      <div class="prog-step ${isDrawn ? "done" : "active"}">2. Names Drawn ${isDrawn ? "✓" : "..."}</div>
      <div class="prog-step ${isDrawn ? (state.matchRevealed ? "done" : "active") : ""}">3. See Match ${state.matchRevealed ? "✓" : ""}</div>
    `;

    const matchArea = $("me-match-area");

    if (!isDrawn) {
      matchArea.innerHTML = `
        <div class="reveal-box">
          <div class="reveal-gift-icon" aria-hidden="true">⏳</div>
          <h2 class="card-title">You are in the draw!</h2>
          <p class="reveal-secret-note" style="margin-bottom:0;">
            Waiting for <strong>${escapeHtml(hostName)}</strong> to draw names once everyone joins.
            Come back to this page later to see who you got.
          </p>
        </div>
      `;
      return;
    }

    if (!m) {
      matchArea.innerHTML = `
        <div class="alert alert-warn">
          We could not find your match yet. Please check with ${escapeHtml(hostName)}.
        </div>
      `;
      return;
    }

    if (!state.matchRevealed) {
      matchArea.innerHTML = `
        <div class="reveal-box">
          <div class="reveal-gift-icon" aria-hidden="true">🎁</div>
          <h2 class="card-title">Your Secret Santa match is ready!</h2>
          <p class="reveal-secret-note">Make sure nobody is looking at your screen, then tap the button below.</p>
          <button type="button" class="btn btn-accent btn-lg btn-full" id="reveal-match-btn">
            Tap to See Who I Got
          </button>
        </div>
      `;
      $("reveal-match-btn").addEventListener("click", () => {
        state.matchRevealed = true;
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
            <p>${m.wishlist ? escapeHtml(m.wishlist) : "They have not written gift ideas yet. Check back soon!"}</p>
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
      state.matchRevealed = false;
      renderMyScreen();
    });
  }

  // =========================================================
  // SCREEN: HOST CONTROLS
  // =========================================================
  async function unlockHost(pin) {
    try {
      const data = await DB.adminGetGroup({ code: state.code, adminPin: pin });
      state.adminPin = pin;
      state.adminData = data;
      renderHostScreen();
    } catch (err) {
      showToast(err.message || "Wrong host passcode. Please try again.", true);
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

    // Step 1: Invite code & host join reminder
    $("host-group-code").textContent = g.code;
    const hostJoined = participants.some(
      (p) => p.name.toLowerCase() === String(g.organizer_name || "").trim().toLowerCase()
    );
    $("host-join-reminder").classList.toggle("hidden", isDrawn || hostJoined);

    // Step 2: Participants
    $("host-people-count").textContent = String(participants.length);
    const partListEl = $("host-participants-list");
    if (!participants.length) {
      partListEl.innerHTML = `<div class="empty-state">Nobody has joined yet. Share the invite link above!</div>`;
    } else {
      partListEl.innerHTML = participants
        .map(
          (p) => `
            <div class="list-item">
              <div class="list-item-info">
                <span class="list-item-name">${escapeHtml(p.name)}</span>
                <span class="list-item-sub">${p.has_wishlist ? "Added gift ideas" : "No gift ideas yet"}</span>
              </div>
              <div class="list-item-actions">
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  data-copy-token="${escapeHtml(p.reveal_token)}"
                  data-copy-name="${escapeHtml(p.name)}"
                >Copy 1-Tap Link</button>
                ${
                  !isDrawn
                    ? `<button
                        type="button"
                        class="btn btn-danger-ghost"
                        data-remove-participant="${escapeHtml(p.id)}"
                        data-remove-name="${escapeHtml(p.name)}"
                      >Remove</button>`
                    : ""
                }
              </div>
            </div>
          `
        )
        .join("");
    }

    // Step 3: Keep pairs apart
    const giverSelect = $("excl-giver");
    const recipientSelect = $("excl-recipient");
    const addExclBtn = $("host-add-excl-btn");

    if (participants.length < 2) {
      const emptyOpt = `<option value="">Need at least 2 people first</option>`;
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

    // Step 4: Draw Names
    const statusBox = $("host-draw-status");
    const drawBtn = $("host-draw-btn");
    const resetBtn = $("host-reset-btn");

    if (isDrawn) {
      statusBox.className = "alert alert-info";
      statusBox.textContent = `All done! Names were drawn for ${participants.length} people. Tell everyone to open the group link to see who they got.`;
      drawBtn.classList.add("hidden");
      resetBtn.classList.remove("hidden");
    } else if (participants.length < 3) {
      const needed = 3 - participants.length;
      statusBox.className = "alert alert-warn";
      statusBox.textContent = `You have ${participants.length} ${participants.length === 1 ? "person" : "people"}. You need ${needed} more before you can draw names (minimum 3).`;
      drawBtn.classList.remove("hidden");
      drawBtn.disabled = true;
      resetBtn.classList.add("hidden");
    } else {
      statusBox.className = "alert alert-info";
      statusBox.textContent = `${participants.length} people have joined and are ready!`;
      drawBtn.classList.remove("hidden");
      drawBtn.disabled = false;
      resetBtn.classList.add("hidden");
    }

    // Step 5: Edit event form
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

    // Global "Back to Group" links
    document.addEventListener("click", (e) => {
      if (!e.target.closest("[data-back-group]")) return;
      if (state.code) {
        setUrlParams({ code: state.code }, true);
        renderGroupLobby();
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

    // Home: open by group code
    $("home-join-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = $("home-group-code").value.trim().toUpperCase();
      if (!code) return;
      await openGroup(code);
    });

    // Create new group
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
        showToast(`Group created! Share code ${created.code} with everyone.`);
        await openGroup(created.code, { openHost: true, adminPin });
      } catch (err) {
        showToast(err.message || "Could not create group.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Lobby -> Open Host Controls
    $("open-host-btn").addEventListener("click", () => {
      renderHostScreen();
      showScreen("host");
    });

    // Join Group form
    $("join-participant-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const joined = await DB.joinGroup({
          code: state.code,
          name: $("join-name").value,
          pin: $("join-pin").value,
          wishlist: $("join-wishlist").value,
          dislikes: $("join-dislikes").value,
          giftLinks: $("join-links").value
        });
        e.target.reset();
        await refreshPublicGroup();
        if (state.adminPin) {
          state.adminData = await DB.adminGetGroup({
            code: state.code,
            adminPin: state.adminPin
          });
        }
        await openParticipantByToken(joined.reveal_token);
        showToast(`You're in, ${joined.name}!`);
      } catch (err) {
        showToast(err.message || "Could not join group.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Sign In: Tap Your Name
    $("signin-name-grid").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pick-name]");
      if (!btn) return;
      state.selectedSignInName = btn.dataset.pickName;
      $("signin-selected-name").textContent = state.selectedSignInName;
      $("signin-name-grid").classList.add("hidden");
      $("signin-pin-form").classList.remove("hidden");
      $("signin-pin-input").value = "";
      $("signin-pin-input").focus();
    });

    $("signin-change-name-btn").addEventListener("click", () => {
      state.selectedSignInName = null;
      $("signin-name-grid").classList.remove("hidden");
      $("signin-pin-form").classList.add("hidden");
    });

    $("signin-pin-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.selectedSignInName) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const data = await DB.getParticipantPortal({
          code: state.code,
          name: state.selectedSignInName,
          pin: $("signin-pin-input").value
        });
        e.target.reset();
        $("signin-name-grid").classList.remove("hidden");
        $("signin-pin-form").classList.add("hidden");
        state.portalData = data;
        state.matchRevealed = false;
        saveProfile(state.code, data.participant.name, data.participant.reveal_token);
        renderMyScreen();
        showScreen("me");
      } catch (err) {
        showToast("That secret code did not match. Try again or ask the host for a 1-tap link.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // My Secret Santa screen actions
    $("me-switch-btn").addEventListener("click", () => {
      clearSavedProfile(state.code);
      state.portalData = null;
      state.matchRevealed = false;
      setUrlParams({ code: state.code }, true);
      openSignInScreen();
    });

    $("copy-personal-link-btn").addEventListener("click", () => {
      copyText($("me-personal-link").value, "Your private link was copied!");
    });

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
        await refreshPublicGroup();
        showToast("Gift ideas saved!");
      } catch (err) {
        showToast(err.message || "Could not save gift ideas.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Host Controls unlock & lock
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

    // Host Step 1: Share or Copy Invite Link
    $("host-share-btn").addEventListener("click", async () => {
      if (!state.group) return;
      const url = buildGroupUrl(state.group.code);
      const text = `You're invited to ${state.group.title} Secret Santa! Tap the link to join (Group Code: ${state.group.code}):`;
      if (navigator.share) {
        try {
          await navigator.share({ title: state.group.title, text, url });
          return;
        } catch (_) {
          // User canceled or share unavailable; fall back to copy
        }
      }
      copyText(`${text} ${url}`, "Invite message and link copied! Paste it in your group chat.");
    });

    $("host-copy-btn").addEventListener("click", () => {
      if (!state.group) return;
      copyText(buildGroupUrl(state.group.code), "Invite link copied!");
    });

    $("host-join-self-btn").addEventListener("click", () => {
      openJoinScreen(state.group ? state.group.organizer_name : "");
    });

    // Host Step 2: Participant actions
    $("host-participants-list").addEventListener("click", async (e) => {
      const copyBtn = e.target.closest("[data-copy-token]");
      if (copyBtn) {
        const link = buildGroupUrl(state.code, { token: copyBtn.dataset.copyToken });
        copyText(link, `Private 1-tap link copied for ${copyBtn.dataset.copyName}. Send it only to them!`);
        return;
      }

      const removeBtn = e.target.closest("[data-remove-participant]");
      if (removeBtn && state.adminPin) {
        if (!window.confirm(`Remove ${removeBtn.dataset.removeName} from the group?`)) {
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
          showToast(`${removeBtn.dataset.removeName} was removed.`);
        } catch (err) {
          showToast(err.message || "Could not remove person.", true);
        }
      }
    });

    // Host Step 3: Add / remove pair rules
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

    // Host Step 4: Draw / Reset
    $("host-draw-btn").addEventListener("click", async () => {
      if (!state.adminPin) return;
      if (!window.confirm("Draw Secret Santa names now? Everyone will be able to see who they got right away.")) {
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
        showToast("Secret Santa names have been drawn!");
      } catch (err) {
        showToast(err.message || "Could not draw names.", true);
      } finally {
        btn.disabled = false;
      }
    });

    $("host-reset-btn").addEventListener("click", async () => {
      if (!state.adminPin) return;
      if (!window.confirm("Start over and erase all current matches? You will need to draw names again.")) {
        return;
      }
      try {
        state.adminData = await DB.adminResetDraw({
          code: state.code,
          adminPin: state.adminPin
        });
        await refreshPublicGroup();
        renderHostScreen();
        showToast("Draw reset. New people can join again.");
      } catch (err) {
        showToast(err.message || "Could not reset draw.", true);
      }
    });

    // Host Step 5: Edit event details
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
    const code = params.get("code");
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
