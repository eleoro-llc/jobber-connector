import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import { type Env, type Props, JOBBER_AUTHORIZE_URL, JOBBER_GRAPHQL_URL, JOBBER_TOKEN_URL } from "./env";
import type { TokenResponse } from "./tokens";

const PENDING_TTL = 600; // seconds; Jobber auth codes also last 10 minutes
const LOCK_KEY = "config:locked_account_id";

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomToken(n = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}
async function s256(verifier: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function safeHost(uri: string): string | null {
  try {
    return new URL(uri).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Only Claude's and the Gemini app's sign-in return addresses (plus localhost) may receive codes. */
function allowedRedirect(env: Env, host: string): boolean {
  const list = (env.ALLOWED_REDIRECT_HOSTS || "claude.ai,claude.com,oauth-redirect.googleusercontent.com,oauth-redirect-sandbox.googleusercontent.com,oauth-redirect-test.googleusercontent.com,localhost,127.0.0.1").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  return list.some((h) => host === h || host.endsWith(`.${h}`));
}

function page(title: string, body: string, status = 200): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:64px auto;padding:0 20px;color:#1d2a36}h1{font-size:22px}code{background:#eef1f4;padding:2px 6px;border-radius:4px}</style></head>
<body><h1>${title}</h1>${body}</body></html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
}

interface Pending {
  oauthReq: AuthRequest;
  verifier: string;
}

/** Handles everything outside /mcp: the landing page and the Claude ⇄ Jobber sign-in hand-off. */
export const authHandler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/authorize" && request.method === "GET") {
      // Step 1: an MCP client (normally Claude) asks for access. Check where it wants the answer
      // sent, then show a consent screen so nobody can be tricked into authorizing an unknown app.
      const oauthReq = await env.OAUTH_PROVIDER.parseAuthRequest(request);
      const redirectHost = safeHost(oauthReq.redirectUri);
      if (!redirectHost || !allowedRedirect(env, redirectHost)) {
        return page(
          "App not allowed",
          `<p>This connector only signs in to Claude and Gemini. The app asking for access wants to send you to <code>${esc(redirectHost ?? "an invalid address")}</code>, which isn't on the allowed list.</p>`,
          403,
        );
      }
      const client = await env.OAUTH_PROVIDER.lookupClient(oauthReq.clientId);
      const consent = randomToken();
      const browser = randomToken();
      await env.OAUTH_KV.put(`consent:${consent}`, JSON.stringify({ oauthReq, browser }), { expirationTtl: PENDING_TTL });
      const appName = client?.clientName || "An app";
      const res = page(
        "Connect Jobber to Claude?",
        `<p><b>${esc(appName)}</b> wants to use your Jobber account through this connector.</p>
<p>After you continue, Jobber will ask you to sign in and click <b>Allow Access</b>. You'll come back to <code>${esc(redirectHost)}</code>.</p>
<form method="post" action="/authorize/approve"><input type="hidden" name="consent" value="${consent}">
<button type="submit" style="font:inherit;padding:10px 18px;border-radius:6px;border:0;background:#1d2a36;color:#fff;cursor:pointer">Continue to Jobber</button></form>
<p style="color:#5b6b7a;font-size:14px">Didn't start this yourself? Close this page.</p>`,
      );
      res.headers.append("Set-Cookie", `__Host-jobber-consent=${browser}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${PENDING_TTL}`);
      return res;
    }

    if (url.pathname === "/authorize/approve" && request.method === "POST") {
      // Step 2: the user clicked Continue. The consent token must match this browser's cookie.
      const form = await request.formData();
      const consent = String(form.get("consent") ?? "");
      const raw = consent && (await env.OAUTH_KV.get(`consent:${consent}`));
      if (!raw) return page("Sign-in expired", "<p>This page expired. Go back to Claude and click <b>Connect</b> again.</p>", 400);
      await env.OAUTH_KV.delete(`consent:${consent}`);
      const { oauthReq, browser } = JSON.parse(raw) as { oauthReq: AuthRequest; browser: string };
      const cookie = request.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-jobber-consent=([^;]+)/)?.[1];
      if (!cookie || cookie !== browser) {
        return page("Couldn't verify this request", "<p>Please start again from Claude (Settings → Connectors → Connect).</p>", 400);
      }

      const state = randomToken();
      const verifier = randomToken(48);
      await env.OAUTH_KV.put(`pending:${state}`, JSON.stringify({ oauthReq, verifier } satisfies Pending), {
        expirationTtl: PENDING_TTL,
      });
      const jobber = new URL(JOBBER_AUTHORIZE_URL);
      jobber.searchParams.set("response_type", "code");
      jobber.searchParams.set("client_id", env.JOBBER_CLIENT_ID);
      jobber.searchParams.set("redirect_uri", `${url.origin}/callback`);
      jobber.searchParams.set("state", state);
      jobber.searchParams.set("code_challenge", await s256(verifier));
      jobber.searchParams.set("code_challenge_method", "S256");
      return new Response(null, {
        status: 302,
        headers: { Location: jobber.toString(), "Set-Cookie": "__Host-jobber-consent=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0" },
      });
    }

    if (url.pathname === "/callback") {
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      if (!state) {
        return page(
          "Start from Claude",
          "<p>This connection has to be started from Claude: in Claude, open <b>Settings → Connectors</b> and click <b>Connect</b> on the Jobber connector.</p>",
          400,
        );
      }
      const raw = await env.OAUTH_KV.get(`pending:${state}`);
      if (!raw) return page("Sign-in expired", "<p>That sign-in link expired or was already used. Go back to Claude and click <b>Connect</b> again.</p>", 400);
      await env.OAUTH_KV.delete(`pending:${state}`); // one use only
      if (!code) {
        return page("Access not granted", `<p>Jobber did not grant access (${url.searchParams.get("error") ?? "no code"}). Go back to Claude and try again.</p>`, 400);
      }
      const { oauthReq, verifier } = JSON.parse(raw) as Pending;

      const tokenRes = await fetch(JOBBER_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: env.JOBBER_CLIENT_ID,
          client_secret: env.JOBBER_CLIENT_SECRET,
          grant_type: "authorization_code",
          code,
          redirect_uri: `${url.origin}/callback`,
          code_verifier: verifier,
        }),
      });
      if (!tokenRes.ok) {
        const t = await tokenRes.text();
        console.error("Jobber code exchange failed", tokenRes.status, t.slice(0, 300));
        return page(
          "Couldn't finish connecting to Jobber",
          `<p>Jobber refused the sign-in (HTTP ${tokenRes.status}). The most common cause is a Client ID or Client Secret that doesn't match the app in the Jobber Developer Center. Ask Claude Code to re-run the setup check.</p>`,
          502,
        );
      }
      const tokens = (await tokenRes.json()) as TokenResponse;

      const acctRes = await fetch(JOBBER_GRAPHQL_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          "X-JOBBER-GRAPHQL-VERSION": env.JOBBER_API_VERSION,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: "{ account { id name } }" }),
      });
      const acct = (await acctRes.json()) as any;
      const account = acct?.data?.account as { id: string; name: string } | undefined;
      if (!account?.id) {
        console.error("Account lookup failed", JSON.stringify(acct).slice(0, 300));
        return page("Couldn't read your Jobber account", "<p>Signed in, but Jobber didn't return the account. Try connecting again in a minute.</p>", 502);
      }

      // This server belongs to ONE Jobber business. The first account that connects is locked in,
      // so someone who finds the URL can't attach a different Jobber account to it.
      const locked = await env.OAUTH_KV.get(LOCK_KEY);
      if (locked && locked !== account.id) {
        return page(
          "This connector belongs to another Jobber account",
          "<p>This connector is set up for a different Jobber business. If you're the owner and want to switch accounts, ask Claude Code to run the reset step in SETUP.md.</p>",
          403,
        );
      }
      if (!locked) await env.OAUTH_KV.put(LOCK_KEY, account.id);

      const store = env.JOBBER_TOKENS.get(env.JOBBER_TOKENS.idFromName(account.id));
      await store.save(tokens);

      const props: Props = { accountId: account.id, accountName: account.name };
      const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
        request: oauthReq,
        userId: account.id,
        metadata: { accountName: account.name },
        scope: oauthReq.scope,
        props,
      });
      return Response.redirect(redirectTo, 302);
    }

    if (url.pathname === "/" || url.pathname === "") {
      return page(
        "Jobber connector for Claude, by eleoro",
        `<p>This server is running. To use it, add this address as a custom connector in Claude:</p><p><code>${url.origin}/mcp</code></p>
<p style="color:#5b6b7a;font-size:14px">Free and open source, built by <a href="https://eleoro.com">eleoro</a>. Source: <a href="https://github.com/eleoro-llc/jobber-connector">github.com/eleoro-llc/jobber-connector</a></p>`,
      );
    }

    return new Response("Not found", { status: 404 });
  },
};
