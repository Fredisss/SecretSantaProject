// Shared DOM, formatting, clipboard, URL, and localStorage helpers

(function (App) {
  const RECENT_KEY = "secret_santa_recent_groups_v1";
  const CLAIMED_KEY = "secret_santa_claimed_v1";

  let toastTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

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

  function showToast(message, isError = false) {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.className = "toast show" + (isError ? " error" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
    }, 3800);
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
          // treat as plain text
        }
        return { href: null, label: line };
      });
  }

  // Device claim storage (1 claimed name per group on this device)
  function getAllClaims() {
    try {
      const raw = localStorage.getItem(CLAIMED_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function getClaim(code) {
    return code ? getAllClaims()[code] || null : null;
  }

  function saveClaim(code, { id, name, token }) {
    if (!code || !id || !token) return;
    const all = getAllClaims();
    all[code] = { id, name, token };
    localStorage.setItem(CLAIMED_KEY, JSON.stringify(all));
  }

  function clearClaim(code) {
    if (!code) return;
    const all = getAllClaims();
    delete all[code];
    localStorage.setItem(CLAIMED_KEY, JSON.stringify(all));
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
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 5)));
  }

  App.utils = {
    $,
    escapeHtml,
    formatDate,
    buildGroupUrl,
    setUrlParams,
    showToast,
    copyText,
    parseSafeLinks,
    getClaim,
    saveClaim,
    clearClaim,
    getRecentGroups,
    rememberGroup
  };
})((window.SecretSanta = window.SecretSanta || {}));
