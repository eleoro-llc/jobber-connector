// Dev helper: node call.mjs <base> <tokenfile> list | <toolName> '<json args>'
import fs from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const [base, tokFile, name, args] = process.argv.slice(2);
const { access_token } = JSON.parse(fs.readFileSync(tokFile, "utf8"));
const client = new Client({ name: "dev-test", version: "1" });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${access_token}` } } }));
if (name === "list") {
  const { tools } = await client.listTools();
  for (const t of tools) console.log(`${t.name}${t.annotations?.readOnlyHint ? "" : t.annotations?.destructiveHint ? " [destructive]" : " [write]"}`);
  console.log(`${tools.length} tools`);
} else {
  const r = await client.callTool({ name, arguments: args ? JSON.parse(args) : {} });
  console.log((r.isError ? "ISERROR " : "") + r.content.map((c) => c.text).join("\n"));
}
await client.close();
