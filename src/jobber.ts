import { type Env, JOBBER_GRAPHQL_URL } from "./env";

export interface GqlResult<T = any> {
  data?: T;
  errors?: Array<{ message: string; extensions?: Record<string, any>; path?: unknown[] }>;
  extensions?: { cost?: { requestedQueryCost: number; actualQueryCost: number; throttleStatus: { maximumAvailable: number; currentlyAvailable: number; restoreRate: number } } };
}

export class JobberError extends Error {
  constructor(message: string, public readonly details?: unknown) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function jobberGql<T = any>(
  env: Env,
  accountId: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GqlResult<T>> {
  const tokens = env.JOBBER_TOKENS.get(env.JOBBER_TOKENS.idFromName(accountId));
  let forceRefresh = false;

  for (let attempt = 0; attempt < 4; attempt++) {
    let token: string;
    try {
      token = await tokens.getAccessToken(forceRefresh);
    } catch (e: any) {
      if (String(e?.message).includes("NOT_CONNECTED")) {
        throw new JobberError(
          "Jobber is not connected (or the connection expired). In Claude, open Settings → Connectors, disconnect the Jobber connector and connect it again.",
        );
      }
      throw e;
    }

    const res = await fetch(JOBBER_GRAPHQL_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-JOBBER-GRAPHQL-VERSION": env.JOBBER_API_VERSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });

    if (res.status === 401 && !forceRefresh) {
      forceRefresh = true;
      continue;
    }
    if (res.status === 429) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    const text = await res.text();
    let json: GqlResult<T>;
    try {
      json = JSON.parse(text);
    } catch {
      throw new JobberError(`Jobber returned HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    const throttled = json.errors?.some(
      (e) => e.extensions?.code === "THROTTLED" || /throttled/i.test(e.message),
    );
    if (throttled) {
      const c = json.extensions?.cost;
      const waitMs = c
        ? Math.min(10_000, Math.max(500, ((c.requestedQueryCost - c.throttleStatus.currentlyAvailable) / c.throttleStatus.restoreRate) * 1000))
        : 2000;
      await sleep(waitMs);
      continue;
    }
    forceRefresh = false;
    return json;
  }
  throw new JobberError("Jobber is busy (rate limited). Wait a few seconds and try again.");
}

/** Runs a query/mutation and throws a readable error for GraphQL or userErrors. */
export async function gql<T = any>(env: Env, accountId: string, query: string, variables?: Record<string, unknown>): Promise<T> {
  const r = await jobberGql<T>(env, accountId, query, variables);
  if (r.errors?.length) {
    throw new JobberError(r.errors.map((e) => e.message).join("; "), r.errors);
  }
  const data = r.data as any;
  // Mutation payloads carry userErrors: surface them.
  if (data && typeof data === "object") {
    for (const v of Object.values(data)) {
      const ue = (v as any)?.userErrors;
      if (Array.isArray(ue) && ue.length) {
        throw new JobberError(ue.map((u: any) => (u.path ? `${[].concat(u.path).join(".")}: ` : "") + u.message).join("; "), ue);
      }
    }
  }
  return data as T;
}
