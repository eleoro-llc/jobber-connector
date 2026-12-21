import { DurableObject } from "cloudflare:workers";
import { type Env, JOBBER_TOKEN_URL } from "./env";

interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  /** epoch ms after which we refresh (expiry minus a safety margin) */
  refreshAfter: number;
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  warning?: string;
}

const SAFETY_MARGIN_MS = 5 * 60 * 1000;

/**
 * One instance per Jobber account. Every request for that account's access
 * token goes through here, so there is exactly one place that refreshes and
 * rotating refresh tokens can never be redeemed twice.
 */
export class JobberTokens extends DurableObject<Env> {
  private inflight: Promise<string> | null = null;

  async save(t: TokenResponse): Promise<void> {
    if (t.warning) console.warn("Jobber token warning:", t.warning);
    const stored: StoredTokens = {
      accessToken: t.access_token,
      refreshToken: t.refresh_token,
      refreshAfter: Date.now() + (t.expires_in ?? 3600) * 1000 - SAFETY_MARGIN_MS,
    };
    await this.ctx.storage.put("tokens", stored);
  }

  async hasTokens(): Promise<boolean> {
    return (await this.ctx.storage.get("tokens")) !== undefined;
  }

  async clear(): Promise<void> {
    await this.ctx.storage.delete("tokens");
  }

  /** Returns a valid access token, refreshing first when needed (or when forced after a 401). */
  async getAccessToken(force = false): Promise<string> {
    const t = await this.ctx.storage.get<StoredTokens>("tokens");
    if (!t) throw new Error("NOT_CONNECTED");
    if (!force && Date.now() < t.refreshAfter) return t.accessToken;
    // Share one refresh between concurrent callers.
    if (!this.inflight) {
      this.inflight = this.refresh(t).finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  private async refresh(t: StoredTokens): Promise<string> {
    const body = new URLSearchParams({
      client_id: this.env.JOBBER_CLIENT_ID,
      client_secret: this.env.JOBBER_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: t.refreshToken,
    });
    const res = await fetch(JOBBER_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const text = await res.text();
    if (!res.ok) {
      console.error("Jobber refresh failed", res.status, text.slice(0, 300));
      if (res.status === 400 || res.status === 401) {
        // Refresh token is dead (revoked, app disconnected, secret rotated). User must reconnect.
        await this.clear();
        throw new Error("NOT_CONNECTED");
      }
      throw new Error(`Jobber token refresh failed (${res.status})`);
    }
    const json = JSON.parse(text) as TokenResponse;
    // Save BEFORE handing the token to anyone: the old refresh token is already invalid.
    await this.save(json);
    return json.access_token;
  }
}
