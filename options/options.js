const $ = (id) => document.getElementById(id);

const DEFAULT_PREFIXES = [
  "discord.gg",
  "discord.com/servers",
  "disboard.org",
  "server-discord.com",
  "discordservers.com",
  "discord community",
  "discord channel",
  "discord server",
];

const DEFAULT_SITES = ["", "youtube.com", "reddit.com", "medium.com", "x.com", "github.com"];

async function load() {
  const settings = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });
  $("maxPages").value = settings.maxPages;
  $("validate").checked = !!settings.validate;
  $("requestDelayMs").value = settings.requestDelayMs;
  $("domainBlacklist").value = (settings.domainBlacklist || []).join("\n");
  $("exportFormat").value = settings.exportFormat;
  $("deepSearch").checked = !!settings.deepSearch;
  $("deepPagesPerQuery").value = settings.deepPagesPerQuery ?? 2;
  $("searchPrefixes").value = (settings.searchPrefixes || DEFAULT_PREFIXES).join("\n");
  $("searchSites").value = (settings.searchSites || DEFAULT_SITES)
    .map((s) => (s === "" ? "" : s))
    .join("\n");
}

function parseSites(text) {
  return text.split("\n").map((s) => s.trim());
}

async function save() {
  const patch = {
    maxPages: clamp(parseInt($("maxPages").value, 10) || 10, 1, 10),
    validate: $("validate").checked,
    requestDelayMs: clamp(parseInt($("requestDelayMs").value, 10) || 800, 200, 5000),
    domainBlacklist: $("domainBlacklist").value
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    exportFormat: $("exportFormat").value,
    deepSearch: $("deepSearch").checked,
    deepPagesPerQuery: clamp(parseInt($("deepPagesPerQuery").value, 10) || 2, 1, 5),
    searchPrefixes: $("searchPrefixes").value
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    searchSites: parseSites($("searchSites").value),
  };
  await chrome.runtime.sendMessage({ type: "SET_SETTINGS", patch });
  const saved = $("saved");
  saved.hidden = false;
  setTimeout(() => (saved.hidden = true), 1500);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

$("save").addEventListener("click", save);
load();
