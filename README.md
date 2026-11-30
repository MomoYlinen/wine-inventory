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

### Bottle photos

A new wine gets its picture without extra work. While the label is read, Claude also looks for a web
page with a clean bottle photo; after saving, the server fetches it once (`POST /photo-from-url`, at
most 30 fetches per member per day). If no photo can be fetched, the app stores the member's own photo
cropped to the label; the uncropped snapshot is never uploaded. A wine page offers "Vaihda kuva" to take
a new photo, pick one, or remove it. Photos carry a kind (`web` or `own`) that decides how they are drawn.

### Local Edge Function

Copy `supabase/.env.example` to `supabase/.env.local` (git-ignored) and fill in the values, then:

```bash
supabase functions serve wine-mcp --env-file supabase/.env.local
```

### End-to-end tests

Playwright drives the app in a 390 × 844 Chromium, in light and dark mode, against the **local** Supabase stack.
Before running, start the stack (`supabase start`) and serve the Edge Function (above); the suite refuses to run
against anything but `127.0.0.1` / `localhost`. It starts the dev server (port 5173) and a preview of the built app
(port 4173) itself, and creates a throwaway member with a random password and two wines. The label reader is
mocked. One-time: `cd app && npx playwright install chromium`.

```bash
cd app && npm run e2e
```

## Deploy

Production: Supabase project `mavnjqkekhfvzpwdupmc` (Wine inventory, Frankfurt) and GitHub Pages at
https://momoylinen.github.io/wine-inventory/.

### Every release, in this order

1. Database: `supabase db push` (the function and the app expect the new migrations).
2. Edge Function: `supabase functions deploy wine-mcp --use-api`.
   Check: `/functions/v1/wine-mcp/health` returns `{"ok":true}`.
3. Merge to `main`. The Pages workflow (`.github/workflows/pages.yml`) builds `app/` and copies `web/` next to it.
   Any push to `main` that touches `app/` or `web/` triggers it.

### Secrets

Set by the owner in the Supabase dashboard → Edge Functions → Secrets, never in the repo:

- `ANTHROPIC_API_KEY`: the label reader. Without it, label reading answers 503
  "Etiketin lukeminen ei ole käytössä." and the app offers the manual form.

### First-time setup

1. Link the project: `supabase link --project-ref mavnjqkekhfvzpwdupmc`.
2. Function settings (public values):
   ```bash
   supabase secrets set \
     PUBLIC_FUNCTION_URL=https://mavnjqkekhfvzpwdupmc.supabase.co/functions/v1/wine-mcp \
     UPLOAD_PAGE_URL=https://momoylinen.github.io/wine-inventory/upload/ \
     WEB_ORIGIN=https://momoylinen.github.io
   ```
3. GitHub: repo Settings → Pages → Source: GitHub Actions.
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

## Connect Claude / ChatGPT

Add a custom connector (MCP server) in the assistant with the function URL from `web/config.js`:

```
https://mavnjqkekhfvzpwdupmc.supabase.co/functions/v1/wine-mcp
```

The assistant opens the sign-in and consent page (`web/oauth/consent/`); sign in with the member's email and
password. The server then offers the tools in `supabase/functions/wine-mcp/tools.ts`: `find_wines`, `get_wine`,
`list_inventory`, `add_bottles`, `drink_bottle`, `review_wine`, `update_wine`, `merge_wines`, `adjust_stock`,
`undo_last`, `set_photo_from_url` and `get_photo_upload_link`.

## First load

The cellar starts empty. Add the bottles you already have one wine at a time: photograph the label in the app
(Lisää viini) or send the photo in chat ("Ostimme 2 pulloa tätä."), which calls `add_bottles`. A label photo
can be added later with `get_photo_upload_link` or `set_photo_from_url`.
