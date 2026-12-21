// Builds jobber-plugin.zip: one Claude plugin holding this install's connector (its URL)
// plus the Jobber assistant skill. Uploading it in Claude adds both at once.
//   node scripts/package-plugin.mjs [https://<worker>.workers.dev]   (default: URL saved by npm run deploy)
//   node scripts/package-plugin.mjs --skill-only                     (skill-only zip, fallback)
// Plain Node (no zip tool needed), so it works the same on macOS, Windows and Linux.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const skillOnly = process.argv.includes("--skill-only");
const arg = process.argv.slice(2).find((a) => a.startsWith("https://"));
const SKILL = "skills/jobber-assistant";
const OUT = skillOnly ? "jobber-assistant-skill.zip" : "jobber-plugin.zip";
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));

/** @type {{ name: string, data: Buffer }[]} */
const entries = [];
const add = (name, data) => entries.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data) });

if (skillOnly) {
  for (const f of walk(SKILL).sort()) add(rel(f, path.dirname(SKILL)), fs.readFileSync(f));
} else {
  let base = (arg ?? (fs.existsSync(".connector-url") ? fs.readFileSync(".connector-url", "utf8") : "")).trim().replace(/\/(mcp)?$/, "");
  if (!/^https:\/\/[^/\s]+$/.test(base)) {
    console.error("No connector URL yet. Run `npm run deploy` first, or pass it: npm run package-plugin -- https://<name>.<subdomain>.workers.dev");
    process.exit(1);
  }
  add(".claude-plugin/plugin.json", JSON.stringify({
    name: "eleoro-jobber",
    version: pkg.version,
    description: "Run your Jobber business from Claude: clients, requests, quotes, jobs, schedule, invoices, timesheets and expenses. Free and open source, by eleoro (eleoro.com).",
    author: { name: "Eleoro LLC", url: "https://eleoro.com" },
    homepage: "https://github.com/eleoro-llc/jobber-connector",
    repository: "https://github.com/eleoro-llc/jobber-connector",
    license: "MIT",
    keywords: ["jobber", "field service", "home service", "crm", "scheduling", "invoicing"],
  }, null, 2) + "\n");
  add(".mcp.json", JSON.stringify({ mcpServers: { "eleoro-jobber": { type: "http", url: `${base}/mcp` } } }, null, 2) + "\n");
  for (const f of walk(SKILL).sort()) add(rel(f, "."), fs.readFileSync(f));
  add("README.md", `# Jobber for Claude, by eleoro\n\nConnector: ${base}/mcp\n\nAfter adding this plugin, open it and connect **eleoro-jobber** under Connectors, then sign in to Jobber and click Allow Access.\n`);
}

function rel(file, from) {
  return path.relative(from, file).split(path.sep).join("/");
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : e.name.startsWith(".") ? [] : [p];
  });
}

const locals = [], centrals = [];
let offset = 0;
for (const entry of entries) {
  const name = Buffer.from(entry.name);
  const data = entry.data;
  const comp = zlib.deflateRawSync(data);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  locals.push(local, name, comp);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8);
  central.writeUInt16LE(8, 10); central.writeUInt32LE(0, 12); central.writeUInt32LE(crc, 16); central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
  centrals.push(central, name);
  offset += 30 + name.length + comp.length;
}
const cd = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
fs.writeFileSync(OUT, Buffer.concat([...locals, cd, end]));
console.log(`Wrote ${OUT} (${entries.length} files). Upload it in Claude: see SETUP.md, step 8.`);
