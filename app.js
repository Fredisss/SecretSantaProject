(function () {
  const DB = window.SecretSantaDB;
  const RECENT_KEY = "secret_santa_recent_groups_v1";

  const state = {
    code: null,
    group: null,
    activeTab: "join",
    portalData: null,
    matchRevealed: false,
    adminPin: null,
    adminData: null
  };

  // DOM helpers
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
    if (!dateStr) return "TBD";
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
    }, 3400);
  }

  async function copyText(text, successMsg = "Copied to clipboard.") {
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
          // treat as plain text
        }
        return { href: null, label: line };
      });
  }

  // Recent groups storage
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
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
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
            <div class="recent-card-title">${escapeHtml(g.title)}</div>
            <div class="recent-card-code">Code: ${escapeHtml(g.code)}</div>
          </button>
        `
      )
      .join("");
  }

  // Navigation & Views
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

  function showHomeView(updateUrl = true) {
    state.code = null;
    state.group = null;
    state.portalData = null;
    state.matchRevealed = false;
    state.adminPin = null;
    state.adminData = null;

    $("home-view").classList.remove("hidden");
    $("group-view").classList.add("hidden");
    $("nav-home-btn").classList.add("hidden");

    if (updateUrl) setUrlParams({});
    renderRecentGroups();
  }

  function setActiveTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== "tab-" + tabName);
    });
  }

  async function openGroup(code, options = {}) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!cleanCode) return;

    try {
      const groupData = await DB.getGroupPublic(cleanCode);
      state.code = groupData.code;
      state.group = groupData;

      if (!options.keepSession) {
        state.portalData = null;
        state.matchRevealed = false;
        state.adminPin = null;
        state.adminData = null;
      }

      rememberGroup(groupData.code, groupData.title);

      $("home-view").classList.add("hidden");
      $("group-view").classList.remove("hidden");
      $("nav-home-btn").classList.remove("hidden");

      renderGroupHeader();
      renderRoster();
      renderJoinTab();
      renderPortalTab();
      renderAdminTab();

      if (options.updateUrl !== false) {
        const urlParams = { code: groupData.code };
        if (options.token) urlParams.token = options.token;
        setUrlParams(urlParams, Boolean(options.replaceUrl));
      }

      if (options.token) {
        setActiveTab("portal");
        await unlockPortalByToken(options.token);
      } else if (options.tab) {
        setActiveTab(options.tab);
      } else {
        setActiveTab(groupData.status === "drawn" ? "portal" : "join");
      }

      if (options.adminPin) {
        await unlockAdmin(options.adminPin);
      }
    } catch (err) {
      showToast(err.message || "Could not open group.", true);
      if (!state.group) showHomeView(false);
    }
  }

  // Rendering: Group Header & Roster
  function renderGroupHeader() {
    const g = state.group;
    if (!g) return;

    const statusLabel = g.status === "drawn" ? "Names Drawn" : "Accepting Participants";
    const statusClass = g.status === "drawn" ? "drawn" : "open";

    $("event-banner").innerHTML = `
      <div class="event-top">
        <div>
          <span class="status-pill ${statusClass}">${statusLabel}</span>
          <h1 class="event-title">${escapeHtml(g.title)}</h1>
          <div class="event-organizer">Organized by ${escapeHtml(g.organizer_name)}</div>
        </div>
        <div class="code-badge-box">
          <span class="code-value">${escapeHtml(g.code)}</span>
          <button type="button" class="btn btn-secondary btn-sm" id="copy-invite-btn">Copy Invite Link</button>
        </div>
      </div>

      <div class="event-meta">
        <div class="meta-item">
          <div class="meta-label">Budget Limit</div>
          <div class="meta-value">${escapeHtml(g.budget || "Not set")}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Exchange Date</div>
          <div class="meta-value">${escapeHtml(formatDate(g.exchange_date))}</div>
        </div>
        <div class="meta-item">
          <div class="meta-label">Location</div>
          <div class="meta-value">${escapeHtml(g.location || "TBD")}</div>
        </div>
      </div>

      ${g.notes ? `<div class="event-notes">${escapeHtml(g.notes)}</div>` : ""}
    `;

    $("copy-invite-btn").addEventListener("click", () => {
      copyText(buildGroupUrl(g.code), "Invite link copied!");
    });
  }

  function renderRoster() {
    const participants = (state.group && state.group.participants) || [];
    $("roster-count").textContent =
      participants.length === 1 ? "1 joined" : `${participants.length} joined`;

    const chipsEl = $("roster-chips");
    const dataList = $("participant-names-list");

    if (!participants.length) {
      chipsEl.innerHTML = `<span class="empty-state">No participants yet. Be the first to join below.</span>`;
      dataList.innerHTML = "";
      return;
    }

    chipsEl.innerHTML = participants
      .map(
        (p) => `
          <span class="chip" title="${p.has_wishlist ? "Wishlist added" : "No wishlist yet"}">
            ${p.has_wishlist ? '<span class="chip-dot" aria-hidden="true"></span>' : ""}
            ${escapeHtml(p.name)}
          </span>
        `
      )
      .join("");

    dataList.innerHTML = participants
      .map((p) => `<option value="${escapeHtml(p.name)}"></option>`)
      .join("");
  }

  function renderJoinTab() {
    const isClosed = state.group && state.group.status === "drawn";
    $("join-closed-notice").classList.toggle("hidden", !isClosed);
    $("join-participant-form").classList.toggle("hidden", isClosed);
  }

  // Rendering: Participant Portal
  function renderPortalTab() {
    const data = state.portalData;
    $("portal-login-card").classList.toggle("hidden", Boolean(data));
    $("portal-content").classList.toggle("hidden", !data);

    if (!data) return;

    const p = data.participant;
    const g = data.group;
    const m = data.match;

    $("portal-welcome-name").textContent = `Hi, ${p.name}`;
    $("portal-personal-link").value = buildGroupUrl(g.code, { token: p.reveal_token });

    $("edit-wishlist").value = p.wishlist || "";
    $("edit-dislikes").value = p.dislikes || "";
    $("edit-links").value = p.gift_links || "";

    const matchArea = $("portal-match-area");

    if (g.status !== "drawn") {
      matchArea.innerHTML = `
        <div class="alert alert-info">
          Names have not been drawn yet. Once the organizer draws names, your Secret Santa match will appear right here.
        </div>
      `;
      return;
    }

    if (!m) {
      matchArea.innerHTML = `
        <div class="alert alert-warn">
          No match was found for your profile. Check with your organizer.
        </div>
      `;
      return;
    }

    if (!state.matchRevealed) {
      matchArea.innerHTML = `
        <div class="reveal-box">
          <p class="card-subtitle" style="margin-bottom:0.5rem;">Names have been drawn</p>
          <h3 class="card-title" style="margin-bottom:1.1rem;">Ready to see who you are buying a gift for?</h3>
          <button type="button" class="btn btn-accent" id="reveal-match-btn">Reveal My Secret Santa Match</button>
        </div>
      `;
      $("reveal-match-btn").addEventListener("click", () => {
        state.matchRevealed = true;
        renderPortalTab();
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
      : `<p class="empty-state" style="padding:0;">No gift links added yet.</p>`;

    matchArea.innerHTML = `
      <div class="reveal-box revealed">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:0.75rem; flex-wrap:wrap;">
          <div>
            <p class="card-subtitle">You are the Secret Santa for</p>
            <div class="reveal-recipient">${escapeHtml(m.name)}</div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="hide-match-btn">Hide Match</button>
        </div>

        <div class="wishlist-grid">
          <div class="wishlist-block">
            <h4>Gift Wishlist &amp; Interests</h4>
            <p>${m.wishlist ? escapeHtml(m.wishlist) : "No wishlist notes added yet."}</p>
          </div>
          <div class="wishlist-block">
            <h4>Allergies or Things to Avoid</h4>
            <p>${m.dislikes ? escapeHtml(m.dislikes) : "Nothing listed."}</p>
          </div>
          <div class="wishlist-block">
            <h4>Gift Links</h4>
            ${linksHtml}
          </div>
        </div>
      </div>
    `;

    $("hide-match-btn").addEventListener("click", () => {
      state.matchRevealed = false;
      renderPortalTab();
    });
  }

  async function unlockPortalByToken(token) {
    try {
      const data = await DB.getParticipantPortal({ code: state.code, token });
      state.portalData = data;
      state.matchRevealed = false;
      renderPortalTab();
    } catch (err) {
      showToast(err.message || "Could not open personal link.", true);
    }
  }

  // Rendering: Organizer Panel
  function renderAdminTab() {
    const data = state.adminData;
    $("admin-login-card").classList.toggle("hidden", Boolean(data));
    $("admin-content").classList.toggle("hidden", !data);

    if (!data) return;

    const g = data.group;
    const participants = data.participants || [];
    const exclusions = data.exclusions || [];
    const isDrawn = g.status === "drawn";

    // Draw status & controls
    const statusBox = $("admin-draw-status");
    const drawBtn = $("admin-draw-btn");
    const resetBtn = $("admin-reset-btn");

    if (isDrawn) {
      statusBox.className = "alert alert-info";
      statusBox.textContent = `Names are drawn for ${participants.length} participants. Everyone can now view their match in the My Match & Wishlist tab.`;
      drawBtn.classList.add("hidden");
      resetBtn.classList.remove("hidden");
    } else if (participants.length < 3) {
      statusBox.className = "alert alert-warn";
      statusBox.textContent = `${participants.length} of 3 minimum participants have joined. Share the invite link so more people can join before drawing.`;
      drawBtn.classList.remove("hidden");
      drawBtn.disabled = true;
      resetBtn.classList.add("hidden");
    } else {
      statusBox.className = "alert alert-info";
      statusBox.textContent = `${participants.length} participants are ready. Add any exclusion rules below, then click Draw Secret Santa Names.`;
      drawBtn.classList.remove("hidden");
      drawBtn.disabled = false;
      resetBtn.classList.add("hidden");
    }

    // Exclusion dropdowns
    const giverSelect = $("excl-giver");
    const recipientSelect = $("excl-recipient");
    const addExclBtn = $("admin-add-excl-btn");

    if (participants.length < 2) {
      const emptyOpt = `<option value="">Need at least 2 participants</option>`;
      giverSelect.innerHTML = emptyOpt;
      recipientSelect.innerHTML = emptyOpt;
      addExclBtn.disabled = true;
    } else {
      const optionsHtml = participants
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
        .join("");
      giverSelect.innerHTML = optionsHtml;
      recipientSelect.innerHTML = optionsHtml;
      if (participants.length >= 2) {
        recipientSelect.selectedIndex = 1;
      }
      addExclBtn.disabled = isDrawn;
    }
    giverSelect.disabled = isDrawn || participants.length < 2;
    recipientSelect.disabled = isDrawn || participants.length < 2;
    $("excl-bidirectional").disabled = isDrawn || participants.length < 2;

    // Exclusions list
    const exclListEl = $("admin-exclusions-list");
    if (!exclusions.length) {
      exclListEl.innerHTML = `<div class="empty-state">No exclusion rules set. Anyone can draw anyone else.</div>`;
    } else {
      exclListEl.innerHTML = exclusions
        .map(
          (e) => `
            <div class="list-item">
              <div class="list-item-info">
                <span class="list-item-name">${escapeHtml(e.giver_name)} cannot draw ${escapeHtml(e.excluded_recipient_name)}</span>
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

    // Participants list
    const partListEl = $("admin-participants-list");
    if (!participants.length) {
      partListEl.innerHTML = `<div class="empty-state">No participants have joined yet.</div>`;
    } else {
      partListEl.innerHTML = participants
        .map(
          (p) => `
            <div class="list-item">
              <div class="list-item-info">
                <span class="list-item-name">${escapeHtml(p.name)}</span>
                <span class="list-item-sub">${p.has_wishlist ? "Wishlist added" : "No wishlist yet"}</span>
              </div>
              <div class="list-item-actions">
                <button
                  type="button"
                  class="btn btn-secondary btn-sm"
                  data-copy-token="${escapeHtml(p.reveal_token)}"
                  data-copy-name="${escapeHtml(p.name)}"
                >Copy Private Link</button>
                <button
                  type="button"
                  class="btn btn-danger-ghost"
                  data-remove-participant="${escapeHtml(p.id)}"
                  data-remove-name="${escapeHtml(p.name)}"
                  ${isDrawn ? "disabled" : ""}
                >Remove</button>
              </div>
            </div>
          `
        )
        .join("");
    }

    // Event edit form
    $("admin-edit-title").value = g.title || "";
    $("admin-edit-budget").value = g.budget || "";
    $("admin-edit-date").value = g.exchange_date || "";
    $("admin-edit-location").value = g.location || "";
    $("admin-edit-notes").value = g.notes || "";
  }

  async function refreshPublicGroup() {
    if (!state.code) return;
    state.group = await DB.getGroupPublic(state.code);
    rememberGroup(state.group.code, state.group.title);
    renderGroupHeader();
    renderRoster();
    renderJoinTab();
  }

  async function unlockAdmin(pin) {
    try {
      const data = await DB.adminGetGroup({ code: state.code, adminPin: pin });
      state.adminPin = pin;
      state.adminData = data;
      renderAdminTab();
    } catch (err) {
      showToast(err.message || "Invalid organizer PIN.", true);
    }
  }

  // Event Listeners
  function bindEvents() {
    $("brand-home-btn").addEventListener("click", () => showHomeView(true));
    $("nav-home-btn").addEventListener("click", () => showHomeView(true));

    // Recent groups click
    $("recent-groups-list").addEventListener("click", (e) => {
      const card = e.target.closest("[data-open-code]");
      if (!card) return;
      openGroup(card.dataset.openCode);
    });

    // Home: Join by code
    $("home-join-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = $("home-group-code").value.trim().toUpperCase();
      if (!code) return;
      await openGroup(code);
    });

    // Home: Create group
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
        showToast(`Group created! Code: ${created.code}`);
        await openGroup(created.code, { tab: "admin", adminPin });
      } catch (err) {
        showToast(err.message || "Could not create group.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveTab(btn.dataset.tab);
      });
    });

    // Join Group as Participant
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
          renderAdminTab();
        }
        await unlockPortalByToken(joined.reveal_token);
        setActiveTab("portal");
        showToast(`Welcome, ${joined.name}! Save your personal link below.`);
      } catch (err) {
        showToast(err.message || "Could not join group.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Portal: Login with Name + PIN
    $("portal-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const data = await DB.getParticipantPortal({
          code: state.code,
          name: $("portal-name").value,
          pin: $("portal-pin").value
        });
        e.target.reset();
        state.portalData = data;
        state.matchRevealed = false;
        renderPortalTab();
      } catch (err) {
        showToast(err.message || "Could not unlock portal.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Portal: Logout / Switch
    $("portal-logout-btn").addEventListener("click", () => {
      state.portalData = null;
      state.matchRevealed = false;
      setUrlParams({ code: state.code }, true);
      renderPortalTab();
    });

    // Portal: Copy personal link
    $("copy-personal-link-btn").addEventListener("click", () => {
      copyText($("portal-personal-link").value, "Personal link copied!");
    });

    // Portal: Save updated wishlist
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
        showToast("Wishlist saved!");
      } catch (err) {
        showToast(err.message || "Could not save wishlist.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Admin: Unlock
    $("admin-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = $("admin-pin-input").value.trim();
      if (!pin) return;
      await unlockAdmin(pin);
      e.target.reset();
    });

    // Admin: Lock
    $("admin-lock-btn").addEventListener("click", () => {
      state.adminPin = null;
      state.adminData = null;
      renderAdminTab();
    });

    // Admin: Draw names
    $("admin-draw-btn").addEventListener("click", async () => {
      if (!state.adminPin) return;
      if (!window.confirm("Draw Secret Santa names now? Participants will be able to reveal their matches immediately.")) {
        return;
      }
      const btn = $("admin-draw-btn");
      btn.disabled = true;
      try {
        state.adminData = await DB.adminDrawNames({
          code: state.code,
          adminPin: state.adminPin
        });
        await refreshPublicGroup();
        renderAdminTab();
        if (state.portalData) {
          await unlockPortalByToken(state.portalData.participant.reveal_token);
        }
        showToast("Secret Santa names drawn!");
      } catch (err) {
        showToast(err.message || "Could not draw names.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Admin: Reset draw
    $("admin-reset-btn").addEventListener("click", async () => {
      if (!state.adminPin) return;
      if (!window.confirm("Reset the draw? This erases all current Secret Santa matches and reopens the group.")) {
        return;
      }
      try {
        state.adminData = await DB.adminResetDraw({
          code: state.code,
          adminPin: state.adminPin
        });
        await refreshPublicGroup();
        renderAdminTab();
        if (state.portalData) {
          await unlockPortalByToken(state.portalData.participant.reveal_token);
        }
        showToast("Draw reset. Group is open again.");
      } catch (err) {
        showToast(err.message || "Could not reset draw.", true);
      }
    });

    // Admin: Add exclusion
    $("admin-exclusion-form").addEventListener("submit", async (e) => {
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
        renderAdminTab();
        showToast("Exclusion rule added.");
      } catch (err) {
        showToast(err.message || "Could not add exclusion rule.", true);
      }
    });

    // Admin: Remove exclusion
    $("admin-exclusions-list").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-remove-exclusion]");
      if (!btn || !state.adminPin) return;
      try {
        state.adminData = await DB.adminRemoveExclusion({
          code: state.code,
          adminPin: state.adminPin,
          exclusionId: btn.dataset.removeExclusion
        });
        renderAdminTab();
        showToast("Exclusion rule removed.");
      } catch (err) {
        showToast(err.message || "Could not remove exclusion rule.", true);
      }
    });

    // Admin: Participant actions (Copy private link / Remove)
    $("admin-participants-list").addEventListener("click", async (e) => {
      const copyBtn = e.target.closest("[data-copy-token]");
      if (copyBtn) {
        const link = buildGroupUrl(state.code, { token: copyBtn.dataset.copyToken });
        copyText(link, `Private link copied for ${copyBtn.dataset.copyName}.`);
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
          renderAdminTab();
          showToast(`${removeBtn.dataset.removeName} removed.`);
        } catch (err) {
          showToast(err.message || "Could not remove participant.", true);
        }
      }
    });

    // Admin: Update event details
    $("admin-event-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.adminPin) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        state.adminData = await DB.adminUpdateEvent({
          code: state.code,
          adminPin: state.adminPin,
          title: $("admin-edit-title").value,
          budget: $("admin-edit-budget").value,
          exchangeDate: $("admin-edit-date").value || null,
          location: $("admin-edit-location").value,
          notes: $("admin-edit-notes").value
        });
        await refreshPublicGroup();
        renderAdminTab();
        showToast("Event details updated.");
      } catch (err) {
        showToast(err.message || "Could not update event.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Browser back/forward support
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
      showHomeView(false);
    }
  }

  function init() {
    const pill = $("mode-pill");
    if (DB.mode === "supabase") {
      pill.textContent = "Live Sync";
      pill.classList.add("live");
      $("preview-banner").classList.add("hidden");
    } else {
      pill.textContent = "Preview Mode";
      $("preview-banner").classList.remove("hidden");
    }

    bindEvents();
    routeFromUrl();
  }

  init();
})();
