# SETUP.md: install the Jobber connector for Claude and Gemini

**This file is written for the AI coding agent doing the install** (normally Claude Code). The person you're helping wants to manage their Jobber business from **Claude** (claude.ai on the web, desktop and phone), **Gemini** (the Gemini app), or both. They are probably not technical. You do the technical work; they only do the steps that need their own accounts, passwords or clicks.

When you're done, they will have:

- Their own private Jobber connector running free on their own Cloudflare account
- That connector added to Claude and/or Gemini, signed in to their Jobber account
- In Claude, also the **Jobber assistant** skill, which teaches Claude their daily workflows (Gemini gets the tools and the connector's built-in safety rules, not the skill)

Expect about 20–30 minutes, mostly waiting on sign-ups.

---

## How to work through this

- **First, ask which assistant they use: Claude, Gemini, or both.** Steps 1–7 are the same for everyone. Then do step 8 for Claude and/or step 8G for Gemini.
- **Explain, then do.** At the start, tell the user in 3–4 plain sentences what's going to happen and what you'll need from them (see "What the user needs" below). Before each step that needs them, say exactly what to click or type.
- **Never ask the user to paste a password, Client Secret or token into the chat.** Secrets go in a terminal prompt (step 6) or a website, never in the conversation.
- **The user signs up for accounts and accepts terms themselves.** You can open pages for them and tell them what to fill in.
- **If you have a browser** (the Claude desktop app's built-in browser pane, or Claude in Chrome), use it for the web steps that offer an Option A (steps 5 and 8): you open the pages and fill in the forms; the user signs in and gives the final OK.
- **Check each step before moving on.** Every step ends with a check. If it fails, use Troubleshooting at the bottom before improvising.
- **Keep a short checklist** of the steps below and update it as you go, so the user always sees where they are.
- Wrangler prints warnings about a CLI called `cf`. Ignore them; nothing here needs `cf`.

### What the user needs

1. A **Jobber account where they're the owner or an admin**. Any plan works. Timesheets, expenses and custom fields need Connect, Grow or Plus.
2. **For Claude:** a Claude account (Free, Pro, Max, Team or Enterprise). Free allows one custom connector. On **Team/Enterprise**, an Owner of the Claude organization has to add the plugin (step 8); tell the user this early.
   **For Gemini:** a Google account where the Gemini app shows **Settings → Connectors → + Custom** (https://gemini.google.com/customize/connectors). If they don't see it, their Gemini plan, Workspace admin or region may not offer custom connectors yet; check this early.
3. An email address to sign up for **Cloudflare** (free) and the **Jobber Developer Center** (free).
4. A computer with this repository on it. Node.js is installed in step 1 if it's missing.

---

## Step 0: Get the files

If the user gave you only a link to this repository, clone it into a sensible place (e.g. their home folder or Documents) and work inside it:

```bash
git clone https://github.com/eleoro-llc/jobber-connector.git
cd jobber-connector
```

No git? Download the ZIP from the repository page (**Code → Download ZIP**), unzip it, and work in that folder.

---

## Step 1: Check the computer

Run:

```bash
node --version
npm --version
git --version
```

- Node must be **v20 or newer**. If it's missing or older, ask the user to install the **LTS** version from https://nodejs.org (download, open, click through the installer). Then have them **restart Claude Code** so the new `node` is found, and re-run the check.
- If git is missing and you already have the repository files, that's fine. Git is only needed for updates later.

Then, inside the repository folder:

```bash
npm install
```

✅ **Check:** `npm install` ends without `ERR!` lines (warnings are fine).

---

## Step 2: Cloudflare account and sign-in

1. Ask the user to create a free Cloudflare account at https://dash.cloudflare.com/sign-up and verify their email. If they already have one, skip this.
2. Run:

   ```bash
   npx wrangler login
   ```

   A browser tab opens. The user clicks **Allow**.

✅ **Check:** `npx wrangler whoami` shows their email and an Account ID.

> If they have more than one Cloudflare account, `whoami` lists them. Ask which one to use and set `"account_id"` in `wrangler.jsonc` to that ID.

---

## Step 3: Prepare this install

Pick a Worker name. The default is `jobber-mcp`. If the user wants another, use lowercase letters, digits and dashes, e.g. `smith-lawn-jobber`. Then run:

```bash
npm run setup -- --name jobber-mcp
```

This creates the small storage space the connector uses for sign-ins and writes its id into `wrangler.jsonc`.

✅ **Check:** the output ends with `Setup done`, and `wrangler.jsonc` no longer contains `REPLACE_WITH_KV_ID`.

---

## Step 4: First deploy, to get the connector's web address

```bash
npm run deploy
```

- **Brand-new Cloudflare accounts** must choose a `workers.dev` subdomain once. If Wrangler asks for one or errors about a missing subdomain, ask the user to open https://dash.cloudflare.com → **Workers & Pages**, pick a subdomain when asked (e.g. their business name), then run the deploy again.
- The output includes a URL like `https://jobber-mcp.<their-subdomain>.workers.dev`. **Save it: this is the BASE URL** for the rest of this guide.

✅ **Check:** opening the BASE URL in a browser shows "Jobber connector for Claude, by eleoro" and "This server is running".

> It works before the Jobber keys exist. Sign-in just can't finish until step 6.

---

## Step 5: Create the Jobber app (Developer Center)

The connector needs its own private "app" in Jobber's Developer Center. It's free, needs no review, and only connects to the user's own account.

**If your tools include a browser** (the built-in browser pane in the Claude desktop app, or Claude in Chrome), use Option A. Don't just hand the user the field list: you open the pages and fill the form, and they only do the sign-up and the final OK. Use Option B only if you have no browser, or if Option A goes wrong.

The form values are the same either way:

   | Field | Value |
   |---|---|
   | App name | Must be unique across all of Jobber, e.g. `<Business name> Claude Connector`. If it says "already taken", add a word or number. |
   | Developer name | The business or the user's name |
   | Callback URL | `<BASE URL>/callback`, e.g. `https://jobber-mcp.smith.workers.dev/callback`. Exact, `https`, no trailing slash. |
   | Manage App URL | leave blank |
   | Short description | `Private connector for Claude` |
   | Logo, gallery, ToS, privacy links | leave blank (only needed to publish an app) |

   - **Scopes:** switch **every** scope **ON**, and tick both **Read** and **Write** wherever they appear. For scopes marked *Optional* (Expenses, Custom Field Configurations, Timesheets, Vehicles and Equipment, Marketing), also tick **Optional**, so accounts on plans without those features can still connect. If the user wants Claude to be read-only, they can leave Write unticked; the write tools will then return permission errors.
   - Leave **Refresh token rotation: ON**.

**Option A: you create the app in the browser.**

1. Ask first, in plain words: *"I can set up the Jobber app for you in the browser. You'd only sign up for the Jobber Developer Center (I can't type passwords) and OK the form before I save it. Want me to?"* Go on only after a clear yes. Signing up creates an account, so the yes is required.
2. Open https://developer.getjobber.com/signup in the browser. Tell the user to choose **Jobber Customer** as the developer type and sign up there themselves, then confirm their email. **This account is separate from their Jobber login.** Same email is fine. Never type their email, password or a verification code. If they already have a Developer Center account, open https://developer.getjobber.com and let them sign in. Wait until they say they're done.
3. Go to **Apps** → **New** and fill in every field from the table above, then set the scopes and leave refresh token rotation on. Use the real BASE URL from step 4 for the Callback URL.
4. Before saving, take a screenshot or read the form back, and show the user the app name, Callback URL and scopes. Click **Save App** only after they OK it. If the name is "already taken", add a word or number and ask again.
5. The page reloads with an **Authorization** section showing a **Client ID** and **Client secret**. Leave this page open for step 6. Don't copy, read out or type the secret anywhere; the user pastes both values into the terminal themselves.

If anything goes wrong (the page looks different, a field is missing, a CAPTCHA appears, or the browser can't reach the site), stop and switch to Option B from where you are. Don't hunt for workarounds.

**Option B: the user creates the app.**

1. The user signs up at https://developer.getjobber.com/signup (choose "Jobber Customer" as the developer type) and confirms their email. **This account is separate from their Jobber login.** Same email is fine.
2. Once logged in to the Developer Center, they go to **Apps** → **New** and fill in the table above. Walk them through it one field at a time, with the real Callback URL in a code block so it's easy to copy.
3. They set the scopes as above, leave refresh token rotation on, and click **Save App**. The page reloads with an **Authorization** section showing a **Client ID** and **Client secret**.

✅ **Check:** the app shows in **Manage Apps**, and its Callback URL matches `<BASE URL>/callback` exactly.

---

## Step 6: Give the connector its Jobber keys

The Client ID and Client secret go straight from the Developer Center into Cloudflare's encrypted storage, typed or pasted by the user into a terminal prompt. **Not into this chat.**

Open a terminal the user can see and type in. If your tools have a user-visible terminal tab, use it; otherwise ask the user to open Terminal (Mac) or PowerShell (Windows) in this folder. Run:

```bash
npx wrangler secret put JOBBER_CLIENT_ID
```

Tell the user: "Paste the **Client ID** from the Jobber app page and press Enter." Then:

```bash
npx wrangler secret put JOBBER_CLIENT_SECRET
```

Tell the user: "Now paste the **Client secret** (click the eye icon to reveal it) and press Enter."

✅ **Check:** both commands print `Success! Uploaded secret`. You can also run `npx wrangler secret list`, which shows both names but never the values.

---

## Step 7: Optional settings

In `wrangler.jsonc` under `"vars"`:

- `JOBBER_API_VERSION`: the Jobber API version the connector speaks. Leave it as shipped unless an update says otherwise.
- `ALLOW_RAW_MUTATIONS`: `"false"` (default) keeps the advanced `jobber_graphql` tool read-only. Only set `"true"` if the user explicitly wants Claude to be able to send arbitrary write queries.

If you changed anything, run `npm run deploy` again.

---

## Step 8: Add the Jobber plugin to Claude (connector + skill in one file)

`npm run deploy` (step 4) also built **`jobber-plugin.zip`** in the repository folder. It holds this install's connector address and the **Jobber assistant** skill, so one upload adds both. If the file is missing or the URL changed, rebuild it with `npm run package-plugin`.

**Option A: you upload it for them (if you have a browser tool).** If your tools include a browser that can upload files (for example a built-in browser pane, or Claude in Chrome):

1. Ask first, in plain words: *"I can add the Jobber plugin to your Claude account for you in the browser. You'd only click Allow Access at the end. Want me to?"* Go on only after a clear yes. This changes their Claude account, so the yes is required.
2. Open https://claude.ai/customize/plugins/yours. If a sign-in page appears, ask the user to sign in there themselves. Never type their email, password or a code for them.
3. Check that **Code execution and file creation** is on (**Settings → Capabilities**). If it's off, tell the user and ask before switching it on.
4. Click **Add** → **Upload plugin**, and upload `jobber-plugin.zip` from the repository folder. Use its absolute path.
5. Open the **eleoro-jobber** plugin. Under **Connectors**, click **Connect** on *eleoro-jobber*.
6. The connector's page asks to confirm. Hand over here: the user clicks **Continue to Jobber**, signs in to Jobber and clicks **Allow Access** themselves. Don't click Allow Access or enter Jobber credentials for them.
7. Take a screenshot or read the page to confirm the connector shows **Connected**.

If anything goes wrong (menu names differ, the upload is refused, no browser), stop and switch to Option B. Don't hunt for workarounds.

**Option B: the user uploads it.** Tell the user where the file is (offer to open the folder). Then the user, in Claude (web is easiest: https://claude.ai):

1. Turns on **Code execution and file creation** under **Settings → Capabilities** (skills need it; it may be called *Create and edit files*).
2. Opens **Plugins** in the sidebar (or https://claude.ai/customize/plugins/yours; if the sidebar says **Customize**, it's under Customize) → **Add** → **Upload plugin** → chooses `jobber-plugin.zip`.
3. Opens the new **eleoro-jobber** plugin. Under **Connectors**, clicks **Connect** (or **Add**, then **Connect**) on *eleoro-jobber*. Claude may offer this right after the upload.
4. A page from the connector asks to confirm. They click **Continue to Jobber**, sign in with their **regular Jobber login** (not the Developer Center one), and click **Allow Access**.
5. Back in Claude, the connector shows **Connected**.

Plugins added on the web also work in the Claude desktop and mobile apps.

**Team / Enterprise:** an Owner uploads the plugin and adds its connector for the organization (Organization settings → Plugins / Connectors). Members then open it and click **Connect** with their own Jobber login.

**If plugin upload isn't available** on their account, use the two-step fallback:
- Connector: **Settings → Connectors → Add custom connector**, name `Jobber`, URL `<BASE URL>/mcp`, leave the advanced fields empty, **Add**, then **Connect** (same sign-in as above).
- Skill: `npm run package-plugin -- --skill-only` makes `jobber-assistant-skill.zip`; upload it under **Customize → Skills → + → Upload a skill**.

> **One business per connector.** The first Jobber account that connects is locked in, so nobody else who finds the URL can attach a different Jobber account. Other owners or admins of the *same* Jobber business can connect from their own Claude accounts (Jobber only lets owners and admins authorize apps). Everyone shares one Jobber connection.

✅ **Check:** in a new Claude chat, the user asks *"Which Jobber account are you connected to?"* (Claude answers with the business name), then *"Give me my Jobber morning brief"* (Claude answers in the brief format: schedule, needs you, money).

---

## Step 8G: Add the connector to Gemini

Do this if the user uses Gemini. There's no file to upload: Gemini connects straight to the connector's address.

1. Get the address: it's **`<BASE URL>/mcp`**. `npm run deploy` printed it as "Connector URL" and saved the base in `.connector-url`. Show it to the user in a code block so it's easy to copy, e.g. `https://jobber-mcp.smith.workers.dev/mcp`.
2. The user opens https://gemini.google.com/customize/connectors (or Gemini **Settings → Connectors**) and clicks **+ Custom**.
3. Name: `Jobber`. Server URL: paste the address. **Leave Client ID and Client secret empty**, including under *Additional settings*. The connector registers Gemini automatically.
4. Save, then **Connect**. A page from the connector asks to confirm. They click **Continue to Jobber**, sign in with their **regular Jobber login** and click **Allow Access**.
5. Back in Gemini, the connector shows as connected. They may need to turn it on for a chat (look for the connectors/tools menu in the chat box).

If your tools include a browser and the user is signed in to Gemini there, you may do steps 2–4 for them, but only after a clear yes. Never type their Google or Jobber credentials, and let them click **Allow Access** themselves.

The same connector can be in Claude and Gemini at once: it's the same Jobber business, so the account lock doesn't get in the way.

✅ **Check:** in a new Gemini chat with the connector on, the user asks *"Which Jobber account are you connected to?"* and Gemini answers with the business name.

---

## Step 9: Show the user what they can do

Finish by giving the user this short list to try. Adjust it to their business if you know what they do.

- "What's on the schedule today?" / "Who's working Thursday?"
- "Add this client and request from this email: …"
- "Quote the Hendersons for spring cleanup: edging, 4 yards of mulch, haul away."
- "Which quotes haven't been answered in over a week? Draft follow-ups."
- "Turn the Henderson quote into a job next Tuesday at 8am, assign Maria."
- "It's raining Wednesday. Move everything to Thursday and Friday."
- "Invoice everything that's finished." / "Who owes me money?"
- "How many hours did the crew log last week?"
- "Log a $120 mulch expense on the Henderson job."

Also tell them plainly:

- Claude **asks before** archiving, deleting, closing jobs or writing off invoices.
- Jobber's API **can't email or text clients**, send quotes or invoices, or record payments. Claude prepares drafts; they click **Send** in Jobber.
- They can remove access at any time: in Claude (Settings → Connectors → Jobber → Disconnect), in Gemini (Settings → Connectors), or in Jobber (Settings → Connected apps).

---

## Updating later

```bash
git pull
npm install
npm run deploy
```

The Jobber keys and sign-ins carry over. Deploy also rebuilds `jobber-plugin.zip`; if the skill changed, upload it again in Claude (same plugin name, so it replaces the old one).

---

## Reset or uninstall

- **Switch to a different Jobber business:** `npm run reset-account`, then disconnect and reconnect the connector in Claude, signing in to the other Jobber account.
- **Turn it off temporarily:** disconnect it in Claude.
- **Remove completely:**  run `npx wrangler delete` to remove the Worker; delete the app in the Jobber Developer Center; remove the plugin in Claude.

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `wrangler login` opens nothing | Copy the URL Wrangler prints and open it in a browser yourself. On a remote/SSH machine, use `npx wrangler login --browser=false` and follow the instructions. |
| Deploy: "You need to register a workers.dev subdomain" | Step 4: the user picks a subdomain in the Cloudflare dashboard under Workers & Pages, then deploy again. |
| Deploy: authentication error | `npx wrangler logout`, then `npx wrangler login` again. |
| Jobber: "App name already taken" | Pick a more specific name; it's global across Jobber. |
| Jobber sign-in page says the redirect URI is invalid | The Callback URL in the Developer Center must be exactly `<BASE URL>/callback`. Fix it, save, and connect again. |
| Page: "Couldn't finish connecting to Jobber", HTTP 401 | Client ID or secret is wrong or swapped. Re-run both `wrangler secret put` commands (step 6), then connect again. |
| Page: "This connector belongs to another Jobber account" | Someone connected a different Jobber account first. If that's wrong, `npm run reset-account` and connect again. |
| Page: "Sign-in expired" | The sign-in took over 10 minutes or the page was reloaded. Click Connect in Claude again. |
| Claude: "Jobber is not connected (or the connection expired)" | The Jobber authorization was revoked (app disconnected in Jobber, or the secret was regenerated). Disconnect and reconnect the connector in Claude. |
| Tool error mentions permission or scope | That scope is off in the Developer Center app (step 5). Turn it on, save, then disconnect and reconnect in Claude so Jobber asks for the new permission. |
| Timesheets, expenses or custom fields come back empty or with errors | The Jobber plan doesn't include them (needs Connect, Grow or Plus). |
| Claude doesn't use the skill | Check that Code execution is on (step 8.1) and the plugin is switched on. Mentioning "Jobber" in the request helps. |
| Gemini: no **+ Custom** under Connectors | Custom connectors aren't available on their Gemini account (plan, Workspace admin setting or region). Use Claude instead, or ask their Workspace admin. |
| Gemini: error right after **Connect**, or "App not allowed" | Gemini's sign-in address isn't on the allowed list. Check `ALLOWED_REDIRECT_HOSTS` in `wrangler.jsonc` still includes the three `oauth-redirect*.googleusercontent.com` hosts, redeploy, and connect again. If Google changed its addresses, run `npm run logs` while connecting and add the host the error shows. |
| Gemini connects but doesn't use the tools | Make sure the connector is switched on for that chat, and mention Jobber in the request. |
| Something else | Run `npm run logs` and reproduce the problem in Claude; the errors print live. Press Ctrl-C to stop. |

---

## For the person maintaining this repository

- `npm run check` typechecks.
- `scripts/validate.mjs` checks every GraphQL document in `src/tools` against a Jobber introspection result (fetch one with the `jobber_graphql` tool and graphql-js `getIntrospectionQuery()`; don't commit Jobber's schema).
- `scripts/login.mjs` and `scripts/e2e.mjs` sign in like Claude does and run every tool against a **test** Jobber account (records are prefixed "ZZ Test"). Use a Jobber developer test account, never a live business.
