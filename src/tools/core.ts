import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { jobberGql, JobberError } from "../jobber";
import { type Ctx, tool } from "./helpers";

const INTROSPECTION = `query { __schema {
  queryType { name } mutationType { name }
  types { kind name description
    fields(includeDeprecated: false) { name description args { name type { ...T } } type { ...T } }
    inputFields { name description type { ...T } }
    enumValues(includeDeprecated: false) { name }
  } } }
fragment T on __Type { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } }`;

function typeStr(t: any): string {
  if (!t) return "?";
  if (t.kind === "NON_NULL") return `${typeStr(t.ofType)}!`;
  if (t.kind === "LIST") return `[${typeStr(t.ofType)}]`;
  return t.name;
}

async function loadSchema(ctx: Ctx): Promise<any> {
  const key = `schema:${ctx.env.JOBBER_API_VERSION}`;
  const cached = await ctx.env.OAUTH_KV.get(key, "json");
  if (cached) return cached;
  const r = await jobberGql(ctx.env, ctx.props.accountId, INTROSPECTION);
  if (!r.data) throw new JobberError(`Couldn't load the Jobber schema: ${r.errors?.map((e) => e.message).join("; ")}`);
  const s = (r.data as any).__schema;
  // Keep it compact for KV (25 MB limit) and for searching.
  const compact = {
    query: s.queryType?.name,
    mutation: s.mutationType?.name,
    types: s.types
      .filter((t: any) => !t.name.startsWith("__"))
      .map((t: any) => ({
        k: t.kind,
        n: t.name,
        d: t.description ?? undefined,
        f: t.fields?.map((f: any) => ({ n: f.name, d: f.description ?? undefined, t: typeStr(f.type), a: f.args?.map((a: any) => `${a.name}: ${typeStr(a.type)}`) })),
        i: t.inputFields?.map((f: any) => ({ n: f.name, d: f.description ?? undefined, t: typeStr(f.type) })),
        e: t.enumValues?.map((v: any) => v.name),
      })),
  };
  await ctx.env.OAUTH_KV.put(key, JSON.stringify(compact), { expirationTtl: 7 * 24 * 3600 });
  return compact;
}

export function registerCore(server: McpServer, ctx: Ctx) {
  tool(server, ctx, {
    name: "jobber_account",
    title: "Account info",
    description: "Shows which Jobber business is connected. Use it to confirm the connection works.",
    kind: "read",
    input: {},
    run: async () => (await ctx.q(`{ account { id name } }`)).account,
  });

  tool(server, ctx, {
    name: "jobber_schema_search",
    title: "Search the Jobber API schema",
    description:
      "Finds types, queries, mutations, fields and enum values in Jobber's GraphQL API by keyword. Use this before jobber_graphql to get exact names and argument types. Pass type to see one type in full.",
    kind: "read",
    input: {
      keyword: z.string().optional().describe("Word to look for in names and descriptions, e.g. 'invoice', 'visit', 'tag'."),
      type: z.string().optional().describe("Exact type name to show in full, e.g. 'Client', 'QuoteCreateInput', 'Mutation'."),
    },
    run: async ({ keyword, type }) => {
      const s = await loadSchema(ctx);
      if (type) {
        const t = s.types.find((x: any) => x.n === type);
        if (!t) throw new JobberError(`No type named ${type}. Try keyword search.`);
        return t;
      }
      if (!keyword) throw new JobberError("Pass keyword or type.");
      const k = keyword.toLowerCase();
      const roots = [s.query, s.mutation];
      const rootHits = s.types
        .filter((t: any) => roots.includes(t.n))
        .flatMap((t: any) =>
          (t.f ?? []).filter((f: any) => f.n.toLowerCase().includes(k)).map((f: any) => ({ on: t.n, name: f.n, args: f.a, returns: f.t, d: f.d?.slice(0, 160) })),
        );
      const typeHits = s.types
        .filter((t: any) => !roots.includes(t.n) && (t.n.toLowerCase().includes(k) || t.d?.toLowerCase().includes(k)))
        .slice(0, 40)
        .map((t: any) => ({ kind: t.k, name: t.n, d: t.d?.slice(0, 120) }));
      return { rootFields: rootHits.slice(0, 60), types: typeHits };
    },
  });

  tool(server, ctx, {
    name: "jobber_graphql",
    title: "Run a Jobber GraphQL query",
    description:
      "Escape hatch for anything the other tools don't cover. Runs a GraphQL query against Jobber. Always paginate collections (first: N). Mutations are blocked unless the server owner enabled them; prefer the dedicated tools for writes.",
    kind: "write",
    input: {
      query: z.string().describe("GraphQL document."),
      variables: z.record(z.string(), z.any()).optional(),
    },
    run: async ({ query, variables }) => {
      const isMutation = /^\s*mutation\b/i.test(query.replace(/^\s*#.*$/gm, ""));
      if (isMutation && ctx.env.ALLOW_RAW_MUTATIONS !== "true") {
        throw new JobberError(
          "Raw mutations are turned off on this server. Use a dedicated tool, or ask the owner to set ALLOW_RAW_MUTATIONS=true (see SETUP.md).",
        );
      }
      const r = await jobberGql(ctx.env, ctx.props.accountId, query, variables ?? {});
      return { data: r.data, errors: r.errors, cost: r.extensions?.cost?.actualQueryCost, apiVersion: (r.extensions as any)?.versioning };
    },
  });
}
