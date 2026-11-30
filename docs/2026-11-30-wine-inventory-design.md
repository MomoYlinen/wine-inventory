# Home Wine Inventory: Design

Date: 2026-11-30
Status: draft, waiting for approval

## Intent

A household of two keeps 40–50 bottles of wine at home, several of them
repeats of the same wine. They want an inventory they run through chat. Each
time they buy or drink a bottle, they send a label photo to an AI assistant
(Claude, ChatGPT or Gemini), and the assistant updates the stock through an
MCP server.

Why they want it:

1. **No duplicate buying.** In a shop, snap a label and ask "do we already
   have this?". The answer comes back like "yes, 2 bottles".
2. **A record of every wine.** Each wine gets full specs (a product page) and
   a history of what was bought and drunk, with each person's rating and note.
3. **Later: choose a wine for tonight.** Phase 3 adds an AI chat in their own
   app. It needs the specs, ratings and notes collected from day one.

## Phases

| Phase | What | In this design? |
|---|---|---|
| 1 | Hosted MCP server and database. Add, drink, look up and review wines from Claude, ChatGPT or Gemini. | **Yes, build this** |
| 2 | Own app to browse inventory, with a page per wine and history | No. Only shapes the data model and login |
| 3 | AI chat in the app: "pick a wine for tonight" | No. Only shapes the data model |

## Goals (phase 1)

- Add bottles from a label photo, with the AI filling in full specs.
- Before adding anything, always check whether the wine already exists, and
  add to that wine's count instead of creating a near-duplicate.
- Drink a bottle: subtract one from the stock. Each person can leave their own
  review (1–5 rating and a note) for it. Both are optional; the assistant asks.
- Each new wine gets a bottle photo from the internet automatically. The
  assistant finds the wine's web page, the server saves its photo, and the
  photo is shown in the chat for a yes/no check.
- Look up stock by photo or name ("do we have this?") without changing anything.
- Full history of every change, to stock and to wine details: what, when, who.
- Works from Claude, ChatGPT and Gemini (see "Assistant support" for limits).
- First load of the existing 40–50 bottles works from shelf photos of
  several bottles at once, with the user confirming the list.

## Non-goals

- Spirits, beer, cider. **Wine only**, counted in whole bottles. No fill levels.
- **Storage locations.** One home, one collection. No rack, fridge or cellar fields.
- The phase-2 app and the phase-3 chat (only the data and login must be ready for them).
- More than one household.
- Collection valuation, market prices, Vivino/Wine-Searcher integrations,
  barcode scanning.

## Anti-goals (failure even if it "works")

- The same wine saved twice under slightly different names.
- Stock that silently goes wrong, with no way to see why.
- History that gets lost: nothing is ever hard-deleted.
- Daily use that needs a dashboard or SQL. Daily use is chat only.

## Constraints

- Hosted online on **Supabase**, the user's **personal** account, free tier.
  Expected volume: under 100 wines, a few hundred events per year.
- Must be a remote MCP server (Streamable HTTP over HTTPS), reachable from
  Claude, ChatGPT and Gemini custom connectors.
- The assistants cannot pass the photo file itself to an MCP tool; they read
  the label and send text. Saving a label photo needs a separate upload path.
- Supabase free projects pause after 7 days with no activity. Something must
  keep the project awake.
- Free Supabase accounts allow 2 active projects. The personal account needs
  a free slot.

## Approaches considered

1. **Supabase: Postgres, Storage and Auth, with the MCP server as an Edge
   Function. Chosen.** One database and one login serve all three phases.
   Cost €0. Trade-off: the MCP server is custom code, and the free tier
   pauses when idle.
2. **Cloudflare Workers + D1 + R2.** Most mature remote-MCP tooling, €0, never
   pauses. Not chosen: user accounts for phase 2 must be built by hand, and
   D1 is weaker for phase-3 queries.
3. **Notion database plus official Notion connectors.** About an hour of setup,
   with product pages for free. Not chosen: nothing enforces "check before
   adding" or correct counts, and it's a dead end for the phase-2/3 app.

## Decisions made with the user

- Supabase, personal account.
- Wine only.
- One home, no storage locations.
- One row per wine, with a count. Repeats raise the count.
- Store full specs per wine so a product page is possible.
- Full history. Each person can leave their own rating (1–5) and note.
- Assistants: Claude, ChatGPT and Gemini.
- Phase 2 app and phase 3 AI chat come later.
- Bottle photos are fetched from the internet, with upload as the fallback.

## Assistant support (checked 2026-11-30)

