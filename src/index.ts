import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { JobberMCP } from "./mcp";
import { authHandler } from "./auth";
import type { Env } from "./env";

export { JobberMCP } from "./mcp";
export { JobberTokens } from "./tokens";

// The provider needs this Worker's own public URL, which differs per install
// (each user deploys to their own workers.dev subdomain), so it's built on the first request.
let provider: OAuthProvider<Env> | undefined;

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    if (!provider) {
      const origin = new URL(request.url).origin;
      provider = new OAuthProvider<Env>({
        apiHandlers: { "/mcp": JobberMCP.serve("/mcp") as any },
        defaultHandler: authHandler as any,
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/token",
        clientRegistrationEndpoint: "/register",
        resourceMetadata: { resource: `${origin}/mcp`, resource_name: "Jobber" },
      });
    }
    return provider.fetch(request, env, ctx);
  },
};
