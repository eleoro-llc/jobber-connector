// Checks every G`...` GraphQL document in src/ against a Jobber introspection result.
// Usage: node scripts/validate.mjs <introspection.json>
import fs from "node:fs";
import path from "node:path";
import { buildClientSchema, parse, validate } from "graphql";

const intro = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const schema = buildClientSchema(intro.data ?? intro);
const files = fs.readdirSync("src/tools").map((f) => path.join("src/tools", f));
let bad = 0, count = 0;
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/G`([\s\S]*?)`/g)) {
    count++;
    const doc = m[1];
    const name = doc.match(/(?:query|mutation)\s+(\w+)/)?.[1] ?? "?";
    try {
      const errs = validate(schema, parse(doc));
      for (const e of errs) { bad++; console.log(`${f} ${name}: ${e.message}`); }
    } catch (e) { bad++; console.log(`${f} ${name}: PARSE ${e.message}`); }
  }
}
console.log(`${count} documents checked, ${bad} problem(s)`);
process.exit(bad ? 1 : 0);
