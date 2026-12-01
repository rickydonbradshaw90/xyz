/**
 * FlingBoss Background Script
 * 
 * Session expiry management:
 * - Uses server-side time validation (immune to local clock manipulation)
 * - Smart interval: checks less frequently when far from expiry
 * - On expiry: clears all Flingster data + reloads tabs
 */

var API_BASE = "https://flingboss.in"; // Production URL
var FLINGSTER_URL = "https://flingster.com";

// Start checking on install/startup
chrome.runtime.onInstalled.addListener(function() {
  scheduleNextCheck();
});

chrome.runtime.onStartup.addListener(function() {
  scheduleNextCheck();
});

// Also check immediately when SW wakes up (covers reload/re-enable cases)
(async function() {
  var stored = await chrome.storage.local.get(["flingboss_code", "flingboss_expiry"]);
  if (stored.flingboss_code && stored.flingboss_expiry) {
    var alarms = await chrome.alarms.getAll();
    if (alarms.length === 0) {
      // Alarm missing but session exists — restart polling
      chrome.alarms.create("sessionCheck", { delayInMinutes: 0.1 }); // Check in 6 sec
    }
  }
})();

// Content scripts can't use chrome.cookies, so content.js fetches the fresh
// cookie from the server and asks us to set it.
chrome.runtime.onMessage.addListener(function(msg, sender, sendResponse) {
  if (!msg || msg.type !== "SET_COOKIE" || !msg.cookie) return;
  setRefreshedCookie(msg.cookie).then(sendResponse);
  return true; // Keep the channel open for the async response
});

async function setRefreshedCookie(cookie) {
  var stored = await chrome.storage.local.get(["flingboss_code", "flingboss_expiry"]);
  if (!stored.flingboss_code || !stored.flingboss_expiry) return { success: false };

  // Expire at the slot end, not at the account cookie's own expiry
  var expirationDate = new Date(stored.flingboss_expiry).getTime() / 1000;
  if (expirationDate <= Date.now() / 1000) return { success: false };

  try {
    await chrome.cookies.set({
      url: FLINGSTER_URL,
      domain: ".flingster.com",
      name: "Member",
      value: cookie,
      path: "/",
      secure: true,
      sameSite: "no_restriction",
      expirationDate: expirationDate,
    });
    await chrome.storage.local.set({ flingboss_last_refresh: Date.now() });
    return { success: true };
  } catch (e) {
    console.log("[FlingBoss] Cookie set failed:", e);
    return { success: false };
  }
}

// Handle alarm
chrome.alarms.onAlarm.addListener(async function(alarm) {
  if (alarm.name !== "sessionCheck") return;
  await checkSession();
});

// Main check function — asks SERVER if slot is still active
async function checkSession() {
  var stored = await chrome.storage.local.get(["flingboss_code", "flingboss_expiry"]);
  
  // No active session
  if (!stored.flingboss_code || !stored.flingboss_expiry) return;

  try {
    var res = await fetch(API_BASE + "/api/session/access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: stored.flingboss_code }),
    });
    var data = await res.json();

    if (data.status === "active") {
      // Still active — schedule next check based on remaining time
      // Use server's expiresAt (UTC ISO string) — timezone independent
      var expiresAt = new Date(data.expiresAt).getTime();
      var serverNow = Date.now(); // approximate, but next check will verify with server
      var remainingMs = expiresAt - serverNow;

      if (remainingMs > 10 * 60 * 1000) {
        // More than 10 min left → check in 5 min
        chrome.alarms.create("sessionCheck", { delayInMinutes: 5 });
      } else if (remainingMs > 60 * 1000) {
        // 1-10 min left → check in 1 min
        chrome.alarms.create("sessionCheck", { delayInMinutes: 1 });
      } else {
        // Less than 1 min → check in 15 sec
        chrome.alarms.create("sessionCheck", { delayInMinutes: 0.25 });
      }
    } else {
      // Server says expired/invalid — kill session
      console.log("[FlingBoss] Server confirmed session expired. Clearing data.");
      await killSession();
    }
  } catch (e) {
    // Network error — retry in 1 min
    console.log("[FlingBoss] Network error during check, retrying in 1 min");
    chrome.alarms.create("sessionCheck", { delayInMinutes: 1 });
  }
}

// Kill session — clear all Flingster data + reload tabs
async function killSession() {
  // Clear ALL flingster data (cookies + cache + fingerprint)
  try {
    await chrome.browsingData.remove(
      { origins: ["https://flingster.com"] },
      { cookies: true, cache: true, localStorage: true, indexedDB: true, serviceWorkers: true }
    );
  } catch (e) { console.log("[FlingBoss] browsingData error:", e); }

  // Clear extension storage
  await chrome.storage.local.remove(["flingboss_expiry", "flingboss_code", "flingboss_last_refresh"]);

  // Reload flingster tabs
  try {
    var tabs = await chrome.tabs.query({ url: ["https://flingster.com/*", "https://www.flingster.com/*"] });
    for (var i = 0; i < tabs.length; i++) {
      chrome.tabs.reload(tabs[i].id);
    }
  } catch (e) { /* ignore */ }
}

// Schedule first check (1 min after startup/install)
function scheduleNextCheck() {
  chrome.alarms.create("sessionCheck", { delayInMinutes: 1 });
}
