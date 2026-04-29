const INVITE_REGEX = /(?:https?:\/\/)?(?:www\.)?(?:discord(?:app)?\.com\/invite|discord\.gg|dsc\.gg)\/([A-Za-z0-9-]{2,32})/gi;

export function extractInviteCodes(text) {
  if (!text) return [];
  const out = new Set();
  let m;
  INVITE_REGEX.lastIndex = 0;
  while ((m = INVITE_REGEX.exec(text)) !== null) {
    const code = m[1];
    if (isLikelyValidCode(code)) out.add(code);
  }
  return [...out];
}

function isLikelyValidCode(code) {
  if (!code) return false;
  if (code.length < 2 || code.length > 32) return false;
  if (/^(invite|servers?|api|developers?|terms|privacy|safety)$/i.test(code)) return false;
  return true;
}

export function normalizeInvite(code) {
  return `https://discord.gg/${code}`;
}

export function buildInviteUrl(code) {
  return `https://discord.gg/${code}`;
}

const SKIP_DOMAINS = new Set([
  "google.com",
  "www.google.com",
  "googleadservices.com",
  "googleusercontent.com",
  "accounts.google.com",
  "policies.google.com",
  "support.google.com",
  "maps.google.com",
  "translate.google.com",
  "youtube.com",
  "www.youtube.com",
]);

export function shouldSkipUrl(url, blacklist = []) {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (SKIP_DOMAINS.has(host)) return true;
    for (const b of blacklist) {
      if (b && host.includes(b.toLowerCase())) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}
