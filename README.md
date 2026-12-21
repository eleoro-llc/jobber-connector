# Jobber connector for Claude, by eleoro

Run your Jobber business from Claude or Gemini: clients, requests, quotes, jobs, the schedule, invoices, timesheets and expenses, by just asking.

This is a self-hosted [MCP](https://modelcontextprotocol.io) server. You run your own copy for free on Cloudflare Workers, connect it to your own Jobber account, and add it to Claude as a custom connector. It works in Claude on the web, desktop and mobile. It also comes with a **Jobber assistant** skill that teaches Claude the day-to-day workflows of a home-service business.

> Not affiliated with or endorsed by Jobber. It uses Jobber's public GraphQL API through a private app that you create in Jobber's Developer Center.

## Install

You don't need to be technical. Open [Claude Code](https://claude.com/claude-code) (the desktop app's **Code** tab works) and paste:

> Install the Jobber connector for me from https://github.com/eleoro-llc/jobber-connector

**Install it from Claude Code, not a regular Claude chat.** Setup runs commands on your computer, which a regular chat at claude.ai can't do. Once it's installed, you use it in your regular Claude chats, including on your phone.

Claude Code downloads it, deploys your private connector, and builds **one file, `jobber-plugin.zip`**, that adds both the connector and the skill to Claude. Along the way it tells you when to sign up for Cloudflare and Jobber's Developer Center, when to paste your Jobber keys (into a terminal prompt, never the chat), and when to click **Allow Access**. If Claude Code has a browser, it can, after asking, fill in the Jobber Developer Center app form and upload the plugin to your Claude account for you; otherwise you upload the one file yourself. It takes about 20–30 minutes. The full steps are in [SETUP.md](SETUP.md).

You need: a Jobber account where you're the owner or an admin; a Claude account (on Free you can add one custom connector; on Team/Enterprise an Owner adds it); and an email address for free Cloudflare and Jobber Developer Center sign-ups.

## What you can ask

- "What's on the schedule today? Anything unassigned?"
- "Add this client and request from this email." / "Import this client list. Skip duplicates."
- "Quote the Hendersons: edging, 4 yards of mulch, haul away. Use our prices."
- "Which quotes haven't been answered in a week? Draft follow-ups."
- "Turn that quote into a job, every other Tuesday at 8am, assign Maria."
- "It's raining Wednesday. Move everything to Thursday and Friday."
- "Invoice everything that's finished." / "Who owes me money? Over 30 days?"
- "How many hours did the crew log last week?" / "Log a $120 mulch expense on the Henderson job."
- "Give me my morning brief."

## What's included

**61 tools**, covering:

| Area | Tools |
|---|---|
| Clients and properties | search, details, duplicate check, create, update (phones, emails, tags, billing, notification preferences), notes, add or edit properties, archive or restore |
| Requests and assessments | list, details, create (with an assessment booked), update, notes, book or reschedule an assessment, complete, reopen or delete it, archive |
| Quotes | list, details, create with line items from the price list, update (lines, discount, deposit), notes, templates, archive |
| Jobs | list, details (with profitability), create (one-off or recurring; from a quote, with its line items copied), update (with line items), notes, close or reopen |
| Schedule | calendar view (visits, assessments, tasks, events), list visits, add, reschedule, assign or complete visits, delete visits, tasks, events |
| Invoices and payments | list, details, A/R aging ("who owes me"), create from a job or from scratch, update, mark sent, mark received or write off, reopen, notes, list payments |
| Business | daily snapshot counts, price list (view, add, edit), team members, timesheets, expenses (log, edit, delete), tax rates |
| Advanced | API schema search, raw GraphQL (read-only unless you turn on writes) |

**One skill** (`jobber-assistant`) with six playbooks: client intake, quotes to jobs, scheduling, invoicing and collections, daily brief, and team and costs.

### Compared with Jobber's own Claude connector

Jobber's official connector is built for looking things up and drafting. It can search your data, create and edit clients, properties and requests, and draft quotes. On purpose, it can't create or edit jobs or invoices, change the schedule, or archive anything.

This connector covers the rest of what the API allows: jobs, visits and scheduling, invoices, closing out work, expenses, the price list, and timesheets. Those are real changes to your business records. That's why Claude must show a preview and get your OK before anything is archived, deleted, closed or written off, and why the skill tells Claude to confirm before every change.

### Gemini

The connector also works in the Gemini app as a custom connector, and in Gemini CLI. Tell the installer you use Gemini and it will give you your connector's address to paste under **Settings → Connectors → + Custom** (SETUP.md step 8G). You get all the tools and the connector's safety rules; the skill is Claude-only.

### What Jobber's API can't do (so neither can this)

- Email or text clients, or send quotes and invoices. Claude creates drafts, and you press **Send** in Jobber. Claude can draft the message for you.
- Take or record payments. Payments are read-only. "Mark received" closes an invoice without recording a payment.
- Approve a quote on the client's behalf. You can still turn any quote into a job.

## How it works

```
Claude (web / desktop / mobile)
   │  MCP over HTTPS, OAuth sign-in
   ▼
Your Cloudflare Worker  (this repo)
   ├─ OAuth server for Claude  ─── hands you off to Jobber's sign-in
   ├─ Token store (one Durable Object per Jobber account): refreshes and rotates Jobber tokens safely
   └─ MCP tools  ──────────────────► Jobber GraphQL API
```

- **Your keys stay yours.** The Jobber Client ID and secret live as encrypted Cloudflare secrets in your account. Jobber access tokens are stored only in your Worker.
- **Sign-in:** Claude signs in to your Worker; your Worker sends you to Jobber's own sign-in page (with PKCE and state checks). Jobber's tokens never pass through Claude.
- **Locked to one business:** the first Jobber account to connect is locked in, so a stranger who finds your URL can't attach their own Jobber account to your Worker.
- **Safe token refresh:** Jobber rotates refresh tokens, and redeeming one twice breaks the connection. All refreshes for an account go through a single Durable Object, so it can't happen.
- **Rate limits:** throttled requests are retried automatically using Jobber's cost information.
- **Confirmations:** destructive tools return a preview until they're called again with `confirm: true`. Tools are also marked read-only or destructive, so Claude's own approval prompts apply.

## Updating

```bash
git pull && npm install && npm run deploy
```

## Development

```bash
npm install
npm run check          # typecheck
npm run deploy         # deploy to Cloudflare, then build jobber-plugin.zip for that URL
npm run package-plugin # rebuild the plugin zip (add -- --skill-only for a skill-only zip)
npm run logs           # live logs
```

`scripts/validate.mjs` validates every GraphQL document against a Jobber introspection result. `scripts/login.mjs` and `scripts/e2e.mjs` sign in the way Claude does and run every tool against a **test** Jobber account. Use a [developer test account](https://developer.getjobber.com/docs/getting_started/), never a live business. See the end of SETUP.md.

Built against Jobber API version `2026-12-17` (set in `wrangler.jsonc`).

## Built by eleoro

This connector is free and open source, built by [eleoro](https://eleoro.com). We build Claude connectors and AI workflows for small businesses. If you'd like help setting this up, or want one for another tool you use, [get in touch at eleoro.com](https://eleoro.com).

## License

MIT © Eleoro LLC
