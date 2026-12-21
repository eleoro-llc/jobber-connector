import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Env, Props } from "../env";
import { gql, JobberError } from "../jobber";

export interface Ctx {
  env: Env;
  props: Props;
  /** Run a query/mutation against this account. Throws readable errors. */
  q: <T = any>(query: string, variables?: Record<string, unknown>) => Promise<T>;
}

export function makeCtx(env: Env, props: Props): Ctx {
  return { env, props, q: (query, variables) => gql(env, props.accountId, query, variables) };
}

type Kind = "read" | "write" | "destructive";

export interface ToolDef<S extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  kind: Kind;
  input: S;
  run: (args: z.infer<z.ZodObject<S>>, ctx: Ctx) => Promise<unknown>;
}

/**
 * Registers a tool. Results are returned as compact JSON text. Errors come back
 * as tool errors with a readable message instead of crashing the session.
 */
export function tool<S extends z.ZodRawShape>(server: McpServer, ctx: Ctx, def: ToolDef<S>) {
  server.registerTool(
    def.name,
    {
      title: def.title,
      description: def.description,
      inputSchema: def.input,
      annotations: {
        title: def.title,
        readOnlyHint: def.kind === "read",
        destructiveHint: def.kind === "destructive",
        idempotentHint: def.kind === "read",
        openWorldHint: true,
      },
    },
    (async (args: any) => {
      try {
        const out = await def.run(args, ctx);
        const text = typeof out === "string" ? out : JSON.stringify(out, null, 1);
        return { content: [{ type: "text" as const, text }] };
      } catch (e: any) {
        const msg = e instanceof JobberError ? e.message : `Unexpected error: ${e?.message ?? e}`;
        return { content: [{ type: "text" as const, text: `Error: ${msg}` }], isError: true };
      }
    }) as any,
  );
}

/** Flattens { edges/nodes } connections and drops __typename noise. */
export function nodes<T = any>(conn: any): T[] {
  if (!conn) return [];
  if (Array.isArray(conn.nodes)) return conn.nodes;
  if (Array.isArray(conn.edges)) return conn.edges.map((e: any) => e.node);
  return [];
}

export function page(conn: any) {
  return {
    items: nodes(conn),
    totalCount: conn?.totalCount,
    hasNextPage: conn?.pageInfo?.hasNextPage ?? false,
    nextCursor: conn?.pageInfo?.hasNextPage ? conn?.pageInfo?.endCursor : undefined,
  };
}

export const paging = {
  first: z.number().int().min(1).max(100).default(25).describe("How many to return (max 100)."),
  after: z.string().optional().describe("nextCursor from a previous call, to get the next page."),
};

export const PAGE_INFO = "pageInfo { hasNextPage endCursor }";

/**
 * Two-step safety for anything that reaches a customer, moves money, or removes data.
 * Without confirm:true the tool only describes what it would do.
 */
export const confirmField = {
  confirm: z
    .boolean()
    .default(false)
    .describe(
      "Must be true to actually do it. First call without it to get a preview, show the preview to the user, and only call again with confirm:true after the user explicitly says yes.",
    ),
};

export function preview(action: string, details: unknown) {
  return {
    preview: true,
    action,
    details,
    next: "Nothing has been done yet. Show this to the user and ask them to confirm. If they say yes, call this tool again with the same arguments plus confirm:true.",
  };
}

/** Identity tag: marks GraphQL documents so scripts/validate.mjs can check them against the live schema. */
export const G = (s: TemplateStringsArray) => s.join("");

export const dateRange = z
  .object({
    after: z.string().optional().describe("ISO date/time, e.g. 2026-01-01 or 2026-01-01T00:00:00Z"),
    before: z.string().optional(),
  })
  .optional();

/** Normalizes {after,before} with plain dates into ISO8601DateTime values. */
export function range(r?: { after?: string; before?: string }) {
  if (!r || (!r.after && !r.before)) return undefined;
  const fix = (s?: string, end = false) =>
    !s ? undefined : /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T${end ? "23:59:59" : "00:00:00"}Z` : s;
  return { after: fix(r.after), before: fix(r.before, true) };
}

export function clean<T extends Record<string, any>>(o: T): Partial<T> {
  const out: any = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0 && k !== "lineItems")) out[k] = v;
  return out;
}

const tzCache = new Map<string, string>();
/** The connected user's timezone (Jobber needs one for scheduled times). */
export async function accountTimezone(ctx: Ctx): Promise<string> {
  const hit = tzCache.get(ctx.props.accountId);
  if (hit) return hit;
  const d = await ctx.q(G`query CurrentUserTz { user { timezone } }`);
  const tz = d?.user?.timezone || "America/New_York";
  tzCache.set(ctx.props.accountId, tz);
  return tz;
}

export const scheduleFields = {
  date: z.string().describe("Day, YYYY-MM-DD."),
  startTime: z.string().optional().describe("Start time, HH:MM (24h). Leave out for an all-day/anytime item."),
  endTime: z.string().optional().describe("End time, HH:MM (24h)."),
  endDate: z.string().optional().describe("End day if different from date, YYYY-MM-DD."),
  timezone: z.string().optional().describe("IANA timezone like America/Chicago. Defaults to the account's timezone."),
};

export async function localDT(ctx: Ctx, date: string, time?: string, tz?: string) {
  return clean({ date, time: time ? (time.length === 5 ? `${time}:00` : time) : undefined, timezone: tz || (await accountTimezone(ctx)) });
}

export const addressSchema = z
  .object({
    street1: z.string().optional(),
    street2: z.string().optional(),
    city: z.string().optional(),
    province: z.string().optional().describe("State or province"),
    postalCode: z.string().optional(),
    country: z.string().optional(),
  })
  .describe("Postal address");

export const lineItemSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  quantity: z.number().default(1),
  unitPrice: z.number().describe("Price per unit charged to the client"),
  unitCost: z.number().optional().describe("Internal cost per unit, for job costing"),
  taxable: z.boolean().optional(),
  category: z.enum(["SERVICE", "PRODUCT"]).optional(),
  productOrServiceId: z.string().optional().describe("Link to an item from the price list (jobber_list_products)"),
  saveToProductsAndServices: z.boolean().default(false).describe("Also save this as a new price-list item"),
});

export const extraField = {
  extra: z
    .record(z.string(), z.any())
    .optional()
    .describe("Advanced: more fields for the Jobber input object, merged in as-is. Look up names with jobber_schema_search."),
};
