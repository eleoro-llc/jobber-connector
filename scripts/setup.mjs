// One-time setup: creates this install's Cloudflare KV namespace and writes its id
// (and an optional custom Worker name) into wrangler.jsonc.
// Usage: npm run setup [-- --name my-jobber-connector]
import fs from "node:fs";
import { execSync } from "node:child_process";

const CONFIG = "wrangler.jsonc";
let cfg = fs.readFileSync(CONFIG, "utf8");

const nameArg = process.argv.indexOf("--name");
if (nameArg > -1) {
  const name = process.argv[nameArg + 1];
  if (!/^[a-z0-9][a-z0-9-]{0,60}[a-z0-9]$/.test(name ?? "")) {
    console.error("Worker name must be lowercase letters, digits and dashes.");
    process.exit(1);
  }
  cfg = cfg.replace(/"name":\s*"[^"]*"/, `"name": "${name}"`);
  console.log(`Worker name set to ${name}`);
}

if (cfg.includes("REPLACE_WITH_KV_ID")) {
  const worker = cfg.match(/"name":\s*"([^"]*)"/)[1];
  const title = `${worker}-oauth-kv`;
  const run = (cmd) => execSync(cmd, { encoding: "utf8", stdio: ["inherit", "pipe", "pipe"], env: { ...process.env, WRANGLER_HIDE_BANNER: "true" } });
  // Reuse the namespace if this setup ran before; otherwise create it.
  let id;
  try {
    const list = JSON.parse(run("npx wrangler kv namespace list"));
    id = list.find((n) => n.title === title)?.id;
  } catch {}
  if (id) {
    console.log(`Reusing KV namespace ${title}: ${id}`);
  } else {
    console.log(`Creating KV namespace ${title} (stores sign-in state)...`);
    let out;
    try {
      out = run(`npx wrangler kv namespace create ${title}`);
    } catch (e) {
      console.error(`${e.stdout ?? ""}${e.stderr ?? ""}`);
      process.exit(1);
    }
    id = out.match(/"id":\s*"([0-9a-f]{32})"/)?.[1] ?? out.match(/\b([0-9a-f]{32})\b/)?.[1];
    if (!id) {
      console.error("Couldn't read the namespace id from Wrangler's output:\n" + out);
      process.exit(1);
    }
    console.log(`KV namespace created: ${id}`);
  }
  cfg = cfg.replace("REPLACE_WITH_KV_ID", id);
} else {
  console.log("KV namespace already configured.");
}

fs.writeFileSync(CONFIG, cfg);
console.log("\nSetup done. Next: npm run deploy");
