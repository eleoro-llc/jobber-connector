// Deploys the Worker, remembers its URL in .connector-url, and builds jobber-plugin.zip for it.
// Extra arguments go to `wrangler deploy` (e.g. -c wrangler.mine.jsonc).
import { spawnSync } from "node:child_process";
import fs from "node:fs";

const r = spawnSync("npx", ["wrangler", "deploy", ...process.argv.slice(2)], {
  encoding: "utf8",
  shell: process.platform === "win32",
  stdio: ["inherit", "pipe", "pipe"],
  env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
});
process.stdout.write(r.stdout ?? "");
process.stderr.write(r.stderr ?? "");
if (r.status !== 0) process.exit(r.status ?? 1);

const url = (r.stdout ?? "").match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/i)?.[0];
if (!url) {
  console.log("\nDeployed, but Wrangler printed no workers.dev URL. Build the plugin with: npm run package-plugin -- <your Worker URL>");
  process.exit(0);
}
fs.writeFileSync(".connector-url", url + "\n");
console.log(`\nConnector URL: ${url}/mcp`);
const p = spawnSync(process.execPath, ["scripts/package-plugin.mjs", url], { stdio: "inherit" });
process.exit(p.status ?? 0);
