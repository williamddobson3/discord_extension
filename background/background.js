import {
  putSearch, getSearch, listSearches, deleteSearch,
  putResult, updateResult, deleteResult, listResults, hasInviteInSearch,
  getSettings, setSettings,
} from "./storage.js";
import { extractInviteCodes, normalizeInvite, shouldSkipUrl, domainOf } from "./extractor.js";
import { validateInvite, RateLimitedQueue, sleep } from "./validator.js";
import { googleSearchUrls } from "./google_search.js";
import { fetchPageText } from "./page_fetcher.js";
import { expandQueries, DEFAULT_PREFIXES, DEFAULT_SITES } from "./query_builder.js";

const state = {
  running: false,
  searchId: null,
  keyword: null,
  phase: "Idle",
  done: 0,
  total: 0,
  invitesFound: 0,
  abortController: null,
  lastCompletedAt: null,
  captchaPaused: false,
};

function rand(min, max) {
  return min + Math.floor(Math.random() * (max - min));
}

function broadcast() {
  const snapshot = snapshotState();
  chrome.runtime.sendMessage({ type: "STATUS_UPDATE", state: snapshot }).catch(() => {});
}

function snapshotState() {
  return {
    running: state.running,
    searchId: state.searchId,
    keyword: state.keyword,
    phase: state.phase,
    done: state.done,
    total: state.total,
    invitesFound: state.invitesFound,
    lastCompletedAt: state.lastCompletedAt,
    captchaPaused: state.captchaPaused,
  };
}

function setPhase(phase) {
  state.phase = phase;
  broadcast();
}

async function startSearch({ keyword, maxPages, validate, deepSearch }) {
  if (state.running) return { ok: false, error: "A search is already running" };
  if (!keyword?.trim()) return { ok: false, error: "Keyword required" };

  const settings = await getSettings();
  const id = crypto.randomUUID();
  const now = Date.now();
  const useDeep = deepSearch ?? settings.deepSearch;

  const search = {
    id,
    keyword: keyword.trim(),
    startedAt: now,
    completedAt: null,
    pagesScanned: 0,
    totalUrlsFound: 0,
    totalInvitesFound: 0,
    maxPages,
    validate,
    deepSearch: useDeep,
  };
  await putSearch(search);

  state.running = true;
  state.searchId = id;
  state.keyword = search.keyword;
  state.phase = "Starting…";
  state.done = 0;
  state.total = 0;
  state.invitesFound = 0;
  state.lastCompletedAt = null;
  state.abortController = new AbortController();
  broadcast();

  runSearch(search, settings).catch((e) => {
    console.error("[search] failed", e);
  });

  return { ok: true, searchId: id };
}

async function runSearch(search, settings) {
  const signal = state.abortController.signal;
  try {
    let queries;
    let perQueryPages;
    if (search.deepSearch) {
      queries = expandQueries(search.keyword, {
        prefixes: settings.searchPrefixes || DEFAULT_PREFIXES,
        sites: settings.searchSites || DEFAULT_SITES,
      });
      const DEEP_MAX_PAGES = 5;
      perQueryPages = Math.max(1, Math.min(DEEP_MAX_PAGES, settings.deepPagesPerQuery || DEEP_MAX_PAGES));
    } else {
      queries = [search.keyword];
      perQueryPages = search.maxPages;
    }

    const allUrls = new Set();
    for (let qi = 0; qi < queries.length; qi++) {
      if (signal.aborted) break;
      const q = queries[qi];
      setPhase(`Google query ${qi + 1}/${queries.length}: ${q}`);
      try {
        const urls = await googleSearchUrls({
          keyword: q,
          maxPages: perQueryPages,
          signal,
          onProgress: ({ phase }) => setPhase(`Q${qi + 1}/${queries.length} · ${phase}`),
          onCaptcha: ({ detected, solved }) => {
            if (detected) {
              state.captchaPaused = true;
              setPhase("⚠ CAPTCHA detected — solve it in the opened tab to resume");
            } else {
              state.captchaPaused = false;
              if (solved) setPhase(`Q${qi + 1}/${queries.length} · resuming after CAPTCHA`);
            }
          },
        });
        for (const u of urls) allUrls.add(u);
      } catch (e) {
        console.warn("[google] query failed", q, e);
      }
    }

    const filtered = [...allUrls].filter((u) => !shouldSkipUrl(u, settings.domainBlacklist));
    search.pagesScanned = perQueryPages * queries.length;
    search.totalUrlsFound = filtered.length;
    await putSearch(search);

    state.total = filtered.length;
    state.done = 0;
    setPhase(`Scanning ${filtered.length} pages…`);

    const validateQueue = new RateLimitedQueue({ minDelayMs: settings.requestDelayMs ?? 800 });
    const seenCodes = new Set();
    const validationPromises = [];

    const concurrency = 2;
    let cursor = 0;

    async function worker() {
      while (!signal.aborted) {
        const i = cursor++;
        if (i >= filtered.length) return;
        const pageUrl = filtered[i];
        await sleep(rand(600, 1600));
        try {
          const r = await fetchPageText(pageUrl);
          if (r.ok && r.text) {
            const codes = extractInviteCodes(r.text);
            for (const code of codes) {
              if (seenCodes.has(code)) continue;
              seenCodes.add(code);

              const inviteUrl = normalizeInvite(code);
              const already = await hasInviteInSearch(search.id, inviteUrl);
              if (already) continue;

              const result = {
                id: crypto.randomUUID(),
                searchId: search.id,
                keyword: search.keyword,
                code,
                inviteUrl,
                normalizedInviteUrl: inviteUrl,
                sourceUrl: pageUrl,
                sourceDomain: domainOf(pageUrl),
                status: search.validate ? "pending" : "detected",
                foundAt: Date.now(),
                guildName: null,
                guildIcon: null,
                description: null,
                memberCount: null,
                onlineCount: null,
                channelName: null,
                expiresAt: null,
                notes: "",
              };
              const ins = await putResult(result);
              if (ins.inserted) {
                state.invitesFound++;
                broadcast();
                if (search.validate) {
                  validationPromises.push(validateAndStore(result.id, code, validateQueue));
                }
              }
            }
          }
        } catch (e) {
          console.warn("[scan] failed", pageUrl, e);
        } finally {
          state.done++;
          broadcast();
        }
      }
    }

    const workers = Array.from({ length: concurrency }, () => worker());
    await Promise.all(workers);

    if (validationPromises.length) {
      setPhase(`Validating ${validationPromises.length} invites…`);
      await Promise.all(validationPromises);
    }

    search.completedAt = Date.now();
    search.totalInvitesFound = state.invitesFound;
    await putSearch(search);

    state.lastCompletedAt = search.completedAt;
    state.phase = signal.aborted ? "Stopped" : "Done";
  } catch (e) {
    console.error("[search] error", e);
    state.phase = "Error: " + (e?.message || e);
  } finally {
    state.running = false;
    state.abortController = null;
    broadcast();
    chrome.runtime.sendMessage({ type: "SEARCH_COMPLETE", searchId: search.id }).catch(() => {});
  }
}

