/**
 * FlingBoss Extension Popup
 * User enters secret code → checks API → sets session cookie → opens Flingster
 */

var API_BASE = "https://flingboss.in";

var COOKIE_NAME = "Member";
var COOKIE_DOMAIN = ".flingster.com";
var FLINGSTER_URL = "https://flingster.com";

// DOM refs
var codeInput = document.getElementById("codeInput");
var rememberCode = document.getElementById("rememberCode");
var accessBtn = document.getElementById("accessBtn");
var launchBtn = document.getElementById("launchBtn");
var retryBtn = document.getElementById("retryBtn");
var clearBtn = document.getElementById("clearBtn");
var clearBtn2 = document.getElementById("clearBtn2");
var statusPill = document.getElementById("statusPill");
var statusText = document.getElementById("statusText");
var messageEl = document.getElementById("message");
var slotTimeEl = document.getElementById("slotTime");
var expiresAtEl = document.getElementById("expiresAt");
var waitCard = document.getElementById("waitCard");
var prepCard = document.getElementById("prepCard");
var prepText = document.getElementById("prepText");
var waitStart = document.getElementById("waitStart");
var waitDate = document.getElementById("waitDate");
var endedCard = document.getElementById("endedCard");
var endedText = document.getElementById("endedText");

var codeSection = document.getElementById("codeSection");
var loadingSection = document.getElementById("loadingSection");
var activeSection = document.getElementById("activeSection");
var waitingSection = document.getElementById("waitingSection");

var sessionData = null;
var currentCode = null;

// Init
document.addEventListener("DOMContentLoaded", async function() {
  // Always check with server if saved code exists (authoritative time check)
  var stored = await chrome.storage.local.get(["flingboss_code"]);
  if (stored.flingboss_code) {
    codeInput.value = stored.flingboss_code;
    rememberCode.checked = true;
    currentCode = stored.flingboss_code;
    checkAccess(stored.flingboss_code);
    return;
  }

  // No saved code means no session: the slot ended (or was cleared). A Member
  // cookie may still be there — Flingster sets its own — so it proves nothing.
  showSection("code");
});

// Events
accessBtn.addEventListener("click", function() {
  var code = codeInput.value.trim().toUpperCase();
  if (code.length < 4) { showMessage("error", "Enter your VIP code."); return; }
  currentCode = code;
  checkAccess(code);
});

codeInput.addEventListener("keydown", function(e) { if (e.key === "Enter") accessBtn.click(); });
codeInput.addEventListener("input", function() { codeInput.value = codeInput.value.toUpperCase(); });
launchBtn.addEventListener("click", handleLaunch);
retryBtn.addEventListener("click", function() { checkAccess(currentCode); });
clearBtn.addEventListener("click", handleClear);
clearBtn2.addEventListener("click", handleClear);

// Check access
async function checkAccess(code) {
  showSection("loading");
  clearMessage();

  try {
    var res = await fetch(API_BASE + "/api/session/access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code }),
    });
    var data = await res.json();

    if (data.status === "active") {
      sessionData = data;
      if (rememberCode.checked) await chrome.storage.local.set({ flingboss_code: code });
      showActiveSession(data);
    } else if (data.status === "waiting" || data.status === "pending") {
      if (rememberCode.checked) await chrome.storage.local.set({ flingboss_code: code });
      showWaiting(data);
    } else if (data.status === "expired") {
      await chrome.storage.local.remove(["flingboss_code", "flingboss_expiry"]);
      showSection("code");
      codeInput.value = ""; // that code is used up
      endedText.textContent = data.message || "This slot has ended.";
      endedCard.hidden = false;
      setStatus("expired", "Expired");
    } else {
      showSection("code");
      showMessage("error", data.message || "Invalid code.");
      setStatus("idle", "Idle");
    }
  } catch (err) {
    showSection("code");
    showMessage("error", "Network error.");
    setStatus("idle", "Offline");
  }
}

