# Discord Community Finder

A Chrome extension (Manifest V3) that discovers public Discord communities by keyword. It searches Google, scans the result pages for Discord invite links, validates them against Discord's public invite API, and presents everything in a rich dashboard.

This is a **discovery tool**. It does **not** join servers, log into Discord, or automate any account actions.

## Features

- Keyword search across Google result pages 1–10
- Discord invite link extraction (`discord.gg`, `discord.com/invite`, `dsc.gg`)
- Deduplication (per search) by normalized invite code
- Live validation via `https://discord.com/api/v10/invites/{code}` (public, unauthenticated)
- Rich result cards: server name, description, member count, online count, server icon
- Filter by status, sort by members/online/found/domain, free-text search
- CSV and JSON export
- Local-only storage (IndexedDB + chrome.storage)
- Settings page: search depth, validation toggle, API delay, domain blacklist

## Install (developer mode)

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked**
4. Select this folder

The extension icon should now appear in the toolbar.

## Usage

1. Click the extension icon
2. Enter a keyword (e.g. `indie game devs`, `AI automation`)
3. Choose page depth (default 1–10) and whether to validate invites
4. Click **Start Search**
5. Open the **Dashboard** to filter, export, and open invites manually

## How invite validation works

For each extracted invite code, the background worker calls:

```
GET https://discord.com/api/v10/invites/{code}?with_counts=true&with_expiration=true
```

- `200` → **active** (server name, description, member count, etc. are stored)
- `404` → **expired**
- `429` → rate-limited; the worker waits `Retry-After` seconds and retries
- other → **unknown**

A `RateLimitedQueue` (default 800 ms between calls) keeps the extension well under Discord's unauthenticated rate-limit budget.

## Architecture

```
manifest.json              MV3 manifest, host permissions
popup/                     Toolbar popup UI (start/stop, recent searches)
background/
  background.js            Service worker — message router + orchestrator
  google_search.js         Opens Google in background tabs, extracts result links
  page_fetcher.js          fetch() HTML for each result URL
  extractor.js             Regex-based Discord invite extraction + normalization
  validator.js             Discord invite API client + rate-limited queue
  storage.js               IndexedDB (searches/results) + chrome.storage settings
dashboard/                 Full-page results dashboard (cards, filters, export)
options/                   Settings page
```

## Permissions

- `storage` — settings (chrome.storage) and IndexedDB
- `tabs` — open background Google tabs to read result links
- `scripting` — inject the Google-result extractor function
- `host_permissions` — `google.com`, `discord.com/.gg`, and `<all_urls>` to fetch result pages

## Limitations

- Google may show a CAPTCHA after many rapid searches. The extension paces requests but is not a Google scraper — heavy use can be throttled by Google.
- Some pages block fetches (Cloudflare, login walls, JS-only). Those are skipped silently.
- Invite validation accuracy depends on Discord's public API; rate limits can cause some entries to remain `unknown`.

## What it does NOT do

- Join Discord servers
- Log into Discord or any other service
- Send messages or perform any account action
- Bypass CAPTCHAs or anti-bot protections
