import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

export interface Env {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  MCP_OBJECT: DurableObjectNamespace;
  JOBBER_TOKENS: DurableObjectNamespace<import("./tokens").JobberTokens>;
  JOBBER_CLIENT_ID: string;
  JOBBER_CLIENT_SECRET: string;
  JOBBER_API_VERSION: string;
  /** "true" lets the raw GraphQL tool run mutations. Off by default. */
  ALLOW_RAW_MUTATIONS?: string;
  /** Comma-separated hosts allowed as OAuth redirect targets. Default: Claude's hosts + localhost. */
  ALLOWED_REDIRECT_HOSTS?: string;
}

/** What completeAuthorization() stores and every MCP session receives as this.props. */
export interface Props extends Record<string, unknown> {
  accountId: string;
  accountName: string;
}

export const JOBBER_AUTHORIZE_URL = "https://api.getjobber.com/api/oauth/authorize";
export const JOBBER_TOKEN_URL = "https://api.getjobber.com/api/oauth/token";
export const JOBBER_GRAPHQL_URL = "https://api.getjobber.com/api/graphql";
