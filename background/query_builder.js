export const DEFAULT_PREFIXES = [
  "discord.gg",
  "discord.com/servers",
  "disboard.org",
  "server-discord.com",
  "discordservers.com",
  "discord community",
  "discord channel",
  "discord server",
];

export const DEFAULT_SITES = [
  "",
  "youtube.com",
  "reddit.com",
  "medium.com",
  "x.com",
  "github.com",
];

export function expandQueries(keyword, { prefixes, sites } = {}) {
  const k = (keyword || "").trim();
  if (!k) return [];
  const ps = (prefixes && prefixes.length ? prefixes : DEFAULT_PREFIXES);
  const ss = (sites && sites.length ? sites : DEFAULT_SITES);
  const out = [];
  for (const p of ps) {
    for (const s of ss) {
      const base = `${p} ${k}`.trim();
      out.push(s ? `${base} site:${s}` : base);
    }
  }
  return out;
}
