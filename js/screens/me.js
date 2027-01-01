// My Secret Santa Screen: Reveal/Hide Match & Edit Gift Ideas

(function (App) {
  const {
    $,
    escapeHtml,
    formatDate,
    parseSafeLinks,
    showToast,
    saveClaim,
    clearClaim,
    rememberGroup,
    setUrlParams
  } = App.utils;

  function applyOpenedParticipant(data) {
    App.state.portalData = data;
    App.state.matchHidden = false;
    App.state.pendingPerson = null;

    if (data.group && data.group.code) {
      rememberGroup(data.group.code, data.group.title);
    }

    saveClaim(App.state.code, {
      id: data.participant.id,
      name: data.participant.name,
      token: data.participant.reveal_token
    });
    App.state.activeClaim = {
      id: data.participant.id,
      name: data.participant.name,
      token: data.participant.reveal_token
    };
    App.screens.home.renderRecentGroups();

    renderMyScreen();
    App.showScreen("me");
  }

  async function claimOrOpen(participantId, token = null) {
    try {
      const data = await App.db.claimOrOpenParticipant({
        code: App.state.code,
        participantId,
        token
      });
      applyOpenedParticipant(data);
    } catch (err) {
      if (token) {
        clearClaim(App.state.code);
        App.state.activeClaim = null;
      }
      showToast(err.message || "Could not open that name.", true);
      await App.refreshPublicGroup();
      App.showScreen("group");
    }
  }

  // Single-request direct-link opener (no redundant second call)
  async function openByDirectToken(token) {
    try {
      const data = await App.db.openParticipantByToken({
        code: App.state.code,
        token
      });
      setUrlParams({ group: App.state.code }, true);
      applyOpenedParticipant(data);
    } catch (err) {
      showToast(
        err.message || "That direct link is no longer valid. Ask the organizer for a fresh link.",
        true
      );
      setUrlParams({ group: App.state.code }, true);
      await App.refreshPublicGroup();
      App.showScreen("group");
    }
  }

  function renderMatchArea(g, m, hostName) {
    const matchArea = $("me-match-area");
    const isDrawn = g.status === "drawn";

    if (!isDrawn) {
      matchArea.innerHTML = `
        <div class="reveal-box">
          <div class="reveal-gift-icon" aria-hidden="true">⏳</div>
          <h2 class="card-title">Names have not been drawn yet</h2>
          <p class="reveal-secret-note" style="margin-bottom:0;">
            Your name is linked to this phone. Come back to this same link once <strong>${escapeHtml(hostName)}</strong> draws names and tap your name to see who you got!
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

    if (App.state.matchHidden) {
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
        App.state.matchHidden = false;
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

        ${reminderBits.length ? `<div class="match-event-reminder">${reminderBits.join("")}</div>` : ""}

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

        <div class="recheck-tip">
          <strong>Forgot who you got later?</strong> Just open the same group link on this phone and tap your name anytime. Nobody else can open your name.
        </div>
      </div>
    `;

    $("hide-match-btn").addEventListener("click", () => {
      App.state.matchHidden = true;
      renderMyScreen();
    });
  }

  function renderMyScreen() {
    const data = App.state.portalData;
    if (!data) return;

    const p = data.participant;
    const g = data.group;
    const hostName = g.organizer_name || (App.state.group && App.state.group.organizer_name) || "the organizer";

    $("me-greeting").textContent = `Hi, ${p.name}!`;
    $("me-group-subtitle").textContent = g.title;

    $("edit-wishlist").value = p.wishlist || "";
    $("edit-dislikes").value = p.dislikes || "";
    $("edit-links").value = p.gift_links || "";
    $("edit-links-details").open = Boolean(p.gift_links && p.gift_links.trim());

    renderMatchArea(g, data.match, hostName);
  }

  function bindMeEvents() {
    $("update-wishlist-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!App.state.portalData) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const updated = await App.db.updateParticipantWishlist({
          code: App.state.code,
          token: App.state.portalData.participant.reveal_token,
          wishlist: $("edit-wishlist").value,
          dislikes: $("edit-dislikes").value,
          giftLinks: $("edit-links").value
        });
        App.state.portalData.participant.wishlist = updated.wishlist;
        App.state.portalData.participant.dislikes = updated.dislikes;
        App.state.portalData.participant.gift_links = updated.gift_links;
        showToast("Your gift ideas have been saved!");
      } catch (err) {
        showToast(err.message || "Could not save gift ideas.", true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  App.screens = App.screens || {};
  App.screens.me = {
    claimOrOpen,
    openByDirectToken,
    render: renderMyScreen,
    bind: bindMeEvents
  };
})((window.SecretSanta = window.SecretSanta || {}));
