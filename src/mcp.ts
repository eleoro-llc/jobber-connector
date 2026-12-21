import { McpAgent } from "agents/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Env, Props } from "./env";
import { makeCtx } from "./tools/helpers";
import { registerAll } from "./tools";

export const SERVER_INSTRUCTIONS = `Tools for one Jobber business account (field-service CRM).
Workflow: Request (lead) → Assessment (site visit) → Quote → Job → Visits → Invoice → Payment.
Rules:
- IDs are opaque strings (EncodedId). Find them with search/list tools; never invent or decode them.
- Look before you write: search for an existing client before creating one, to avoid duplicates.
- Tools marked destructive, and any tool with a "confirm" argument, need the user's explicit yes. Call once without confirm to get a preview, show it, then call again with confirm:true only after they agree.
- Lists are paged: pass nextCursor as "after" to continue. Keep "first" small when you only need a few.
- Money amounts are in the account's currency; dates are ISO 8601.
- If a tool you need doesn't exist, use jobber_schema_search to find the right field, then jobber_graphql.`;

export class JobberMCP extends McpAgent<Env, Record<string, never>, Props> {
  server = new McpServer(
    { name: "eleoro-jobber", title: "Jobber (by eleoro)", version: "1.0.0" },
    { instructions: SERVER_INSTRUCTIONS },
  );

  async init() {
    registerAll(this.server, makeCtx(this.env, this.props!));
  }
}
