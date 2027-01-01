// Shared application state & pure state synchronization helpers

(function (App) {
  const { $, getClaim, saveClaim, clearClaim, rememberGroup } = App.utils;

  const SCREENS = ["home", "create", "group", "me", "host"];

  const state = {
    code: null,
    group: null,
    activeClaim: null,
    pendingPerson: null, // { id, name } awaiting "Are you [Name]?" confirmation
    portalData: null,
    matchHidden: false,
    adminPin: null,
    adminData: null
  };

  function showScreen(name) {
    SCREENS.forEach((s) => {
      const el = $("screen-" + s);
      if (el) el.classList.toggle("hidden", s !== name);
    });
    $("nav-home-btn").classList.toggle("hidden", name === "home");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Reconcile localStorage device claim against authoritative server participant list
  // Kept explicitly outside render functions so rendering stays pure.
  function reconcileDeviceClaim(code, participants) {
    const saved = getClaim(code);
    if (!saved) {
      state.activeClaim = null;
      return null;
    }

    const serverPerson = (participants || []).find((p) => p.id === saved.id);
    if (!serverPerson || !serverPerson.is_claimed) {
      clearClaim(code);
      state.activeClaim = null;
      return null;
    }

    if (serverPerson.name !== saved.name) {
      saveClaim(code, { id: saved.id, name: serverPerson.name, token: saved.token });
    }
    state.activeClaim = { id: saved.id, name: serverPerson.name, token: saved.token };
    return state.activeClaim;
  }

  // Derive public group state straight from an admin RPC response (zero redundant fetch)
  function syncPublicGroupFromAdmin(adminData) {
    if (!adminData || !adminData.group) return;
    const g = adminData.group;
    const participants = (adminData.participants || []).map((p) => ({
      id: p.id,
      name: p.name,
      has_wishlist: Boolean(p.has_wishlist),
      has_opened: Boolean(p.has_opened),
      is_claimed: Boolean(p.is_claimed)
    }));

    state.group = {
      code: g.code,
      title: g.title,
      organizer_name: g.organizer_name,
      budget: g.budget,
      exchange_date: g.exchange_date,
      location: g.location,
      notes: g.notes,
      status: g.status,
      participants
    };

    rememberGroup(g.code, g.title);
    reconcileDeviceClaim(g.code, participants);
  }

  App.state = state;
  App.showScreen = showScreen;
  App.reconcileDeviceClaim = reconcileDeviceClaim;
  App.syncPublicGroupFromAdmin = syncPublicGroupFromAdmin;
})((window.SecretSanta = window.SecretSanta || {}));
