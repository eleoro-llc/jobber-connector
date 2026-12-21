import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Ctx } from "./helpers";
import { registerCore } from "./core";
import { registerClients } from "./clients";
import { registerRequests } from "./requests";
import { registerQuotes } from "./quotes";
import { registerJobs } from "./jobs";
import { registerSchedule } from "./schedule";
import { registerInvoices } from "./invoices";
import { registerBusiness } from "./business";

export function registerAll(server: McpServer, ctx: Ctx) {
  registerCore(server, ctx);
  registerBusiness(server, ctx);
  registerClients(server, ctx);
  registerRequests(server, ctx);
  registerQuotes(server, ctx);
  registerJobs(server, ctx);
  registerSchedule(server, ctx);
  registerInvoices(server, ctx);
}
