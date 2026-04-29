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
  recentList: $("recent-list"),
  openDashboard: $("open-dashboard"),
};

function send(msg) {
  return chrome.runtime.sendMessage(msg);
}

async function refreshStatus() {
  const res = await send({ type: "GET_STATUS" });
  if (!res) return;
  applyStatus(res);
}

function applyStatus(state) {
  const running = state?.running;
  els.start.hidden = !!running;
  els.stop.hidden = !running;
  els.status.hidden = !state || (!running && !state.lastCompletedAt);

  if (!state) return;

  if (running) {
    els.statusText.textContent = state.phase || "Working…";
    const pct = state.total ? Math.round((state.done / state.total) * 100) : 0;
    els.progress.value = pct;
    els.statusCounts.textContent =
      `${state.invitesFound ?? 0} invites · ${state.done ?? 0}/${state.total ?? 0}`;
  } else if (state.lastCompletedAt) {
    els.statusText.textContent = "Done";
    els.progress.value = 100;
    els.statusCounts.textContent = `${state.invitesFound ?? 0} invites found`;
  }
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
    const when = new Date(s.startedAt).toLocaleDateString();
    right.textContent = `${s.totalInvitesFound ?? 0} · ${when}`;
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
  if (!keyword) {
    els.keyword.focus();
    return;
  }
  const maxPages = parseInt(els.pages.value, 10) || 10;
  const validate = els.validate.checked;
  const deepSearch = els.deep.checked;

  els.start.disabled = true;
  const res = await send({
    type: "START_SEARCH",
    keyword,
    maxPages,
    validate,
    deepSearch,
  });
  els.start.disabled = false;

  if (res?.ok) {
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

els.openDashboard.addEventListener("click", () => openDashboard());

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "STATUS_UPDATE") applyStatus(msg.state);
  if (msg?.type === "SEARCH_COMPLETE") {
    refreshStatus();
    loadRecent();
  }
});

(async function init() {
  await refreshStatus();
  await loadRecent();
})();
