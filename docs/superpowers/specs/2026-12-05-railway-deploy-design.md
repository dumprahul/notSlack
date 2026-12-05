# Deploy agent-mock to Railway (always-on Slack bot) — design

## Intent & why
Judges will interact with the Slack bot themselves, so it must run 24/7
independent of the laptop. Deploy the existing Socket-Mode app unchanged to an
always-on container host, with the card-rendering Chromium dependency handled
reliably.

## Goals
- Bot runs always-on; works after the laptop is closed.
- Keep **Socket Mode** (no app.ts rewrite, no public URL).
- Card rendering (node-html-to-image → Puppeteer/Chromium) works on the host.
- No SAP config leaks (public npm registry only); personal `dumprahul/notSlack`
  repo via plain git only.

## Non-goals
- No switch to HTTP mode / serverless.
- No new features; this is purely deployment.
- Not removing image cards (payment card stays a PNG; swap is already rich_text).

## Constraints / facts (verified)
- Repo: `github.com/dumprahul/notSlack`, root at `.../EthAgentic/tests`; app is
  in subfolder `tests/agent-mock/` → Railway **Root Directory** must point there.
- `.npmrc` and `.env` are **gitignored** → not in the repo. Railway must get the
  public registry (bake into Dockerfile) and secrets (Railway env vars).
- `node-html-to-image@6` uses `puppeteer@25` (bundled Chromium). It spreads
  `puppeteerArgs` into the launch options, so we can pass `executablePath` to
  point at a **system Chromium** installed in the image (reliable on Linux
  containers vs. fighting Puppeteer's own download).
- Only a `dev` script (`tsx app.ts`), no build step → container runs via `tsx`.

## Approach (chosen)
**Railway + Dockerfile, Socket Mode, system Chromium.**

1. **Dockerfile** (in `tests/agent-mock/`):
   - Base `node:20-slim`.
   - Install Chromium + required shared libs via apt.
   - Set `PUPPETEER_SKIP_DOWNLOAD=true` (don't download Puppeteer's own Chromium)
     and `PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium` (system one).
   - `npm ci` (uses the committed package-lock; public registry).
   - `CMD ["npm","start"]`.
2. **`render.ts`**: pass `executablePath: process.env.PUPPETEER_EXECUTABLE_PATH`
   into both `puppeteerArgs` (falls back to default locally when unset, so local
   dev is unchanged).
3. **package.json**: add `"start": "tsx app.ts"`.
4. **`.dockerignore`**: exclude `node_modules`, `.env`, `.npmrc`, logs.
5. **Railway setup** (user does in browser, I guide):
   - New project → Deploy from GitHub repo `dumprahul/notSlack`.
   - Root Directory = `tests/agent-mock`; builder = Dockerfile.
   - Env vars: `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN` (from local `.env`).
   - Deploy → check logs for "⚡️ agent-mock running".
6. **Commit + push** Dockerfile/.dockerignore/render tweak/start script to the
   repo (plain git, personal remote).

## Approaches considered
- **Railway + Dockerfile (CHOSEN):** runs Socket Mode as-is, Chromium reliable,
  stays warm → best judge experience.
- Render: free but sleeps when idle → cold-start timeouts for judges. Rejected.
- Serverless (Vercel/Lambda): needs HTTP rewrite + painful Chromium. Rejected.
- Platform buildpack (no Dockerfile): simpler but flaky Chromium. Rejected for
  reliability since judges trigger rendering.

## Left to the builder
- Exact apt package list for Chromium libs (standard Puppeteer-on-Debian set).
- Whether to pin Chromium vs. apt's current — use apt's `chromium` package.
- Node version (20 LTS, matches local).

## Risks
- Chromium memory on free tier: rendering is occasional + small; fine.
- Socket Mode single instance: do NOT scale to >1 replica (duplicate responses).
