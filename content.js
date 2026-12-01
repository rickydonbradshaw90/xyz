/**
 * FlingBoss Content Script
 * 1. Hides account edit options on flingster.com
 * 2. Detects if user is logged out (rlt-guest class) after cookie injection
 * 3. If logged out, fetches a fresh cookie from the server and has background.js set it
 */
(function () {
  "use strict";

  var API_BASE = "https://flingboss.in";
  // The server already retries the login itself, so only retry on network/server errors
  var MAX_RETRIES = 2;
  var RETRY_DELAY_MS = 5000;
  var LOOP_GUARD_MS = 60 * 1000;

  // ── 1. Always inject hide-styles ─────────────────────────────────────────
  var style = document.createElement("style");
  style.textContent =
    ".mdia-email-toggle, .chn-pass-mdl, .fi-pencil, .del-acc-mdl { display:none!important; visibility:hidden!important; pointer-events:none!important; }";
  (document.head || document.documentElement).appendChild(style);

  function hideElements() {
    document.querySelectorAll(".mdia-email-toggle, .chn-pass-mdl, .fi-pencil").forEach(function (el) {
      el.style.display = "none";
    });
    document.querySelectorAll("a").forEach(function (link) {
      if (link.textContent && link.textContent.trim() === "Delete my account") {
        link.style.display = "none";
      }
    });
  }
  hideElements();
  new MutationObserver(hideElements).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  // ── 2. Detect logout and trigger cookie refresh ───────────────────────────
  // Only run once per page load
  if (window.__fbChecked) return;
  window.__fbChecked = true;

  // Wait 3s for Flingster JS to initialize and set body classes
  setTimeout(function () {
    var isGuest  = document.body && document.body.classList.contains("rlt-guest");
    var isMember = document.body && document.body.classList.contains("rlt-member");

    if (!isGuest || isMember) return; // Logged in — nothing to do

    // Logged out — get stored code and trigger refresh
    chrome.storage.local.get(["flingboss_code", "flingboss_expiry", "flingboss_last_refresh"], function (stored) {
      if (!stored.flingboss_code) return;
      if (stored.flingboss_expiry && new Date(stored.flingboss_expiry) < new Date()) return;

      // Still logged out right after a refresh — another refresh won't help
      if (stored.flingboss_last_refresh && Date.now() - stored.flingboss_last_refresh < LOOP_GUARD_MS) {
        showOverlay(1);
        showFailed();
        return;
      }

      triggerRefresh(stored.flingboss_code, 1);
    });
  }, 3000);

  // ── 3. Refresh logic ─────────────────────────────────────────────────────
  function showOverlay(attempt) {
    var existing = document.getElementById("_fb_overlay");
    if (existing) { existing.remove(); }

    var overlay = document.createElement("div");
    overlay.id = "_fb_overlay";
    overlay.style.cssText = [
      "position:fixed", "top:0", "left:0", "width:100vw", "height:100vh",
      "background:rgba(10,10,15,0.92)", "z-index:2147483647",
      "display:flex", "align-items:center", "justify-content:center",
      "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif",
    ].join(";");

    var card = document.createElement("div");
    card.style.cssText = [
      "background:#1A1A24", "border:1px solid #2A2A3A", "border-radius:20px",
      "padding:36px 40px", "display:flex", "flex-direction:column",
      "align-items:center", "gap:12px", "min-width:260px",
      "box-shadow:0 24px 48px rgba(0,0,0,0.6)",
    ].join(";");

    var spinStyle = document.createElement("style");
    spinStyle.textContent = "@keyframes _fb_spin{to{transform:rotate(360deg)}} #_fb_spinner{width:32px;height:32px;border:3px solid rgba(42,219,142,0.25);border-top-color:#2ADB8E;border-radius:50%;animation:_fb_spin 0.7s linear infinite}";
    document.head.appendChild(spinStyle);

    var spinner = document.createElement("div");
    spinner.id = "_fb_spinner";

    var title = document.createElement("p");
    title.textContent = "Logging In. Please wait...";
    title.style.cssText = "color:#F0EDE8;font-size:17px;font-weight:700;margin:0;text-align:center";

    var sub = document.createElement("p");
    sub.textContent = attempt > 1 ? ("Attempt " + attempt + " of " + MAX_RETRIES) : "Refreshing your session";
    sub.style.cssText = "color:#6B6880;font-size:13px;margin:0;text-align:center";

    card.appendChild(spinner);
    card.appendChild(title);
    card.appendChild(sub);
    overlay.appendChild(card);
    document.documentElement.appendChild(overlay);
  }

  function showFailed() {
    var overlay = document.getElementById("_fb_overlay");
    if (!overlay) return;

    overlay.innerHTML = "";
    var card = document.createElement("div");
    card.style.cssText = [
      "background:#1A1A24", "border:1px solid #2A2A3A", "border-radius:20px",
      "padding:36px 40px", "display:flex", "flex-direction:column",
      "align-items:center", "gap:12px", "min-width:260px",
    ].join(";");

    var icon = document.createElement("p");
    icon.textContent = "❌";
    icon.style.cssText = "font-size:40px;margin:0";

    var title = document.createElement("p");
    title.textContent = "Login Failed";
    title.style.cssText = "color:#F0EDE8;font-size:18px;font-weight:700;margin:0";

    var sub = document.createElement("p");
    sub.textContent = "Could not log you in.\nPlease contact support.";
    sub.style.cssText = "color:#6B6880;font-size:13px;text-align:center;margin:0;white-space:pre-line";

    var tgBtn = document.createElement("a");
    tgBtn.href = "https://t.me/flingboss";
    tgBtn.target = "_blank";
    tgBtn.textContent = "📸 Send Screenshot on Telegram";
    tgBtn.style.cssText = [
      "margin-top:8px", "background:#229ED9", "color:white",
      "font-size:13px", "font-weight:600", "padding:12px 20px",
      "border-radius:10px", "text-decoration:none", "text-align:center",
    ].join(";");

    card.appendChild(icon);
    card.appendChild(title);
    card.appendChild(sub);
    card.appendChild(tgBtn);
    overlay.appendChild(card);
  }

  function removeOverlay() {
    var el = document.getElementById("_fb_overlay");
    if (el) el.remove();
  }

  function triggerRefresh(code, attempt) {
    if (attempt > MAX_RETRIES) {
      showFailed();
      return;
    }

    showOverlay(attempt);

    fetch(API_BASE + "/api/session/refresh-cookie", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code }),
    })
    .then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { status: res.status, data: data };
      });
    })
    .then(function (result) {
      var data = result.data;
      if (data.success && data.cookie) {
        // Content scripts can't use chrome.cookies — background.js sets it
        chrome.runtime.sendMessage({ type: "SET_COOKIE", cookie: data.cookie }, function (reply) {
          if (chrome.runtime.lastError || !reply || !reply.success) {
            showFailed();
            return;
          }
          removeOverlay();
          window.location.reload();
        });
      } else if (result.status >= 500) {
        retryLater(code, attempt);
      } else {
        // 4xx: invalid code, slot not active or rate limited — retrying won't help
        showFailed();
      }
    })
    .catch(function () {
      retryLater(code, attempt);
    });
  }

  function retryLater(code, attempt) {
    if (attempt >= MAX_RETRIES) {
      showFailed();
      return;
    }
    setTimeout(function () { triggerRefresh(code, attempt + 1); }, RETRY_DELAY_MS);
  }
})();
