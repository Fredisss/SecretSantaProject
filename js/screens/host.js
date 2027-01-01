// Organizer Controls Screen: Names, Pair Rules, Draw/Reset, Share Link, Edit Event

(function (App) {
  const { $, escapeHtml, buildGroupUrl, showToast, copyText, clearClaim } = App.utils;

  function applyAdminUpdate(adminData) {
    App.state.adminData = adminData;
    App.syncPublicGroupFromAdmin(adminData);
    renderHostScreen();
    App.screens.group.render();
  }

  async function unlockHost(pin) {
    try {
      const data = await App.db.adminGetGroup({ code: App.state.code, adminPin: pin });
      App.state.adminPin = pin;
      applyAdminUpdate(data);
    } catch (err) {
      showToast(err.message || "Wrong organizer passcode. Please try again.", true);
    }
  }

  function renderParticipantsList(participants, isDrawn) {
    const partListEl = $("host-participants-list");
    if (!participants.length) {
      partListEl.innerHTML = `<div class="empty-state">No names added yet. Type your first name above!</div>`;
      return;
    }

    partListEl.innerHTML = participants
      .map((p) => {
        let statusBadge = "";
        if (isDrawn) {
          statusBadge = p.is_claimed
            ? `<span class="status-tag-opened">Opened &amp; locked 🔒</span>`
            : `<span class="status-tag-waiting">Has not checked yet</span>`;
        } else {
          statusBadge = p.is_claimed
            ? `<span class="status-tag-opened">Linked to their phone 🔒</span>`
            : `<span class="list-item-sub">Ready</span>`;
        }

        const actions = [];
        if (isDrawn) {
          actions.push(`
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              data-copy-token="${escapeHtml(p.reveal_token)}"
              data-copy-name="${escapeHtml(p.name)}"
            >Direct Link</button>
          `);
        }
        if (p.is_claimed) {
          actions.push(`
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              data-unlock-participant="${escapeHtml(p.id)}"
              data-unlock-name="${escapeHtml(p.name)}"
            >Unlock</button>
          `);
        }
        if (!isDrawn) {
          actions.push(`
            <button
              type="button"
              class="btn btn-danger-ghost"
              data-remove-participant="${escapeHtml(p.id)}"
              data-remove-name="${escapeHtml(p.name)}"
            >Remove</button>
          `);
        }

        return `
          <div class="list-item">
            <div class="list-item-info">
              <span class="list-item-name">${escapeHtml(p.name)}</span>
              <div>${statusBadge}</div>
            </div>
            <div class="list-item-actions">${actions.join("")}</div>
          </div>
        `;
      })
      .join("");
  }

  function renderExclusions(participants, exclusions, isDrawn) {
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
      return;
    }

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

  function renderHostScreen() {
    const data = App.state.adminData;
    $("host-login-card").classList.toggle("hidden", Boolean(data));
    $("host-content").classList.toggle("hidden", !data);
    $("host-lock-btn").classList.toggle("hidden", !data);

    if (!data) return;

    const g = data.group;
    const participants = data.participants || [];
    const exclusions = data.exclusions || [];
    const isDrawn = g.status === "drawn";

    $("host-people-count").textContent = String(participants.length);
    $("host-new-name").disabled = isDrawn;
    $("host-add-name-btn").disabled = isDrawn;
    $("bulk-add-details").classList.toggle("hidden", isDrawn);

    renderParticipantsList(participants, isDrawn);
    renderExclusions(participants, exclusions, isDrawn);

    const statusBox = $("host-draw-status");
    const drawBtn = $("host-draw-btn");
    const resetBtn = $("host-reset-btn");

    if (isDrawn) {
      const openedCount = participants.filter((p) => p.is_claimed).length;
      statusBox.className = "alert alert-info";
      statusBox.textContent = `All drawn for ${participants.length} people! (${openedCount} of ${participants.length} have opened their match so far.) If someone accidentally taps the wrong name or switches phones, use Unlock or Direct Link in Step 1.`;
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

    $("host-share-link-input").value = buildGroupUrl(g.code);
    $("host-edit-title").value = g.title || "";
    $("host-edit-budget").value = g.budget || "";
    $("host-edit-date").value = g.exchange_date || "";
    $("host-edit-location").value = g.location || "";
    $("host-edit-notes").value = g.notes || "";
  }

  function bindHostEvents() {
    $("host-login-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = $("host-pin-input").value.trim();
      if (!pin) return;
      await unlockHost(pin);
      e.target.reset();
    });

    $("host-lock-btn").addEventListener("click", () => {
      App.state.adminPin = null;
      App.state.adminData = null;
      renderHostScreen();
    });

    // Add single name (1 request, zero re-fetch)
    $("host-add-name-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!App.state.adminPin) return;
      const input = $("host-new-name");
      const name = input.value.trim();
      if (!name) return;
      const btn = $("host-add-name-btn");
      btn.disabled = true;
      try {
        const updated = await App.db.adminAddParticipant({
          code: App.state.code,
          adminPin: App.state.adminPin,
          name
        });
        input.value = "";
        input.focus();
        applyAdminUpdate(updated);
        showToast(`Added ${name}!`);
      } catch (err) {
        showToast(err.message || "Could not add name.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Batch add multiple names in ONE single RPC call (surfaces real network/server errors!)
    $("host-bulk-add-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!App.state.adminPin) return;
      const names = $("host-bulk-names")
        .value.split(/[\r\n,]+/)
        .map((n) => n.trim())
        .filter((n) => n.length >= 2);

      if (!names.length) {
        showToast("Type or paste at least one name (2+ letters each).", true);
        return;
      }

      const btn = $("host-bulk-add-btn");
      btn.disabled = true;
      try {
        const result = await App.db.adminAddParticipants({
          code: App.state.code,
          adminPin: App.state.adminPin,
          names
        });
        const added = Number(result.added_count || 0);
        const skipped = Array.isArray(result.skipped_names) ? result.skipped_names : [];

        $("host-bulk-names").value = "";
        $("bulk-add-details").open = false;
        applyAdminUpdate(result);

        if (added > 0 && skipped.length === 0) {
          showToast(`Added ${added} ${added === 1 ? "name" : "names"}!`);
        } else if (added > 0) {
          showToast(`Added ${added} names (${skipped.length} already on the list).`);
        } else {
          showToast("All of those names were already on the list.", true);
        }
      } catch (err) {
        showToast(err.message || "Could not add names. Check your connection and try again.", true);
      } finally {
        btn.disabled = false;
      }
    });

    // Direct Link / Unlock / Remove participant
    $("host-participants-list").addEventListener("click", async (e) => {
      const copyBtn = e.target.closest("[data-copy-token]");
      if (copyBtn) {
        const link = buildGroupUrl(App.state.code, { token: copyBtn.dataset.copyToken });
        copyText(link, `Private 1-tap link copied for ${copyBtn.dataset.copyName}. Send it only to them!`);
        return;
      }

      const unlockBtn = e.target.closest("[data-unlock-participant]");
      if (unlockBtn && App.state.adminPin) {
        if (
          !window.confirm(
            `Unlock ${unlockBtn.dataset.unlockName}? This clears their current phone lock so they can tap their name again on their phone.`
          )
        ) {
          return;
        }
        try {
          const updated = await App.db.adminUnlockParticipant({
            code: App.state.code,
            adminPin: App.state.adminPin,
            participantId: unlockBtn.dataset.unlockParticipant
          });
          applyAdminUpdate(updated);
          showToast(`Unlocked ${unlockBtn.dataset.unlockName}. They can tap their name again now.`);
        } catch (err) {
          showToast(err.message || "Could not unlock name.", true);
        }
        return;
      }

      const removeBtn = e.target.closest("[data-remove-participant]");
      if (removeBtn && App.state.adminPin) {
        if (!window.confirm(`Remove ${removeBtn.dataset.removeName} from the list?`)) {
          return;
        }
        try {
          const updated = await App.db.adminRemoveParticipant({
            code: App.state.code,
            adminPin: App.state.adminPin,
            participantId: removeBtn.dataset.removeParticipant
          });
          applyAdminUpdate(updated);
          showToast(`Removed ${removeBtn.dataset.removeName}.`);
        } catch (err) {
          showToast(err.message || "Could not remove name.", true);
        }
      }
    });

    // Pair rules
    $("host-exclusion-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!App.state.adminPin) return;
      try {
        const updated = await App.db.adminAddExclusion({
          code: App.state.code,
          adminPin: App.state.adminPin,
          giverId: $("excl-giver").value,
          excludedRecipientId: $("excl-recipient").value,
          bidirectional: $("excl-bidirectional").checked
        });
        applyAdminUpdate(updated);
        showToast("Pair rule added.");
      } catch (err) {
        showToast(err.message || "Could not add pair rule.", true);
      }
    });

    $("host-exclusions-list").addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-remove-exclusion]");
      if (!btn || !App.state.adminPin) return;
      try {
        const updated = await App.db.adminRemoveExclusion({
          code: App.state.code,
          adminPin: App.state.adminPin,
          exclusionId: btn.dataset.removeExclusion
        });
        applyAdminUpdate(updated);
        showToast("Pair rule removed.");
      } catch (err) {
        showToast(err.message || "Could not remove pair rule.", true);
      }
    });

    // Draw & Reset
    $("host-draw-btn").addEventListener("click", async () => {
      if (!App.state.adminPin) return;
      if (!window.confirm("Draw Secret Santa names now? You can then share the link with everyone.")) {
        return;
      }
      const btn = $("host-draw-btn");
      btn.disabled = true;
      try {
        const updated = await App.db.adminDrawNames({
          code: App.state.code,
          adminPin: App.state.adminPin
        });
        applyAdminUpdate(updated);
        showToast("Names drawn! Share the link in Step 4 below.");
      } catch (err) {
        showToast(err.message || "Could not draw names.", true);
      } finally {
        btn.disabled = false;
      }
    });

    $("host-reset-btn").addEventListener("click", async () => {
      if (!App.state.adminPin) return;
      if (!window.confirm("Start over and clear all current matches and phone locks? You will need to draw names again.")) {
        return;
      }
      try {
        const updated = await App.db.adminResetDraw({
          code: App.state.code,
          adminPin: App.state.adminPin
        });
        clearClaim(App.state.code);
        applyAdminUpdate(updated);
        showToast("Draw reset. You can add or remove names again.");
      } catch (err) {
        showToast(err.message || "Could not reset draw.", true);
      }
    });

    // Share or Copy Link
    $("host-share-btn").addEventListener("click", async () => {
      if (!App.state.group) return;
      const url = buildGroupUrl(App.state.group.code);
      const text = `${App.state.group.title} Secret Santa is ready! Open this link and tap your own name to see who you got:`;
      if (navigator.share) {
        try {
          await navigator.share({ title: App.state.group.title, text, url });
          return;
        } catch (_) {
          // fall back to copy
        }
      }
      copyText(`${text} ${url}`, "Invite message & link copied! Paste it in your group chat.");
    });

    $("host-copy-btn").addEventListener("click", () => {
      if (!App.state.group) return;
      copyText(buildGroupUrl(App.state.group.code), "Link copied!");
    });

    // Edit Event Details
    $("host-event-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!App.state.adminPin) return;
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const updated = await App.db.adminUpdateEvent({
          code: App.state.code,
          adminPin: App.state.adminPin,
          title: $("host-edit-title").value,
          budget: $("host-edit-budget").value,
          exchangeDate: $("host-edit-date").value || null,
          location: $("host-edit-location").value,
          notes: $("host-edit-notes").value
        });
        applyAdminUpdate(updated);
        showToast("Event details updated!");
      } catch (err) {
        showToast(err.message || "Could not save changes.", true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  App.screens = App.screens || {};
  App.screens.host = {
    unlock: unlockHost,
    render: renderHostScreen,
    bind: bindHostEvents
  };
})((window.SecretSanta = window.SecretSanta || {}));
