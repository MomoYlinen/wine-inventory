# Wine Inventory

A home wine inventory you run from chat. Send a label photo to Claude, ChatGPT
or Gemini when you buy or drink a bottle, and the assistant updates the stock
through this MCP server. It runs on Supabase (Postgres, Auth, Storage, Edge
Functions).

- Design: [docs/2026-11-30-wine-inventory-design.md](docs/2026-11-30-wine-inventory-design.md)
- Phase 1 plan: [docs/superpowers/plans/2026-11-30-wine-inventory-phase1.md](docs/superpowers/plans/2026-11-30-wine-inventory-phase1.md)

## Local dev

Needs the Supabase CLI, Deno 2 and Docker (Docker Desktop or OrbStack).

```bash
supabase start          # local stack on http://127.0.0.1:54321
supabase db reset       # apply migrations from scratch
supabase test db        # database tests (pgTAP)
```

## Deploy

Production: Supabase project `mavnjqkekhfvzpwdupmc` (Wine inventory, Frankfurt) and GitHub Pages at
https://momoylinen.github.io/wine-inventory/.

1. Database: `supabase link --project-ref mavnjqkekhfvzpwdupmc`, then `supabase db push`.
2. Function settings:
   ```bash
   supabase secrets set \
     PUBLIC_FUNCTION_URL=https://mavnjqkekhfvzpwdupmc.supabase.co/functions/v1/wine-mcp \
     UPLOAD_PAGE_URL=https://momoylinen.github.io/wine-inventory/upload/ \
     WEB_ORIGIN=https://momoylinen.github.io
   supabase functions deploy wine-mcp
   ```
   Check: `/functions/v1/wine-mcp/health` returns `{"ok":true}`.
3. Web pages: pushing `web/` to `main` deploys them with `.github/workflows/pages.yml`
   (repo Settings → Pages → Source: GitHub Actions).
4. Supabase dashboard:
   - Authentication → OAuth Server: enable it, allow dynamic client registration,
     authorization path `/oauth/consent/`.
   - Authentication → URL Configuration: Site URL `https://momoylinen.github.io/wine-inventory`.
   - Authentication → Sign In / Providers: turn off "Allow new users to sign up".
5. Members (each person runs it and types their own password):
   ```bash
   SUPABASE_SERVICE_ROLE_KEY=... deno run -A scripts/create-member.ts \
     --url https://mavnjqkekhfvzpwdupmc.supabase.co --name <Name> --email <email>
   ```
6. Keep-awake: `.github/workflows/keep-awake.yml` pings the health endpoint every Monday so the free
   project doesn't pause.

## Connect Claude / ChatGPT / Gemini

## First load

## App (Viinikellari)

The phone web app (Svelte 5, TypeScript, Vite, installable PWA) lives in `app/`. It deploys to
GitHub Pages together with `web/`.

```bash
cd app
npm ci          # install
npm run dev     # dev server (uses the local Supabase stack on localhost)
npm test        # unit and component tests (Vitest)
npm run check   # svelte-check
npm run build   # production build into app/dist
```

### End-to-end tests

Playwright drives the app in a 390 × 844 Chromium, in light and dark mode, against the **local** Supabase stack.
Before running, start the stack (`supabase start`) and serve the Edge Function
(`supabase functions serve wine-mcp --env-file supabase/.env.local`); the suite refuses to run against anything
but `127.0.0.1` / `localhost`. It starts the dev server (port 5173) and a preview of the built app (port 4173) itself, and
creates a throwaway member with a random password and two wines. The label reader is mocked. One-time:
`cd app && npx playwright install chromium`.

```bash
cd app && npm run e2e
```