| Assistant | Custom MCP server | Notes |
|---|---|---|
| Claude | Works on web, desktop and phone | The free plan allows one custom connector. |
| ChatGPT | Developer mode, set up on the web | Paid plan needed. Whether write actions work on the phone app, and on which plans, is unclear. Sources disagree. |
| Gemini | "Custom apps" in the consumer app, since mid-2026 | Reported as limited to some regions/plans (US and Google AI Pro mentioned). It may not be available to you yet. |

The server follows the MCP standard, so Gemini and ChatGPT phone use work
as soon as those apps allow it, with no change on our side. **Claude is the
reference client:** everything is tested there first.

## Design

### Login (my call: OAuth through Supabase Auth)

Each person has a Supabase Auth user (email login). When they add the
connector in Claude/ChatGPT/Gemini, the app opens a browser login page.
After login, the assistant gets a token tied to that person. Supabase Auth's
OAuth 2.1 server provides this.

Why this and not a secret token in the URL: Gemini's connector flow expects
a browser approval step, and OAuth is the standard all three accept. The
same login becomes the phase-2 app login, so it is built once. It costs about
half a day more than a URL token.

### Data model (Postgres)

**`members`**: the people in the household.
- `id`, `user_id` (Supabase Auth user), `name`, `created_at`

**`wines`**: one row per distinct wine. *Distinct = same producer + wine name +
vintage.* Different vintages are different wines (my call: vintage changes the
drinking window and the taste).
- Identity: `producer`, `name` (cuvée, may be empty), `vintage` (nullable for
  non-vintage), `color` (red / white / rosé / sparkling / sweet / orange)
- Origin: `country`, `region`, `appellation`
- Specs: `grapes` (jsonb list of `{grape, percent?}`), `abv`, `style` (short text,
  e.g. "medium-bodied, dry"), `drink_from`, `drink_until` (years),
  `pairings` (text[]), `description` (short tasting profile)
- `specs_verified` (bool, default false). The AI-filled specs are a best
  guess until a person confirms them.
- `label_photo_path` (Storage path, nullable)
- `merged_into` (nullable `wine_id`). Set when this row was a duplicate.
  Merged wines are hidden from search and lists but never deleted.
- `created_at`, `updated_at`

**`events`**: append-only stock history. Stock is calculated from here.
- `id`, `wine_id`, `member_id`, `type` (`purchase` / `consume` / `adjust`),
  `qty_delta` (int; + for purchase, − for consume, ± for adjust),
  `price` and `currency` (purchase, optional), `store` (purchase, optional),
  `note` (e.g. reason for an adjust), `occurred_at` (defaults to now),
  `created_at`, `undone_at` (nullable)
- Undo sets `undone_at`. It never deletes.

**`reviews`**: one person's opinion of one bottle.
- `id`, `wine_id`, `member_id`, `event_id` (the consume event it belongs to,
  nullable for a general review), `rating` (1–5, nullable), `note` (nullable),
  `created_at`, `updated_at`
- One review per person per consume event (unique `event_id` + `member_id`).
  Both people can review the same bottle.

**`wine_edits`**: append-only log of changes to a wine's details.
- `id`, `wine_id`, `member_id`, `field`, `old_value` (jsonb), `new_value` (jsonb), `created_at`

**`wine_stock`** (view): `wine_id`, `in_stock` = sum of `qty_delta` over events
where `undone_at is null`.

Stock can never go below zero: a consume on a wine with 0 in stock is refused
with a clear message.

### Duplicate guard (enforced by the server, not left to the AI)

- `pg_trgm` fuzzy search on producer + name, with vintage compared separately.
- `add_bottles` with *new* wine details first runs the same similarity search
  on the server. If a close match exists, it refuses and returns the
  candidates. The assistant must then pass `wine_id` of the match, or repeat the
  call with `confirm_new: true` after the user says it is a different wine.

### MCP tools

