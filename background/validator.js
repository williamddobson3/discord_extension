const API_BASE = "https://discord.com/api/v10/invites";

export async function validateInvite(code, { timeoutMs = 8000 } = {}) {
  const url = `${API_BASE}/${encodeURIComponent(code)}?with_counts=true&with_expiration=true`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (res.status === 200) {
      const data = await res.json();
      return {
        status: "active",
        guildName: data.guild?.name ?? null,
        guildId: data.guild?.id ?? null,
        guildIcon: data.guild?.icon
          ? `https://cdn.discordapp.com/icons/${data.guild.id}/${data.guild.icon}.png`
          : null,
        description: data.guild?.description ?? null,
        memberCount: data.approximate_member_count ?? null,
        onlineCount: data.approximate_presence_count ?? null,
        channelName: data.channel?.name ?? null,
        expiresAt: data.expires_at ?? null,
      };
    }

    if (res.status === 404) {
      return { status: "expired" };
    }

    if (res.status === 429) {
      const body = await res.json().catch(() => ({}));
      const retryAfter = Number(res.headers.get("retry-after")) || body.retry_after || 1;
      return { status: "rate_limited", retryAfter };
    }

    return { status: "unknown", httpStatus: res.status };
  } catch (e) {
    if (e?.name === "AbortError") return { status: "unknown", error: "timeout" };
    return { status: "unknown", error: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

export class RateLimitedQueue {
  constructor({ minDelayMs = 800 } = {}) {
    this.minDelayMs = minDelayMs;
    this.lastRunAt = 0;
    this.chain = Promise.resolve();
  }

  enqueue(task) {
    const run = async () => {
      const wait = Math.max(0, this.minDelayMs - (Date.now() - this.lastRunAt));
      if (wait > 0) await sleep(wait);
      this.lastRunAt = Date.now();
      return task();
    };
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => {});
    return next;
  }
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