// Launch — set cookie and open flingster
async function handleLaunch() {
  if (!sessionData) return;
  launchBtn.disabled = true;
  launchBtn.textContent = "Opening…";

  try {
    // Set cookie WITH expirationDate (slot end time) — browser auto-deletes when expired
    var expirationDate = new Date(sessionData.expiresAt).getTime() / 1000;
    await chrome.cookies.set({
      url: FLINGSTER_URL,
      domain: COOKIE_DOMAIN,
      name: COOKIE_NAME,
      value: sessionData.cookie,
      path: "/",
      secure: true,
      sameSite: "no_restriction",
      expirationDate: expirationDate,
    });

    // Save expiry + code for background script to handle session kill
    await chrome.storage.local.set({ flingboss_expiry: sessionData.expiresAt, flingboss_code: currentCode });
    await chrome.storage.local.remove("flingboss_last_refresh");

    // Start background polling alarm
    chrome.alarms.create("sessionCheck", { delayInMinutes: 1 });

    showMessage("success", "Done! Opening Flingster...");
    var tab = await chrome.tabs.create({ url: FLINGSTER_URL });
    
    // Re-set cookie with expiry after page loads (Flingster overwrites without expiry)
    setTimeout(async function() {
      try {
        await chrome.cookies.set({
          url: FLINGSTER_URL,
          domain: COOKIE_DOMAIN,
          name: COOKIE_NAME,
          value: sessionData.cookie,
          path: "/",
          secure: true,
          sameSite: "no_restriction",
          expirationDate: expirationDate,
        });
      } catch(e) {}
    }, 3000);
  } catch (err) {
    showMessage("error", "Cookie set failed: " + err.message);
  }

  launchBtn.disabled = false;
  launchBtn.textContent = "Open Website";
}

// Clear
async function handleClear() {
  sessionData = null;
  currentCode = null;
  codeInput.value = "";
  await chrome.storage.local.remove(["flingboss_code", "flingboss_expiry", "flingboss_last_refresh"]);
  try {
    await chrome.cookies.remove({ url: FLINGSTER_URL, name: COOKIE_NAME });
    await chrome.cookies.remove({ url: "https://www.flingster.com", name: COOKIE_NAME });
  } catch (e) { /* ignore */ }
  // Clear all Flingster site data (same as session end)
  try {
    await chrome.browsingData.remove(
      { origins: ["https://flingster.com"] },
      { cookies: true, cache: true, localStorage: true, indexedDB: true, serviceWorkers: true }
    );
  } catch (e) { /* ignore if permission not available */ }
  // Reload all Flingster tabs
  try {
    var tabs = await chrome.tabs.query({ url: "*://*.flingster.com/*" });
    for (var t of tabs) { chrome.tabs.reload(t.id); }
  } catch (e) { /* ignore */ }
  clearMessage();
  setStatus("idle", "Idle");
  showSection("code");
}

// Helpers
function showActiveSession(data) {
  slotTimeEl.textContent = data.slotTime || "—";
  var exp = new Date(data.expiresAt);
  expiresAtEl.textContent = exp.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
  setStatus("active", "Active");
  showSection("active");
}

// Waiting for the slot to start (big start time), or for the account to be ready
function showWaiting(data) {
  var start = data.startsAt ? formatTime(data.startsAt) : "";
  // No start time: the slot has started but the account isn't ready yet
  prepCard.hidden = !!start;
  waitCard.hidden = !start;
  if (start) {
    waitStart.textContent = start;
    waitDate.textContent = dayLabel(data.date);
    setStatus("waiting", "Waiting");
  } else {
    prepText.textContent = data.message || "Please wait…";
    setStatus("waiting", "Preparing");
  }
  showSection("waiting");
}

// "21:00:00" → "9:00 PM" (23:59 is the end of the day)
function formatTime(time) {
  var parts = time.split(":");
  var h = parseInt(parts[0], 10), m = parseInt(parts[1] || "0", 10);
  if (h === 23 && m === 59) return "12:00 AM";
  var h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ":" + String(m).padStart(2, "0") + " " + (h >= 12 ? "PM" : "AM");
}

// Booking date (IST) → "Today", "Tomorrow" or "Fri, 31 Oct"
function dayLabel(date) {
  if (!date) return "Today";
  var istToday = new Date(Date.now() + 5.5 * 3600 * 1000);
  var today = istToday.toISOString().slice(0, 10);
  istToday.setUTCDate(istToday.getUTCDate() + 1);
  if (date === today) return "Today";
  if (date === istToday.toISOString().slice(0, 10)) return "Tomorrow";
  return new Date(date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
}

function showSection(name) {
  endedCard.hidden = true;
  codeSection.classList.remove("visible");
  loadingSection.classList.remove("visible");
  activeSection.classList.remove("visible");
  waitingSection.classList.remove("visible");
  if (name === "code") codeSection.classList.add("visible");
  if (name === "loading") loadingSection.classList.add("visible");
  if (name === "active") activeSection.classList.add("visible");
  if (name === "waiting") waitingSection.classList.add("visible");
}

function setStatus(type, label) {
  statusPill.className = "status-pill" + (type === "active" || type === "waiting" || type === "expired" ? " " + type : "");
  statusText.textContent = label;
}

function showMessage(type, text) {
  messageEl.className = "message " + type;
  messageEl.textContent = text;
}

function clearMessage() {
  messageEl.className = "message";
  messageEl.textContent = "";
}
