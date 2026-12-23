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

A new wine gets a studio photo without extra work: the bottle cut out, with a soft shadow and a faint reflection.
The app first stores the member's own photo cropped to the label (the uncropped snapshot is never uploaded) and then
asks the server for a studio photo (`POST /studio-photo`). A wine added in a chat starts the same search. It takes up
to two minutes and goes on when the app is closed:

1. The page the label reader found is tried first. Otherwise Claude searches the web for shop pages with a bottle photo.
2. The `studio` function cuts the bottle out of a picture with a plain background and places it on the canvas.
3. Claude looks at the photo and the result: it must be this wine (another vintage is fine), one whole bottle, cleanly
   cut.
4. It may replace only the label the app has just stored. The database refuses it if anyone set, removed or put back
   the wine's photo, or corrected the producer, name or colour, since the search began. So a photo a member chose is
   never replaced. If nothing good is found, the cropped label stays.

It costs about $0.15 per new wine (15 trial searches: $0.06 to $0.28) and needs `ANTHROPIC_API_KEY`; without it
the cropped label stays. A member can start 30 photo fetches a day. The function logs
`studio-photo: started` and a line with counts and reasons at the end of each search. A wine page offers "Vaihda kuva" to take a new photo, pick one, or
remove it. Photos carry a kind (`web` or `own`) that decides how they are drawn.

The search (`studio-search`) and the cutting out (`studio`) are functions of their own, called only by our own code
with the service key. A Supabase worker has 2 s of computing time for everything it handles, so neither can stop the
chat, a label being read or a wine being saved. What the runtime stopped is tried once more. The image codecs are in
`supabase/functions/studio/codecs_wasm.ts` as text (files next to the code are not deployed with `--use-api`);
`scripts/embed-codecs.ts` writes it again after a codec update.

### Kuvaa pullo, Toiveet ja Juodut

The Tänään card "Kuvaa pullo" is one camera for every wine, owned or not. The photo is read once, and the
result screen shows the wine read-only (hero, facts, drinking window, pairings) with what the household already
knows about it: "Kellarissa N pulloa", "Toiveissa", "Juotu <date>" or "Ei kellarissa". From there: "Toiveisiin"
saves it to the wishlist, "Joimme tämän" records a tasting (for a wine with bottles in the cellar the app first
asks "Kellarista" or "Muualla"; "Kellarista" takes one bottle), and "Lisää kellariin" continues to the add form,
the duplicate check or the quantity step. Kellari has three views: Kellarissa (the cellar as before), Toiveet
(the wishlist) and Juodut (everything drunk, newest first, from the cellar or elsewhere). A wished wine's page
offers "Joimme tämän", "Poista" and "Ostettu – lisää kellariin".

Two tables hold this: `wishes` (an open wish per wine, closed when bottles are added or the wish is removed) and
`tastings` (a wine drunk somewhere other than from the cellar, with an optional note). A wine saved only as a wish or a
tasting has no stock events, so it stays out of the cellar lists. The chat has six tools for it: `add_to_wishlist`,
`list_wishlist`, `remove_from_wishlist`, `log_tasting`, `list_drunk` and `remove_tasting`. A scan counts as one label
read, so it shares the limit of 60 per member per day.

### Local Edge Function

Copy `supabase/.env.example` to `supabase/.env.local` (git-ignored) and fill in the values, then:

```bash
supabase functions serve wine-mcp --env-file supabase/.env.local
```

### End-to-end tests

Playwright drives the app in a 390 × 844 Chromium, in light and dark mode, against the **local** Supabase stack.
Before running, start the stack (`supabase start`) and serve the Edge Function (above); the suite refuses to run
against anything but `127.0.0.1` / `localhost`. It starts the dev server (port 5173) and a preview of the built app
(port 4173) itself, and creates a throwaway household with one member (random password) and two wines, and a second household with one
member and no wines. The label reader is mocked. One-time: `cd app && npx playwright install chromium`.

```bash
cd app && npm run e2e
```

## Viiniapuri

A chat in the app (Tänään, the main card "Mitä avataan tänään?", route `#/apuri`) that suggests bottles from the
cellar for a meal or an evening. The Edge Function route `POST /pairing` reads the cellar, lets Claude look at some
wines more closely (and search the web, if needed), and streams back the answer as server-sent events: the
status line, the answer text, then up to three proposal cards. The cards are built from the database at that moment;
only each card's label and reason come from the model. The model is `claude-sonnet-5-5` at low effort (the
`MODEL` constant in `supabase/functions/wine-mcp/pairing_agent.ts`). The server-side refusal fallback is not enabled
(the SDK offers it only on its beta interface), so a question the model declines shows "Vastausta ei saatu. Yritä
uudelleen.".

