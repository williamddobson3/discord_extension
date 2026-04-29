const $ = (id) => document.getElementById(id);

const els = {
  searchList: $("search-list"),
  searchMeta: $("search-meta"),
  results: $("results"),
  empty: $("empty"),
  filterText: $("filter-text"),
  filterStatus: $("filter-status"),
  sort: $("sort"),
  exportCsv: $("export-csv"),
  exportJson: $("export-json"),
  dedupeServer: $("dedupe-server"),
  deleteSearch: $("delete-search"),
  openOptions: $("open-options"),
};

const state = {
  searches: [],
  currentSearchId: null,
  currentSearch: null,
  results: [],
};

function send(msg) {
  return chrome.runtime.sendMessage(msg);
}

async function loadSearches() {
  const res = await send({ type: "GET_RECENT_SEARCHES", limit: 100 });
  state.searches = res?.searches ?? [];
  renderSearchList();
}

function renderSearchList() {
  els.searchList.innerHTML = "";
  if (!state.searches.length) {
    const li = document.createElement("li");
    li.textContent = "No searches yet";
    li.style.color = "#9aa0b4";
    els.searchList.appendChild(li);
    return;
  }

  for (const s of state.searches) {
    const li = document.createElement("li");
    if (s.id === state.currentSearchId) li.classList.add("active");
    const k = document.createElement("div");
    k.className = "keyword";
    k.textContent = s.keyword;
    const m = document.createElement("div");
    m.className = "meta";
    m.textContent = `${s.totalInvitesFound ?? 0} invites · ${new Date(s.startedAt).toLocaleString()}`;
    li.appendChild(k);
    li.appendChild(m);
    li.addEventListener("click", () => loadSearch(s.id));
    els.searchList.appendChild(li);
  }
}

async function loadSearch(id) {
  state.currentSearchId = id;
  const res = await send({ type: "GET_SEARCH", id });
  state.currentSearch = res?.search ?? null;
  state.results = res?.results ?? [];
  await autoDedupeByServer();
  renderSearchList();
  renderMeta();
  renderResults();
}

function renderMeta() {
  const s = state.currentSearch;
  if (!s) {
    els.searchMeta.innerHTML = "";
    return;
  }
  const dur = s.completedAt ? `${Math.round((s.completedAt - s.startedAt) / 1000)}s` : "running…";
  els.searchMeta.innerHTML =
    `<strong>${escapeHtml(s.keyword)}</strong> — ` +
    `${s.totalInvitesFound ?? state.results.length} invites from ${s.totalUrlsFound ?? 0} pages · ` +
    `${new Date(s.startedAt).toLocaleString()} · ${dur}`;
}

function getFilteredResults() {
  let arr = state.results.filter((r) => r.status !== "expired");
  const q = els.filterText.value.trim().toLowerCase();
  if (q) {
    arr = arr.filter((r) =>
      (r.guildName || "").toLowerCase().includes(q) ||
      (r.keyword || "").toLowerCase().includes(q) ||
      (r.sourceDomain || "").toLowerCase().includes(q) ||
      (r.inviteUrl || "").toLowerCase().includes(q) ||
      (r.description || "").toLowerCase().includes(q)
    );
  }
  const st = els.filterStatus.value;
  if (st) arr = arr.filter((r) => r.status === st);

  const sort = els.sort.value;
  arr.sort((a, b) => {
    if (sort === "members") return (b.memberCount || 0) - (a.memberCount || 0);
    if (sort === "online") return (b.onlineCount || 0) - (a.onlineCount || 0);
    if (sort === "found") return (b.foundAt || 0) - (a.foundAt || 0);
    if (sort === "domain") return (a.sourceDomain || "").localeCompare(b.sourceDomain || "");
    return 0;
  });
  return arr;
}

function renderResults() {
  const arr = getFilteredResults();
  els.results.innerHTML = "";
  els.empty.hidden = arr.length > 0;

  for (const r of arr) {
    els.results.appendChild(renderCard(r));
  }
}

