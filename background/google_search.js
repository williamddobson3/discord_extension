import { sleep } from "./validator.js";

const PAGE_DELAY_MIN = 2500;
const PAGE_DELAY_MAX = 6000;
const QUERY_DELAY_MIN = 4000;
const QUERY_DELAY_MAX = 9000;
const CAPTCHA_POLL_MS = 1500;
const CAPTCHA_TIMEOUT_MS = 10 * 60 * 1000;

function jitter(min, max) {
  return min + Math.floor(Math.random() * (max - min));
}

export async function googleSearchUrls({ keyword, maxPages = 10, onProgress, onCaptcha, signal }) {
  const all = new Set();

  for (let page = 0; page < maxPages; page++) {
    if (signal?.aborted) break;
    const start = page * 10;
    const url = `https://www.google.com/search?q=${encodeURIComponent(keyword)}&start=${start}&hl=en`;

    onProgress?.({ phase: `Searching Google page ${page + 1}/${maxPages}` });

    let urls = [];
    try {
      urls = await fetchGoogleResultUrls(url, { onCaptcha, signal });
    } catch (e) {
      console.warn("[google] page failed", page + 1, e);
    }

    for (const u of urls) all.add(u);

    if (signal?.aborted) break;
    if (page < maxPages - 1) await sleep(jitter(PAGE_DELAY_MIN, PAGE_DELAY_MAX));
  }

  if (!signal?.aborted) await sleep(jitter(QUERY_DELAY_MIN, QUERY_DELAY_MAX));

  return [...all];
}

async function fetchGoogleResultUrls(searchUrl, { onCaptcha, signal }) {
  const tab = await chrome.tabs.create({ url: searchUrl, active: false });
  let closed = false;
  const closeTab = async () => {
    if (closed) return;
    closed = true;
    try { await chrome.tabs.remove(tab.id); } catch {}
  };

  try {
    await waitForTabComplete(tab.id);
    if (signal?.aborted) return [];
    await humanDwell();

    let attempt = 0;
    while (true) {
      if (signal?.aborted) return [];
      let scriptResult;
      try {
        const [r] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: extractGoogleLinks,
        });
        scriptResult = r?.result;
      } catch (e) {
        console.warn("[google] script failed", e);
        return [];
      }

      if (scriptResult?.captcha) {
        onCaptcha?.({ detected: true });
        try { await chrome.tabs.update(tab.id, { active: true }); } catch {}
        try {
          const w = await chrome.windows.get(tab.windowId);
          if (w) await chrome.windows.update(tab.windowId, { focused: true });
        } catch {}

        const solved = await waitForCaptchaSolved(tab.id, signal);
        onCaptcha?.({ detected: false, solved });
        if (!solved) return [];

        try { await chrome.tabs.update(tab.id, { active: false }); } catch {}
        await humanDwell();
        attempt++;
        if (attempt > 3) return [];
        continue;
      }

      return Array.isArray(scriptResult?.urls) ? scriptResult.urls : [];
    }
  } finally {
    await closeTab();
  }
}

function humanDwell() {
  return sleep(jitter(1200, 2800));
}

function waitForTabComplete(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === "complete") finish();
    };
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => {
      if (t?.status === "complete") finish();
    }).catch(finish);
    setTimeout(finish, timeoutMs);
  });
}

async function waitForCaptchaSolved(tabId, signal) {
  const start = Date.now();
  while (Date.now() - start < CAPTCHA_TIMEOUT_MS) {
    if (signal?.aborted) return false;
    await sleep(CAPTCHA_POLL_MS);
    let tab;
    try { tab = await chrome.tabs.get(tabId); } catch { return false; }
    if (!tab) return false;
    if (tab.status !== "complete") continue;
    const url = tab.url || "";
    if (url.includes("/sorry/") || url.includes("/recaptcha/")) continue;

    try {
      const [r] = await chrome.scripting.executeScript({
        target: { tabId },
        func: extractGoogleLinks,
      });
      if (!r?.result?.captcha) return true;
    } catch {}
  }
  return false;
}

function extractGoogleLinks() {
  const href = location.href || "";
  const html = document.documentElement?.innerHTML || "";
  const bodyText = document.body?.innerText || "";

  const captchaSignals = [
    href.includes("/sorry/"),
    href.includes("/recaptcha/"),
    !!document.querySelector("form#captcha-form"),
    !!document.querySelector('form[action*="/sorry/"]'),
    !!document.querySelector('iframe[src*="recaptcha"]'),
    /unusual traffic from your computer/i.test(bodyText),
    /before you continue to google/i.test(bodyText),
    /verify( you are)? (a )?human/i.test(bodyText),
    /our systems have detected unusual traffic/i.test(html),
  ];
  if (captchaSignals.some(Boolean)) return { captcha: true };

  const out = new Set();
  const anchors = document.querySelectorAll("a[href]");
  for (const a of anchors) {
    const raw = a.getAttribute("href");
    if (!raw) continue;

    let target = null;
    if (raw.startsWith("/url?")) {
      try {
        const u = new URL(raw, location.origin);
        target = u.searchParams.get("q") || u.searchParams.get("url");
      } catch {}
    } else if (raw.startsWith("http")) {
      target = raw;
    }

    if (!target) continue;
    try {
      const u = new URL(target);
      const host = u.hostname.toLowerCase();
      if (host.includes("google.") || host.includes("gstatic.") || host.includes("googleusercontent.")) continue;
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      out.add(u.toString());
    } catch {}
  }
  return { urls: [...out] };
}