| Tool | Does |
|---|---|
| `find_wines` | Fuzzy search by text (what the AI read off the label). Returns matches with stock and vintage. Read-only. Used for "do we have this?". |
| `get_wine` | Full specs, stock, history and reviews for one wine. |
| `list_inventory` | Everything in stock, optionally filtered (color, region, grape, ready to drink now). |
| `add_bottles` | Purchase: `wine_id` *or* full new-wine details, plus `quantity`, optional `price`, `store`. Runs the duplicate guard. |
| `drink_bottle` | Consume one: `wine_id`, optional `rating` and `note` (the caller's review). |
| `review_wine` | Add or edit the caller's review. Defaults to the latest consume of that wine, so the second person can rate the same bottle. |
| `update_wine` | Fix specs. Can set `specs_verified`. Every change goes to `wine_edits`. |
| `merge_wines` | Fold a duplicate into the real wine: move its events and reviews across and set `merged_into`. Asks the user to confirm first. |
| `adjust_stock` | Correction after a recount, with a reason note. |
| `undo_last` | Undo the caller's most recent stock event. |
| `set_photo_from_url` | Takes a web page or image link for that wine, saves the bottle photo to Storage, and returns the photo into the chat for checking. |
| `get_photo_upload_link` | Fallback: a one-time link to a small upload page, for wines with no photo online. |

Tool descriptions tell the assistant to: search before adding; fill specs
from the label and its own wine knowledge; ask for a rating and note after a
drink; confirm the list before any bulk add.

### First load (40–50 bottles)

No special tool. The user sends shelf photos with several bottles in each. The
assistant lists what it sees with counts, the user corrects it, and then it
calls `find_wines` / `add_bottles` for each. A recount later uses the same
flow with `adjust_stock`.

### Bottle photos (decided with the user: fetch from the internet first)

**Main path, `set_photo_from_url`:**
1. After creating a new wine, the assistant uses its own web search to find
   the wine's page (the producer's site or a wine shop).
2. It calls `set_photo_from_url(wine_id, url)`. The URL can be a page or a
   direct image link.
3. The server fetches it. For a page, it takes the page's main share image
   (`og:image`, then `twitter:image`). It saves a copy to the private Storage
   bucket at `labels/<wine_id>.<ext>`, so a dead link later breaks nothing.
4. The tool returns the image itself into the chat. The assistant and user
   check it's the right wine and vintage. If not, the assistant tries another
   page, and the new photo replaces the old one.

Safety limits on fetching: http/https only; no localhost or private-network
addresses; images only (jpeg, png, webp, avif); 10 MB max; 10-second timeout;
3 redirects max.

Why this way: €0, no extra account or API key. Google's and Bing's search
APIs are closed to new users, and paid image-search APIs often return the
wrong vintage anyway. Vivino and similar have no public API.

**Fallback, `get_photo_upload_link`:** for wines with no photo online. It
creates a short-lived, single-use token and returns a link to a tiny upload
page, which stores the image at the same Storage path.

Photos are copies from other sites, for private household use only. They
are not to be published.

A wine works without a photo.

### Keeping the free project awake

A weekly scheduled job (e.g. GitHub Actions cron) calls a `health` endpoint
that runs a trivial query. That counts as database activity and stops the
7-day pause.

### Phase 2/3 readiness

- Row Level Security on all tables from day one, readable and writable only
  by logged-in household members. The phase-2 app uses the same login.
- Reviews, notes and drink dates are what phase 3 uses to suggest wines
  ("you both gave this a 5").

## Left to the builder

- MCP library choice for the Edge Function (official TypeScript SDK or
  a lighter one), as long as it speaks Streamable HTTP and the OAuth flow.
- Exact similarity threshold for the duplicate guard (tune on real data).
- The upload page's look (one file input and a button is enough).
- Scheduler for the keep-awake ping.
- Whether `add_bottles` also takes a list, for faster first loads.
- Deployment: decided in the plan. Either deploy into the personal account
  for the user, or give them step-by-step setup.

## Addendum (2026-11-30): wine card in chat (MCP Apps)

Decided with the user after seeing a mockup: the server ships one MCP Apps view,
`ui://wine-inventory/wine-card` (`text/html;profile=mcp-app`), shown inline in Claude and ChatGPT
(Gemini is not used for now; it keeps the text answer).

- Shown **after** saving, never as a confirm-before step (duplicates are already guarded; Undo is one tap).
- Tools that render it: `add_bottles`, `drink_bottle`, `review_wine`, `find_wines`, `get_wine`,
  `set_photo_from_url`.
- Full card (add, look up, photo): photo, name and vintage, region, color, abv, stock, grapes, style,
  drinking window (+ "ready now"), pairings, last purchase; badges for what happened and
  "Specs not checked". Compact row (drink, review): stock left and everyone's ratings.
  Possible duplicates: the candidate list.
- Buttons: **Looks right** → `update_wine {specs_verified: true}`; **Wrong photo** → sends a chat
  message asking for another page; **Undo** → `undo_last`. The card refreshes itself with `get_wine`.
- The card data travels in `structuredContent.card`, not in the text the model reads.
- Photos load from Supabase signed URLs, so the view's CSP allows the project URL as a resource domain.