function renderCard(r) {
  const card = document.createElement("div");
  card.className = "card";

  const head = document.createElement("div");
  head.className = "card-head";

  const icon = document.createElement("div");
  icon.className = "icon";
  if (r.guildIcon) {
    const img = document.createElement("img");
    img.src = r.guildIcon;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    icon.appendChild(img);
  } else {
    icon.textContent = (r.guildName || r.code || "?").slice(0, 1).toUpperCase();
  }

  const titleWrap = document.createElement("div");
  titleWrap.style.flex = "1";
  titleWrap.style.minWidth = "0";

  const titleRow = document.createElement("div");
  titleRow.style.display = "flex";
  titleRow.style.alignItems = "center";
  titleRow.style.gap = "8px";

  const title = document.createElement("div");
  title.className = "title";
  title.textContent = r.guildName || r.code;

  const badge = document.createElement("span");
  badge.className = `badge ${r.status}`;
  badge.textContent = r.status;

  titleRow.appendChild(title);
  titleRow.appendChild(badge);

  const subtitle = document.createElement("div");
  subtitle.className = "subtitle";
  subtitle.textContent = r.inviteUrl;

  titleWrap.appendChild(titleRow);
  titleWrap.appendChild(subtitle);

  head.appendChild(icon);
  head.appendChild(titleWrap);
  card.appendChild(head);

  if (r.description) {
    const d = document.createElement("div");
    d.className = "desc";
    d.textContent = r.description;
    card.appendChild(d);
  }

  if (r.memberCount != null || r.onlineCount != null) {
    const stats = document.createElement("div");
    stats.className = "stats";
    if (r.memberCount != null) {
      const s1 = document.createElement("span");
      s1.textContent = `${r.memberCount.toLocaleString()} members`;
      stats.appendChild(s1);
    }
    if (r.onlineCount != null) {
      const s2 = document.createElement("span");
      s2.innerHTML = `<span class="dot"></span>${r.onlineCount.toLocaleString()} online`;
      stats.appendChild(s2);
    }
    card.appendChild(stats);
  }

  const src = document.createElement("div");
  src.className = "subtitle";
  src.textContent = `Found on ${r.sourceDomain}`;
  card.appendChild(src);

  const actions = document.createElement("div");
  actions.className = "actions";

  const open = document.createElement("a");
  open.href = r.inviteUrl;
  open.target = "_blank";
  open.rel = "noopener noreferrer";
  open.className = "primary";
  open.textContent = "Open invite";

  const copy = document.createElement("button");
  copy.textContent = "Copy";
  copy.addEventListener("click", () => navigator.clipboard.writeText(r.inviteUrl));

  const source = document.createElement("a");
  source.href = r.sourceUrl;
  source.target = "_blank";
  source.rel = "noopener noreferrer";
  source.textContent = "Source";
  source.style.background = "#2a2c36";
  source.style.color = "#e6e6ec";
  source.style.border = "1px solid #3a3d4a";

  const reval = document.createElement("button");
  reval.textContent = "Re-check";
  reval.addEventListener("click", async () => {
    reval.disabled = true;
    reval.textContent = "Checking…";
    const res = await send({ type: "REVALIDATE_INVITE", resultId: r.id, code: r.code });
    if (res?.ok) {
      const idx = state.results.findIndex((x) => x.id === r.id);
      if (idx >= 0) {
        state.results[idx] = { ...state.results[idx], ...(res.result || {}), status: res.result.status };
      }
      await loadSearch(state.currentSearchId);
    }
  });

  const del = document.createElement("button");
  del.textContent = "Delete";
  del.className = "danger-btn";
  del.title = "Remove this invite from results";
  del.addEventListener("click", async () => {
    if (!confirm(`Delete invite ${r.inviteUrl}?`)) return;
    del.disabled = true;
    const res = await send({ type: "DELETE_RESULT", id: r.id });
    if (res?.ok) {
      state.results = state.results.filter((x) => x.id !== r.id);
      renderResults();
    } else {
      del.disabled = false;
    }
  });

  actions.appendChild(open);
  actions.appendChild(copy);
  actions.appendChild(source);
  actions.appendChild(reval);
  actions.appendChild(del);
  card.appendChild(actions);

  return card;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function downloadFile(name, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function exportCsv() {
  const arr = getFilteredResults();
  const headers = [
    "keyword", "inviteUrl", "guildName", "memberCount", "onlineCount",
    "status", "sourceDomain", "sourceUrl", "foundAt",
  ];
  const rows = [headers.join(",")];
  for (const r of arr) {
    rows.push(headers.map((h) => csvCell(r[h])).join(","));
  }
  downloadFile(`discord-finder-${state.currentSearch?.keyword || "results"}.csv`,
    rows.join("\n"), "text/csv");
}

function csvCell(v) {
  if (v == null) return "";
  const s = String(v).replace(/"/g, '""');
  return /[",\n]/.test(s) ? `"${s}"` : s;
}

function exportJson() {
  const arr = getFilteredResults();
  downloadFile(`discord-finder-${state.currentSearch?.keyword || "results"}.json`,
    JSON.stringify({ search: state.currentSearch, results: arr }, null, 2),
    "application/json");
}

function pickBest(group) {
  return [...group].sort((a, b) => {
    const aActive = a.status === "active" ? 1 : 0;
    const bActive = b.status === "active" ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    const am = a.memberCount || 0;
    const bm = b.memberCount || 0;
    if (am !== bm) return bm - am;
    return (a.foundAt || 0) - (b.foundAt || 0);
  })[0];
}

function findServerDuplicates() {
  const groups = new Map();
  for (const r of state.results) {
    if (!r.guildId) continue;
    if (!groups.has(r.guildId)) groups.set(r.guildId, []);
    groups.get(r.guildId).push(r);
  }
  const toDelete = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const keep = pickBest(group);
    for (const r of group) if (r.id !== keep.id) toDelete.push(r);
  }
  return toDelete;
}

let autoDedupeRunning = false;
async function autoDedupeByServer() {
  if (autoDedupeRunning) return false;
  const toDelete = findServerDuplicates();
  if (!toDelete.length) return false;
  autoDedupeRunning = true;
  try {
    for (const r of toDelete) {
      await send({ type: "DELETE_RESULT", id: r.id });
    }
    const removedIds = new Set(toDelete.map((r) => r.id));
    state.results = state.results.filter((r) => !removedIds.has(r.id));
    return true;
  } finally {
    autoDedupeRunning = false;
  }
}

async function dedupeByServer() {
  const removed = await autoDedupeByServer();
  if (removed) renderResults();
  else alert("No duplicate servers found.");
}

els.dedupeServer.addEventListener("click", dedupeByServer);
els.filterText.addEventListener("input", renderResults);
els.filterStatus.addEventListener("change", renderResults);
els.sort.addEventListener("change", renderResults);
els.exportCsv.addEventListener("click", exportCsv);
els.exportJson.addEventListener("click", exportJson);
els.deleteSearch.addEventListener("click", async () => {
  if (!state.currentSearchId) return;
  if (!confirm("Delete this search and all its results?")) return;
  await send({ type: "DELETE_SEARCH", id: state.currentSearchId });
  state.currentSearchId = null;
  state.currentSearch = null;
  state.results = [];
  await loadSearches();
  renderMeta();
  renderResults();
});
els.openOptions.addEventListener("click", () => chrome.runtime.openOptionsPage());

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "STATUS_UPDATE" && msg.state?.searchId === state.currentSearchId) {
    loadSearch(state.currentSearchId);
  }
  if (msg?.type === "SEARCH_COMPLETE") {
    loadSearches();
    if (msg.searchId === state.currentSearchId) loadSearch(state.currentSearchId);
  }
});

(async function init() {
  await loadSearches();
  const params = new URLSearchParams(location.search);
  const want = params.get("search");
  if (want) {
    await loadSearch(want);
  } else if (state.searches.length) {
    await loadSearch(state.searches[0].id);
  }
})();
