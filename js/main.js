// App coordinator, URL routing, and global UI events

(function (App) {
  const { $, setUrlParams, showToast, rememberGroup } = App.utils;

  function goHome(updateUrl = true) {
    App.state.code = null;
    App.state.group = null;
    App.state.activeClaim = null;
    App.state.pendingPerson = null;
    App.state.portalData = null;
    App.state.matchHidden = false;
    App.state.adminPin = null;
    App.state.adminData = null;

    if (updateUrl) setUrlParams({});
    App.screens.home.renderRecentGroups();
    App.showScreen("home");
  }

  async function refreshPublicGroup() {
    if (!App.state.code) return;
    const groupData = await App.db.getGroupPublic(App.state.code);
    App.state.group = groupData;
    rememberGroup(groupData.code, groupData.title);
    App.reconcileDeviceClaim(groupData.code, groupData.participants);
    App.screens.group.render();
  }

  async function openGroup(code, options = {}) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!cleanCode) return;

    try {
      // Direct-link entry: open in 1 single RPC call without a redundant getGroupPublic
      if (options.token) {
        App.state.code = cleanCode;
        await App.screens.me.openByDirectToken(options.token);
        return;
      }

      // Just-created group entry: unlock organizer panel in 1 single RPC call
      if (options.openHost && options.adminPin) {
        App.state.code = cleanCode;
        App.state.pendingPerson = null;
        if (options.updateUrl !== false) {
          setUrlParams({ group: cleanCode }, Boolean(options.replaceUrl));
        }
        await App.screens.host.unlock(options.adminPin);
        App.showScreen("host");
        return;
      }

      const groupData = await App.db.getGroupPublic(cleanCode);
      App.state.code = groupData.code;
      App.state.group = groupData;
      App.state.pendingPerson = null;

      if (!options.keepSession) {
        App.state.portalData = null;
        App.state.matchHidden = false;
        App.state.adminPin = null;
        App.state.adminData = null;
      }

      rememberGroup(groupData.code, groupData.title);
      App.reconcileDeviceClaim(groupData.code, groupData.participants);

      if (options.updateUrl !== false) {
        setUrlParams({ group: groupData.code }, Boolean(options.replaceUrl));
      }

      App.screens.group.render();

      if (options.openHost) {
        App.screens.host.render();
        App.showScreen("host");
        if (options.adminPin) {
          await App.screens.host.unlock(options.adminPin);
        }
        return;
      }

      App.showScreen("group");
    } catch (err) {
      showToast(err.message || "Could not find that group.", true);
      if (!App.state.group) goHome(false);
    }
  }

  function bindGlobalEvents() {
    // Show/Hide passcode toggle buttons
    document.addEventListener("click", (e) => {
      const toggle = e.target.closest("[data-toggle-pin]");
      if (!toggle) return;
      const input = $(toggle.dataset.togglePin);
      if (!input) return;
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      toggle.textContent = showing ? "Show" : "Hide";
    });

    // Back to Group Page links
    document.addEventListener("click", async (e) => {
      if (!e.target.closest("[data-back-group]")) return;
      if (App.state.code) {
        App.state.pendingPerson = null;
        setUrlParams({ group: App.state.code }, true);
        await refreshPublicGroup();
        App.showScreen("group");
      } else {
        goHome(true);
      }
    });

    $("brand-home-btn").addEventListener("click", () => goHome(true));
    $("nav-home-btn").addEventListener("click", () => goHome(true));

    window.addEventListener("popstate", () => routeFromUrl());
  }

  function routeFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("group") || params.get("code");
    const token = params.get("token");
    if (code) {
      openGroup(code, { token, updateUrl: false });
    } else {
      goHome(false);
    }
  }

  function init() {
    if (!App.db.isConfigured) {
      $("preview-banner").textContent =
        "Supabase is not configured. Check SUPABASE_URL and SUPABASE_ANON_KEY in config.js.";
      $("preview-banner").classList.remove("hidden");
    }

    bindGlobalEvents();
    App.screens.home.bind();
    App.screens.group.bind();
    App.screens.me.bind();
    App.screens.host.bind();
    routeFromUrl();
  }

  App.goHome = goHome;
  App.openGroup = openGroup;
  App.refreshPublicGroup = refreshPublicGroup;

  init();
})((window.SecretSanta = window.SecretSanta || {}));
