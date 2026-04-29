const $ = (id) => document.getElementById(id);

const els = {
  keyword: $("keyword"),
  pages: $("pages"),
  validate: $("validate"),
  deep: $("deep"),
  start: $("start"),
  stop: $("stop"),
  status: $("status"),
  statusText: $("status-text"),
  statusCounts: $("status-counts"),
  progress: $("progress"),
  liveList: $("live-list"),
  liveCount: $("live-count"),
  recentList: $("recent-list"),
  openDashboard: $("open-dashboard"),
};

const state = { currentSearchId: null, results: [] };

function send(msg) {
  return chrome.runtime.sendMessage(msg);
}

async function refreshStatus() {
  const res = await send({ type: "GET_STATUS" });
  if (!res) return;
  applyStatus(res);
}

function applyStatus(s) {
  const running = s?.running;
  els.start.hidden = !!running;
  els.stop.hidden = !running;
  els.status.hidden = !s || (!running && !s.lastCompletedAt);

  if (!s) return;

  if (running) {
    els.statusText.textContent = s.phase || "Working…";
    const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
    els.progress.value = pct;
    els.statusCounts.textContent =
      `${s.invitesFound ?? 0} invites · ${s.done ?? 0}/${s.total ?? 0}`;
    els.statusText.style.color = s.captchaPaused ? "#faa61a" : "";
  } else if (s.lastCompletedAt) {
    els.statusText.textContent = "Done";
    els.progress.value = 100;
    els.statusCounts.textContent = `${s.invitesFound ?? 0} invites found`;
  }

  if (s.searchId && s.searchId !== state.currentSearchId) {
    state.currentSearchId = s.searchId;
    loadLiveResults();
  } else if (s.searchId && (running || s.lastCompletedAt)) {
    loadLiveResults();
  }
}

async function loadLiveResults() {
  if (!state.currentSearchId) return;
  const res = await send({ type: "GET_SEARCH", id: state.currentSearchId });
  state.results = res?.results ?? [];
  renderLive();
}

function renderLive() {
  const visible = state.results.filter((r) => r.status !== "expired");
  const byGuild = new Map();
  const ungrouped = [];
  for (const r of visible) {
    if (!r.guildId) { ungrouped.push(r); continue; }
    const cur = byGuild.get(r.guildId);
    if (!cur || pickBetter(r, cur)) byGuild.set(r.guildId, r);
  }
  const list = [...byGuild.values(), ...ungrouped];
  list.sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0));

  els.liveCount.textContent = String(list.length);
  els.liveList.innerHTML = "";
  for (const r of list.slice(0, 50)) {
    els.liveList.appendChild(renderCard(r));
  }
}

function pickBetter(a, b) {
  const aActive = a.status === "active" ? 1 : 0;
  const bActive = b.status === "active" ? 1 : 0;
  if (aActive !== bActive) return aActive > bActive;
  return (a.memberCount || 0) > (b.memberCount || 0);
}

function renderCard(r) {
  const el = document.createElement("div");
  el.className = "live-card";

  const icon = document.createElement("div");
  icon.className = "icon";
  if (r.guildIcon) {
    const img = document.createElement("img");
    img.src = r.guildIcon;
    img.referrerPolicy = "no-referrer";
    icon.appendChild(img);
  } else {
    icon.textContent = (r.guildName || r.code || "?").slice(0, 1).toUpperCase();
  }

  const body = document.createElement("div");
  body.className = "body";

  const title = document.createElement("div");
  title.className = "title";
  title.textContent = r.guildName || r.code;

  const meta = document.createElement("div");
  meta.className = "meta";
  const parts = [];
  if (r.memberCount != null) parts.push(`${r.memberCount.toLocaleString()} members`);
  if (r.onlineCount != null) parts.push(`${r.onlineCount.toLocaleString()} online`);
  if (!parts.length) parts.push(r.status);
  meta.textContent = parts.join(" · ");

  const link = document.createElement("a");
  link.href = r.inviteUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = r.inviteUrl;

  body.appendChild(title);
  body.appendChild(meta);
  body.appendChild(link);

  el.appendChild(icon);
  el.appendChild(body);
  return el;
}

async function loadRecent() {
  const res = await send({ type: "GET_RECENT_SEARCHES", limit: 8 });
  const list = res?.searches ?? [];
  els.recentList.innerHTML = "";

  if (!list.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No searches yet";
    els.recentList.appendChild(li);
    return;
  }

  for (const s of list) {
    const li = document.createElement("li");
    li.title = "Open in dashboard";
    const left = document.createElement("span");
    left.textContent = s.keyword;
    const right = document.createElement("span");
    right.className = "meta";
    right.textContent = `${s.totalInvitesFound ?? 0} · ${new Date(s.startedAt).toLocaleDateString()}`;
    li.appendChild(left);
    li.appendChild(right);
    li.addEventListener("click", () => openDashboard(s.id));
    els.recentList.appendChild(li);
  }
}

function openDashboard(searchId) {
  const url = chrome.runtime.getURL("dashboard/dashboard.html") +
    (searchId ? `?search=${encodeURIComponent(searchId)}` : "");
  chrome.tabs.create({ url });
}

els.start.addEventListener("click", async () => {
  const keyword = els.keyword.value.trim();
  if (!keyword) { els.keyword.focus(); return; }
  const maxPages = parseInt(els.pages.value, 10) || 10;
  const validate = els.validate.checked;
  const deepSearch = els.deep.checked;

  els.start.disabled = true;
  const res = await send({ type: "START_SEARCH", keyword, maxPages, validate, deepSearch });
  els.start.disabled = false;

  if (res?.ok) {
    state.currentSearchId = res.searchId;
    state.results = [];
    renderLive();
    await refreshStatus();
  } else {
    els.statusText.textContent = res?.error || "Failed to start";
    els.status.hidden = false;
  }
});

els.stop.addEventListener("click", async () => {
  await send({ type: "STOP_SEARCH" });
  await refreshStatus();
});

els.openDashboard.addEventListener("click", () => openDashboard(state.currentSearchId));

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "STATUS_UPDATE") applyStatus(msg.state);
  if (msg?.type === "SEARCH_COMPLETE") {
    refreshStatus();
    loadRecent();
    loadLiveResults();
  }
});

(async function init() {
  await refreshStatus();
  await loadRecent();
  if (state.currentSearchId) await loadLiveResults();
})();