async function validateAndStore(resultId, code, queue) {
  const res = await queue.enqueue(() => validateInvite(code));

  if (res.status === "rate_limited") {
    await sleep((res.retryAfter || 1) * 1000);
    return validateAndStore(resultId, code, queue);
  }

  await updateResult(resultId, {
    status: res.status,
    guildName: res.guildName ?? null,
    guildId: res.guildId ?? null,
    guildIcon: res.guildIcon ?? null,
    description: res.description ?? null,
    memberCount: res.memberCount ?? null,
    onlineCount: res.onlineCount ?? null,
    channelName: res.channelName ?? null,
    expiresAt: res.expiresAt ?? null,
  });
}

function stopSearch() {
  if (!state.running) return { ok: false };
  state.abortController?.abort();
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg?.type) {
        case "START_SEARCH":
          sendResponse(await startSearch(msg));
          break;
        case "STOP_SEARCH":
          sendResponse(stopSearch());
          break;
        case "GET_STATUS":
          sendResponse(snapshotState());
          break;
        case "GET_RECENT_SEARCHES":
          sendResponse({ searches: await listSearches({ limit: msg.limit ?? 20 }) });
          break;
        case "GET_SEARCH":
          sendResponse({
            search: await getSearch(msg.id),
            results: await listResults(msg.id),
          });
          break;
        case "DELETE_SEARCH":
          await deleteSearch(msg.id);
          sendResponse({ ok: true });
          break;
        case "DELETE_RESULT":
          await deleteResult(msg.id);
          sendResponse({ ok: true });
          break;
        case "GET_SETTINGS":
          sendResponse(await getSettings());
          break;
        case "SET_SETTINGS":
          sendResponse(await setSettings(msg.patch || {}));
          break;
        case "REVALIDATE_INVITE": {
          const result = await validateInvite(msg.code);
          if (result.status !== "rate_limited") {
            await updateResult(msg.resultId, {
              status: result.status,
              guildName: result.guildName ?? null,
              guildId: result.guildId ?? null,
              guildIcon: result.guildIcon ?? null,
              description: result.description ?? null,
              memberCount: result.memberCount ?? null,
              onlineCount: result.onlineCount ?? null,
              channelName: result.channelName ?? null,
              expiresAt: result.expiresAt ?? null,
            });
          }
          sendResponse({ ok: true, result });
          break;
        }
        default:
          sendResponse({ ok: false, error: "unknown message" });
      }
    } catch (e) {
      console.error("[bg] message error", e);
      sendResponse({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("Discord Community Finder installed");
});

chrome.sidePanel
  ?.setPanelBehavior({ openPanelOnActionClick: true })
  .catch((e) => console.warn("sidePanel.setPanelBehavior failed", e));
