// Data layer for Secret Santa
// Automatically uses Supabase when config.js has real credentials,
// or falls back to Local Preview Mode (localStorage).

(function () {
  const LOCAL_KEY = "secret_santa_local_store_v1";

  function isSupabaseConfigured() {
    const cfg = window.APP_CONFIG || {};
    return (
      typeof cfg.SUPABASE_URL === "string" &&
      cfg.SUPABASE_URL.startsWith("https://") &&
      !cfg.SUPABASE_URL.includes("YOUR_SUPABASE_URL") &&
      typeof cfg.SUPABASE_ANON_KEY === "string" &&
      cfg.SUPABASE_ANON_KEY.length > 20 &&
      !cfg.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY") &&
      typeof window.supabase !== "undefined"
    );
  }

  let supabaseClient = null;
  const mode = isSupabaseConfigured() ? "supabase" : "local";

  if (mode === "supabase") {
    supabaseClient = window.supabase.createClient(
      window.APP_CONFIG.SUPABASE_URL,
      window.APP_CONFIG.SUPABASE_ANON_KEY
    );
  }

  async function callRpc(fnName, params) {
    const { data, error } = await supabaseClient.rpc(fnName, params);
    if (error) {
      throw new Error(error.message || "Something went wrong talking to Supabase.");
    }
    return data;
  }

  // ------------------------------------------------------------------
  // Local Preview Mode helpers
  // ------------------------------------------------------------------

  function loadLocalStore() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {
      // ignore storage errors
    }
    return { groups: {} };
  }

  function saveLocalStore(store) {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(store));
  }

  function randomId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "id-" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function randomToken() {
    const arr = new Uint8Array(16);
    if (window.crypto && crypto.getRandomValues) {
      crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function generateLocalCode(existingGroups) {
    const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    let code = "";
    do {
      code = "";
      for (let i = 0; i < 6; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
      }
    } while (existingGroups[code]);
    return code;
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function solveLocalSanta(givers, available, excludedSet) {
    if (givers.length === 0) return [];

    let bestIdx = 0;
    let bestCandidates = null;

    for (let i = 0; i < givers.length; i++) {
      const g = givers[i];
      const candidates = shuffle(
        available.filter((r) => r !== g && !excludedSet.has(g + ":" + r))
      );
      if (candidates.length === 0) return null;
      if (bestCandidates === null || candidates.length < bestCandidates.length) {
        bestIdx = i;
        bestCandidates = candidates;
      }
    }

    const nextGivers = givers.filter((_, idx) => idx !== bestIdx);

    for (const candidate of bestCandidates) {
      const nextAvailable = available.filter((r) => r !== candidate);
      const sub = solveLocalSanta(nextGivers, nextAvailable, excludedSet);
      if (sub !== null) {
        const res = sub.slice();
        res.splice(bestIdx, 0, candidate);
        return res;
      }
    }
    return null;
  }

  function getLocalGroupOrThrow(store, code) {
    const key = String(code || "").trim().toUpperCase();
    const group = store.groups[key];
    if (!group) throw new Error("Group not found. Please check the link from your host.");
    return group;
  }

  function verifyLocalAdmin(store, code, adminPin) {
    const group = getLocalGroupOrThrow(store, code);
    if (String(adminPin || "").trim() !== group.admin_pin) {
      throw new Error("Invalid host passcode.");
    }
    return group;
  }

  function formatLocalAdminResponse(group) {
    const participantMap = new Map(group.participants.map((p) => [p.id, p]));
    return {
      group: {
        code: group.code,
        title: group.title,
        organizer_name: group.organizer_name,
        budget: group.budget,
        exchange_date: group.exchange_date || null,
        location: group.location,
        notes: group.notes,
        status: group.status
      },
      participants: group.participants.map((p) => ({
        id: p.id,
        name: p.name,
        reveal_token: p.reveal_token,
        has_wishlist: Boolean((p.wishlist || "").trim() || (p.gift_links || "").trim()),
        has_opened: Boolean(p.opened_at),
        is_claimed: Boolean(p.claimed_at),
        opened_at: p.opened_at || null,
        created_at: p.created_at
      })),
      exclusions: group.exclusions
        .filter((e) => participantMap.has(e.giver_id) && participantMap.has(e.excluded_recipient_id))
        .map((e) => ({
          id: e.id,
          giver_id: e.giver_id,
          giver_name: participantMap.get(e.giver_id).name,
          excluded_recipient_id: e.excluded_recipient_id,
          excluded_recipient_name: participantMap.get(e.excluded_recipient_id).name
        }))
    };
  }

  // ------------------------------------------------------------------
  // Public DB API
  // ------------------------------------------------------------------

  window.SecretSantaDB = {
    mode,

    async createGroup({ title, organizerName, adminPin, budget, exchangeDate, location, notes }) {
      if (mode === "supabase") {
        return callRpc("create_group", {
          p_title: title,
          p_organizer_name: organizerName,
          p_admin_pin: adminPin,
          p_budget: budget || "",
          p_exchange_date: exchangeDate || null,
          p_location: location || "",
          p_notes: notes || ""
        });
      }

      if (String(title || "").trim().length < 2) throw new Error("Please enter an event name.");
      if (String(organizerName || "").trim().length < 2) throw new Error("Please enter your name.");
      if (String(adminPin || "").trim().length < 4) throw new Error("Host passcode must be at least 4 characters.");

      const store = loadLocalStore();
      const code = generateLocalCode(store.groups);
      const group = {
        code,
        title: title.trim(),
        organizer_name: organizerName.trim(),
        admin_pin: adminPin.trim(),
        budget: (budget || "").trim(),
        exchange_date: exchangeDate || null,
        location: (location || "").trim(),
        notes: (notes || "").trim(),
        status: "open",
        participants: [],
        exclusions: [],
        matches: {}
      };
      store.groups[code] = group;
      saveLocalStore(store);

      return {
        code: group.code,
        title: group.title,
        organizer_name: group.organizer_name,
        budget: group.budget,
        exchange_date: group.exchange_date,
        location: group.location,
        notes: group.notes,
        status: group.status
      };
    },

    async getGroupPublic(code) {
      if (mode === "supabase") {
        return callRpc("get_group_public", { p_code: code });
      }

      const store = loadLocalStore();
      const group = getLocalGroupOrThrow(store, code);
      return {
        code: group.code,
        title: group.title,
        organizer_name: group.organizer_name,
        budget: group.budget,
        exchange_date: group.exchange_date,
        location: group.location,
        notes: group.notes,
        status: group.status,
        participants: group.participants.map((p) => ({
          id: p.id,
          name: p.name,
          has_wishlist: Boolean((p.wishlist || "").trim() || (p.gift_links || "").trim()),
          has_opened: Boolean(p.opened_at),
          is_claimed: Boolean(p.claimed_at)
        }))
      };
    },

    async claimOrOpenParticipant({ code, participantId, token = null }) {
      if (mode === "supabase") {
        return callRpc("claim_or_open_participant", {
          p_code: code,
          p_participant_id: participantId,
          p_token: token || null
        });
      }

      const store = loadLocalStore();
      const group = getLocalGroupOrThrow(store, code);
      const participant = group.participants.find((p) => p.id === participantId);
      if (!participant) throw new Error("Person not found in this group.");

      const cleanToken = token ? String(token).trim() : "";
      if (cleanToken) {
        if (participant.reveal_token !== cleanToken) {
          throw new Error(
            `This device does not have access to ${participant.name}'s name. Ask the organizer if you need it unlocked.`
          );
        }
        participant.claimed_at = participant.claimed_at || new Date().toISOString();
        if (group.status === "drawn") {
          participant.opened_at = participant.opened_at || new Date().toISOString();
        }
      } else {
        if (participant.claimed_at) {
          throw new Error(
            "This name was already opened on another device. Ask the organizer if you switched phones or need it unlocked."
          );
        }
        participant.claimed_at = new Date().toISOString();
        if (group.status === "drawn") {
          participant.opened_at = participant.opened_at || new Date().toISOString();
        }
      }
      saveLocalStore(store);

      let match = null;
      if (group.status === "drawn" && group.matches[participant.id]) {
        const recipient = group.participants.find((p) => p.id === group.matches[participant.id]);
        if (recipient) {
          match = {
            name: recipient.name,
            wishlist: recipient.wishlist,
            dislikes: recipient.dislikes,
            gift_links: recipient.gift_links
          };
        }
      }

      return {
        group: {
          code: group.code,
          title: group.title,
          organizer_name: group.organizer_name,
          budget: group.budget,
          exchange_date: group.exchange_date,
          location: group.location,
          notes: group.notes,
          status: group.status
        },
        participant: {
          id: participant.id,
          name: participant.name,
          reveal_token: participant.reveal_token,
          wishlist: participant.wishlist,
          dislikes: participant.dislikes,
          gift_links: participant.gift_links,
          claimed_at: participant.claimed_at,
          opened_at: participant.opened_at || null
        },
        match
      };
    },

    async getParticipantPortal({ code, token }) {
      if (mode === "supabase") {
        return callRpc("get_participant_portal", {
          p_code: code,
          p_name: null,
          p_pin: null,
          p_token: token
        });
      }

      const store = loadLocalStore();
      const group = getLocalGroupOrThrow(store, code);
      const participant = group.participants.find((p) => p.reveal_token === String(token || "").trim());
      if (!participant) throw new Error("Personal link is not valid for this group.");
      return this.claimOrOpenParticipant({ code, participantId: participant.id, token: participant.reveal_token });
    },

    async updateParticipantWishlist({ code, token, wishlist, dislikes, giftLinks }) {
      if (mode === "supabase") {
        return callRpc("update_participant_wishlist", {
          p_code: code,
          p_token: token,
          p_wishlist: wishlist || "",
          p_dislikes: dislikes || "",
          p_gift_links: giftLinks || ""
        });
      }

      const store = loadLocalStore();
      const group = getLocalGroupOrThrow(store, code);
      const participant = group.participants.find((p) => p.reveal_token === String(token || "").trim());
      if (!participant) throw new Error("Could not verify participant.");

      participant.wishlist = (wishlist || "").trim();
      participant.dislikes = (dislikes || "").trim();
      participant.gift_links = (giftLinks || "").trim();
      saveLocalStore(store);

      return {
        id: participant.id,
        name: participant.name,
        wishlist: participant.wishlist,
        dislikes: participant.dislikes,
        gift_links: participant.gift_links
      };
    },

    async adminGetGroup({ code, adminPin }) {
      if (mode === "supabase") {
        return callRpc("admin_get_group", { p_code: code, p_admin_pin: adminPin });
      }
      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      return formatLocalAdminResponse(group);
    },

    async adminAddParticipant({ code, adminPin, name }) {
      if (mode === "supabase") {
        return callRpc("admin_add_participant", {
          p_code: code,
          p_admin_pin: adminPin,
          p_name: name
        });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      if (group.status !== "open") throw new Error("Start over / reset the draw before adding new names.");

      const cleanName = String(name || "").trim();
      if (cleanName.length < 2) throw new Error("Please enter a name (at least 2 letters).");
      if (group.participants.some((p) => p.name.toLowerCase() === cleanName.toLowerCase())) {
        throw new Error(`"${cleanName}" is already on the list.`);
      }

      group.participants.push({
        id: randomId(),
        name: cleanName,
        reveal_token: randomToken(),
        wishlist: "",
        dislikes: "",
        gift_links: "",
        claimed_at: null,
        opened_at: null,
        created_at: new Date().toISOString()
      });
      saveLocalStore(store);
      return formatLocalAdminResponse(group);
    },

    async adminUnlockParticipant({ code, adminPin, participantId }) {
      if (mode === "supabase") {
        return callRpc("admin_unlock_participant", {
          p_code: code,
          p_admin_pin: adminPin,
          p_participant_id: participantId
        });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      const participant = group.participants.find((p) => p.id === participantId);
      if (participant) {
        participant.claimed_at = null;
        participant.opened_at = null;
        participant.reveal_token = randomToken();
        saveLocalStore(store);
      }
      return formatLocalAdminResponse(group);
    },

    async adminUpdateEvent({ code, adminPin, title, budget, exchangeDate, location, notes }) {
      if (mode === "supabase") {
        return callRpc("admin_update_event", {
          p_code: code,
          p_admin_pin: adminPin,
          p_title: title,
          p_budget: budget || "",
          p_exchange_date: exchangeDate || null,
          p_location: location || "",
          p_notes: notes || ""
        });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      if (String(title || "").trim().length < 2) throw new Error("Event name cannot be empty.");

      group.title = title.trim();
      group.budget = (budget || "").trim();
      group.exchange_date = exchangeDate || null;
      group.location = (location || "").trim();
      group.notes = (notes || "").trim();
      saveLocalStore(store);
      return formatLocalAdminResponse(group);
    },

    async adminRemoveParticipant({ code, adminPin, participantId }) {
      if (mode === "supabase") {
        return callRpc("admin_remove_participant", {
          p_code: code,
          p_admin_pin: adminPin,
          p_participant_id: participantId
        });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      if (group.status !== "open") throw new Error("Reset the draw before removing names.");

      group.participants = group.participants.filter((p) => p.id !== participantId);
      group.exclusions = group.exclusions.filter(
        (e) => e.giver_id !== participantId && e.excluded_recipient_id !== participantId
      );
      saveLocalStore(store);
      return formatLocalAdminResponse(group);
    },

    async adminAddExclusion({ code, adminPin, giverId, excludedRecipientId, bidirectional }) {
      if (mode === "supabase") {
        return callRpc("admin_add_exclusion", {
          p_code: code,
          p_admin_pin: adminPin,
          p_giver_id: giverId,
          p_excluded_recipient_id: excludedRecipientId,
          p_bidirectional: Boolean(bidirectional)
        });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      if (group.status !== "open") throw new Error("Reset the draw before changing pair rules.");
      if (giverId === excludedRecipientId) throw new Error("Pick two different people.");

      const addPair = (g, r) => {
        const exists = group.exclusions.some(
          (e) => e.giver_id === g && e.excluded_recipient_id === r
        );
        if (!exists) {
          group.exclusions.push({ id: randomId(), giver_id: g, excluded_recipient_id: r });
        }
      };

      addPair(giverId, excludedRecipientId);
      if (bidirectional) addPair(excludedRecipientId, giverId);
      saveLocalStore(store);
      return formatLocalAdminResponse(group);
    },

    async adminRemoveExclusion({ code, adminPin, exclusionId }) {
      if (mode === "supabase") {
        return callRpc("admin_remove_exclusion", {
          p_code: code,
          p_admin_pin: adminPin,
          p_exclusion_id: exclusionId
        });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      if (group.status !== "open") throw new Error("Reset the draw before changing pair rules.");

      group.exclusions = group.exclusions.filter((e) => e.id !== exclusionId);
      saveLocalStore(store);
      return formatLocalAdminResponse(group);
    },

    async adminDrawNames({ code, adminPin }) {
      if (mode === "supabase") {
        return callRpc("admin_draw_names", { p_code: code, p_admin_pin: adminPin });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      if (group.status === "drawn") throw new Error("Names have already been drawn.");
      if (group.participants.length < 3) {
        throw new Error("Add at least 3 names before drawing.");
      }

      const givers = shuffle(group.participants.map((p) => p.id));
      const excludedSet = new Set(
        group.exclusions.map((e) => e.giver_id + ":" + e.excluded_recipient_id)
      );

      const recipients = solveLocalSanta(givers, givers, excludedSet);
      if (!recipients) {
        throw new Error("No valid match is possible with those pair rules. Try removing one rule.");
      }

      group.matches = {};
      givers.forEach((giverId, idx) => {
        group.matches[giverId] = recipients[idx];
      });
      group.status = "drawn";
      saveLocalStore(store);
      return formatLocalAdminResponse(group);
    },

    async adminResetDraw({ code, adminPin }) {
      if (mode === "supabase") {
        return callRpc("admin_reset_draw", { p_code: code, p_admin_pin: adminPin });
      }

      const store = loadLocalStore();
      const group = verifyLocalAdmin(store, code, adminPin);
      group.matches = {};
      group.participants.forEach((p) => {
        p.opened_at = null;
        p.claimed_at = null;
      });
      group.status = "open";
      saveLocalStore(store);
      return formatLocalAdminResponse(group);
    }
  };
})();
