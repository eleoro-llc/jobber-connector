// Dev helper: signs in to the deployed connector the same way claude.ai does
// (dynamic client registration + PKCE) and saves the connector token for test scripts.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";

const BASE = process.argv[2];
const OUT = process.argv[3];
const PORT = 8765;
const redirect = `http://localhost:${PORT}/cb`;
const b64u = (b) => Buffer.from(b).toString("base64url");

const reg = await (await fetch(`${BASE}/register`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ client_name: "dev-test", redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
})).json();
const verifier = b64u(crypto.randomBytes(32));
const challenge = b64u(crypto.createHash("sha256").update(verifier).digest());
const state = b64u(crypto.randomBytes(16));
const u = new URL(`${BASE}/authorize`);
Object.entries({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, state, code_challenge: challenge, code_challenge_method: "S256", resource: `${BASE}/mcp` }).forEach(([k, v]) => u.searchParams.set(k, v));
console.log("AUTH_URL " + u.toString());

http.createServer(async (req, res) => {
  const q = new URL(req.url, redirect).searchParams;
  if (q.get("state") !== state) { res.end("bad state"); return; }
  const tok = await (await fetch(`${BASE}/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: redirect, client_id: reg.client_id, code_verifier: verifier, resource: `${BASE}/mcp` }),
  })).json();
  fs.writeFileSync(OUT, JSON.stringify({ ...tok, client_id: reg.client_id }), { mode: 0o600 });
  res.end(tok.access_token ? "Connected. You can close this tab." : "Token error: " + JSON.stringify(tok));
  console.log(tok.access_token ? "SAVED" : "ERROR " + JSON.stringify(tok));
  process.exit(0);
}).listen(PORT);
