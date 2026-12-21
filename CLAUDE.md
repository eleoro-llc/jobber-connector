# Jobber connector for Claude, by eleoro

If the user asks to install, set up, deploy or connect this (for Claude, Gemini or both) (or just points you at this repository), follow **SETUP.md** from the top. It is written for you, for a non-technical user: you run the commands; they do sign-ups, paste their Jobber keys into a terminal prompt (never into chat), upload `jobber-plugin.zip` in Claude and click Allow Access.

If the user asks to update an existing install: `git pull && npm install && npm run deploy`, then have them re-upload `jobber-plugin.zip` if the skill changed.

For development work, see the "For the person maintaining this repository" section at the end of SETUP.md. Never commit `wrangler.mine.jsonc`, `.connector-url`, or a `wrangler.jsonc` whose KV id isn't `REPLACE_WITH_KV_ID`.