Limits: a message is 1-500 characters; 60 messages per member per day; 20 messages per conversation; at most three
cards (label up to 24 characters, reason up to 240, up to three follow-up suggestions of up to 28); 1 web search
per model step (at most four per message); at most four model calls and 60 seconds per message. Conversations are
stored on the server; once a conversation is 24 hours past its last message, it is removed the next time anyone
opens the chat.

It needs the `ANTHROPIC_API_KEY` function secret (the same one the label reader uses). Without it the chat answers
with an error and the rest of the app works as before. For a local run, put the key in the git-ignored
`supabase/.env.local` and serve the function with it: `supabase functions serve wine-mcp --env-file supabase/.env.local`.

### Live checks (paid)

`scripts/studio-live-check.ts` adds the wines of a JSON list to the local stack as a throwaway member, asks for their
studio photos as the app does, and saves the photos to a folder to look at (about $0.15 per wine; how to run it is at
the top of the file).

`scripts/pairing-live-check.ts` calls the real model, so it costs money (under a euro for a full run). Run it by hand.
It prints timings and counts only, never the key, a token or an answer.

- `spike`: one direct call to the Claude API with an `ANTHROPIC_API_KEY` in the environment; shows whether the answer
  written inside a tool call streams out as it is generated.
  ```bash
  deno run --allow-net --allow-env --env-file=supabase/.env.local \
    --config supabase/functions/wine-mcp/deno.json scripts/pairing-live-check.ts spike
  ```
- `timing`: signs in to the local stack as a throwaway member and asks the locally served `/pairing` ten fixed
  Finnish questions (five first questions, then a follow-up in each of those conversations). It prints, per question,
  the milliseconds to the first status, the first answer text and `done`, the model calls and whether cards came,
  then the medians against the targets (status under 1 s, first words within 5 s, done within 12 s, follow-ups within
  5 s). It refuses to run against anything but `http://127.0.0.1` or `http://localhost`. Serve the function with its
  output in a file and name the file so the model calls can be read from the function's own log lines:
  ```bash
  supabase functions serve wine-mcp --env-file supabase/.env.local > /tmp/wine-mcp.log 2>&1 &
  PAIRING_FUNCTION_LOG=/tmp/wine-mcp.log deno run --allow-net --allow-env --allow-run=supabase --allow-read \
    --config supabase/functions/wine-mcp/deno.json scripts/pairing-live-check.ts timing
  ```
  To compare with another model, change `MODEL` in `supabase/functions/wine-mcp/pairing_agent.ts` for the run only.

## Deploy

Production: Supabase project `mavnjqkekhfvzpwdupmc` (Wine inventory, Frankfurt) and GitHub Pages at
https://momoylinen.github.io/wine-inventory/.

### Every release, in this order

1. Database: `supabase db push` (the function and the app expect the new migrations).
2. Edge Functions: `supabase functions deploy studio studio-search --use-api`, then
   `supabase functions deploy wine-mcp --use-api` (it calls the other two).
   Check: `/functions/v1/wine-mcp/health` returns `{"ok":true}`.
3. Merge to `main`. The Pages workflow (`.github/workflows/pages.yml`) builds `app/` and copies `web/` next to it.
   Any push to `main` that touches `app/` or `web/` triggers it.

### Secrets

Set by the owner in the Supabase dashboard → Edge Functions → Secrets, never in the repo:

- `ANTHROPIC_API_KEY`: the label reader, the studio photo search and the Viiniapuri chat. Without it, label reading answers 503
  "Etiketin lukeminen ei ole käytössä." and the app offers the manual form; the chat answers with an error.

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
   # the first person of a household creates it:
   SUPABASE_SERVICE_ROLE_KEY=... deno run -A scripts/create-member.ts \
     --url https://mavnjqkekhfvzpwdupmc.supabase.co --name <Name> --email <email> \
     --household-name "<Household name>"
   # prints "Household <name>: <id>"; everyone else in it joins with that id:
   SUPABASE_SERVICE_ROLE_KEY=... deno run -A scripts/create-member.ts \
     --url https://mavnjqkekhfvzpwdupmc.supabase.co --name <Name> --email <email> \
     --household <household-id>
   ```
   Pass exactly one of `--household-name` and `--household`.
6. Keep-awake: `.github/workflows/keep-awake.yml` pings the health endpoint every Monday so the free
   project doesn't pause.

### Households

Each member belongs to one household (it never changes). A household has its own cellar; the wine catalog is shared.

| Data | Scope |
| --- | --- |
| Wines (facts, reference price, photo) and label photos | Shared catalog: any member finds and reads them |
| Edit history of a wine | Shared through the MCP `get_wine` tool (the app's wine page shows none); another household's edits appear as "Toinen talous" |
| Members, stock and events, reviews, wishes, tastings | Private to the household |
| Photo upload tokens, label-read counters, pairing chats | Private to the household |

When another household also uses a wine, changing its producer, name or vintage is refused (`shared_identity`);
other facts (grapes, region, price, photo) can still be edited by anyone.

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
