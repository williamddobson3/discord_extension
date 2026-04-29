const DB_NAME = "discord_finder";
const DB_VERSION = 1;
const STORES = {
  searches: "searches",
  results: "results",
};

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.searches)) {
        const s = db.createObjectStore(STORES.searches, { keyPath: "id" });
        s.createIndex("startedAt", "startedAt");
      }
      if (!db.objectStoreNames.contains(STORES.results)) {
        const r = db.createObjectStore(STORES.results, { keyPath: "id" });
        r.createIndex("searchId", "searchId");
        r.createIndex("normalizedInviteUrl", "normalizedInviteUrl");
        r.createIndex("searchId_invite", ["searchId", "normalizedInviteUrl"], { unique: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode = "readonly") {
  return openDb().then((db) => db.transaction(storeName, mode).objectStore(storeName));
}

function prom(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function putSearch(search) {
  const store = await tx(STORES.searches, "readwrite");
  await prom(store.put(search));
  return search;
}

export async function getSearch(id) {
  const store = await tx(STORES.searches);
  return prom(store.get(id));
}

export async function listSearches({ limit = 50 } = {}) {
  const store = await tx(STORES.searches);
  const idx = store.index("startedAt");
  return new Promise((resolve, reject) => {
    const out = [];
    const req = idx.openCursor(null, "prev");
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur || out.length >= limit) return resolve(out);
      out.push(cur.value);
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteSearch(id) {
  const db = await openDb();
  const t = db.transaction([STORES.searches, STORES.results], "readwrite");
  const searches = t.objectStore(STORES.searches);
  const results = t.objectStore(STORES.results);
  await prom(searches.delete(id));

  const idx = results.index("searchId");
  await new Promise((resolve, reject) => {
    const req = idx.openCursor(IDBKeyRange.only(id));
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return resolve();
      cur.delete();
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function putResult(result) {
  const store = await tx(STORES.results, "readwrite");
  try {
    await prom(store.add(result));
    return { inserted: true, result };
  } catch (e) {
    if (e?.name === "ConstraintError") return { inserted: false };
    throw e;
  }
}

export async function updateResult(id, patch) {
  const db = await openDb();
  const t = db.transaction(STORES.results, "readwrite");
  const store = t.objectStore(STORES.results);
  const existing = await prom(store.get(id));
  if (!existing) return null;
  const merged = { ...existing, ...patch };
  await prom(store.put(merged));
  return merged;
}

export async function deleteResult(id) {
  const db = await openDb();
  const t = db.transaction(STORES.results, "readwrite");
  const store = t.objectStore(STORES.results);
  await prom(store.delete(id));
}

export async function listResults(searchId) {
  const store = await tx(STORES.results);
  const idx = store.index("searchId");
  return new Promise((resolve, reject) => {
    const out = [];
    const req = idx.openCursor(IDBKeyRange.only(searchId));
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return resolve(out);
      out.push(cur.value);
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function hasInviteInSearch(searchId, normalizedInviteUrl) {
  const store = await tx(STORES.results);
  const idx = store.index("searchId_invite");
  const res = await prom(idx.get([searchId, normalizedInviteUrl]));
  return !!res;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return {
    maxPages: 10,
    validate: true,
    exportFormat: "csv",
    domainBlacklist: [],
    requestDelayMs: 800,
    deepSearch: true,
    deepPagesPerQuery: 5,
    searchPrefixes: null,
    searchSites: null,
    ...(settings || {}),
  };
}

export async function setSettings(patch) {
  const cur = await getSettings();
  const next = { ...cur, ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}
