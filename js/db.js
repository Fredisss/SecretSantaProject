// Lean Supabase RPC client (single source of truth backed by supabase/schema.sql)

(function (App) {
  function createSupabaseClient() {
    const cfg = window.APP_CONFIG || {};
    const valid =
      typeof cfg.SUPABASE_URL === "string" &&
      cfg.SUPABASE_URL.startsWith("https://") &&
      !cfg.SUPABASE_URL.includes("YOUR_SUPABASE_URL") &&
      typeof cfg.SUPABASE_ANON_KEY === "string" &&
      cfg.SUPABASE_ANON_KEY.length > 20 &&
      !cfg.SUPABASE_ANON_KEY.includes("YOUR_SUPABASE_ANON_KEY") &&
      typeof window.supabase !== "undefined";

    if (!valid) return null;
    return window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  }

  const client = createSupabaseClient();

  async function callRpc(fnName, params) {
    if (!client) {
      throw new Error("Supabase is not configured. Check config.js.");
    }
    const { data, error } = await client.rpc(fnName, params);
    if (error) {
      throw new Error(error.message || "Request failed. Please check your connection and try again.");
    }
    return data;
  }

  App.db = {
    isConfigured: Boolean(client),

    createGroup({ title, organizerName, adminPin, budget, exchangeDate, location, notes }) {
      return callRpc("create_group", {
        p_title: title,
        p_organizer_name: organizerName,
        p_admin_pin: adminPin,
        p_budget: budget || "",
        p_exchange_date: exchangeDate || null,
        p_location: location || "",
        p_notes: notes || ""
      });
    },

    getGroupPublic(code) {
      return callRpc("get_group_public", { p_code: code });
    },

    claimOrOpenParticipant({ code, participantId, token = null }) {
      return callRpc("claim_or_open_participant", {
        p_code: code,
        p_participant_id: participantId,
        p_token: token || null
      });
    },

    openParticipantByToken({ code, token }) {
      return callRpc("open_participant_by_token", {
        p_code: code,
        p_token: token
      });
    },

    updateParticipantWishlist({ code, token, wishlist, dislikes, giftLinks }) {
      return callRpc("update_participant_wishlist", {
        p_code: code,
        p_token: token,
        p_wishlist: wishlist || "",
        p_dislikes: dislikes || "",
        p_gift_links: giftLinks || ""
      });
    },

    adminGetGroup({ code, adminPin }) {
      return callRpc("admin_get_group", {
        p_code: code,
        p_admin_pin: adminPin
      });
    },

    adminAddParticipant({ code, adminPin, name }) {
      return callRpc("admin_add_participant", {
        p_code: code,
        p_admin_pin: adminPin,
        p_name: name
      });
    },

    adminAddParticipants({ code, adminPin, names }) {
      return callRpc("admin_add_participants", {
        p_code: code,
        p_admin_pin: adminPin,
        p_names: names
      });
    },

    adminUnlockParticipant({ code, adminPin, participantId }) {
      return callRpc("admin_unlock_participant", {
        p_code: code,
        p_admin_pin: adminPin,
        p_participant_id: participantId
      });
    },

    adminUpdateEvent({ code, adminPin, title, budget, exchangeDate, location, notes }) {
      return callRpc("admin_update_event", {
        p_code: code,
        p_admin_pin: adminPin,
        p_title: title,
        p_budget: budget || "",
        p_exchange_date: exchangeDate || null,
        p_location: location || "",
        p_notes: notes || ""
      });
    },

    adminRemoveParticipant({ code, adminPin, participantId }) {
      return callRpc("admin_remove_participant", {
        p_code: code,
        p_admin_pin: adminPin,
        p_participant_id: participantId
      });
    },

    adminAddExclusion({ code, adminPin, giverId, excludedRecipientId, bidirectional }) {
      return callRpc("admin_add_exclusion", {
        p_code: code,
        p_admin_pin: adminPin,
        p_giver_id: giverId,
        p_excluded_recipient_id: excludedRecipientId,
        p_bidirectional: Boolean(bidirectional)
      });
    },

    adminRemoveExclusion({ code, adminPin, exclusionId }) {
      return callRpc("admin_remove_exclusion", {
        p_code: code,
        p_admin_pin: adminPin,
        p_exclusion_id: exclusionId
      });
    },

    adminDrawNames({ code, adminPin }) {
      return callRpc("admin_draw_names", {
        p_code: code,
        p_admin_pin: adminPin
      });
    },

    adminResetDraw({ code, adminPin }) {
      return callRpc("admin_reset_draw", {
        p_code: code,
        p_admin_pin: adminPin
      });
    }
  };
})((window.SecretSanta = window.SecretSanta || {}));
