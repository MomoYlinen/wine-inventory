# Viinikellari PWA (phase 2): Design

Date: 2026-11-30
Status: approved by the user 2026-11-30
Builds on: [phase-1 design](../../2026-11-30-wine-inventory-design.md) (database, RPCs, MCP server, wine card)
Interactive design: canvas "Viinikellari PWA" (claude.ai artifact `C2wuHNWxp5R84scDKFtVBn`), prototype
artboard `Main.dc.html`. **The canvas is the visual source of truth**; this document is the behaviour and
build source of truth. Where they disagree, ask.
A copy of the prototype source is in the repo at `docs/design/viinikellari-canvas/Main.dc.html` (my call,
so the builder has it): its CSS holds the exact colours and glass values, its markup holds all Finnish
copy, and its `demo()` / `worst()` data are the test fixtures. Every other artboard on the canvas is this
same component opened in a given state.

## Intent

A phone app for the same two-person household. Chat (Claude via MCP) stays the main way to add, drink and
review. The app exists for two jobs and one shortcut:

1. **Do we have this?** In a shop, find out in seconds whether the bottle is already at home.
2. **What do we have?** Browse the cellar and open any wine's page: photo, specs, stock, both people's
   reviews, full history.
3. **Add a bottle from the app.** Photograph the label; Claude reads it through the server; check and save.

It is a **PWA**: installed from Safari to the home screen, no app store. Later phases add recommendations
("what should we open tonight?") into the same home screen.

## Scope

### Goals (this round)
- Login with the existing Supabase accounts (email + password); stays logged in.
- **Tänään** tab (home): main call-to-action card, quick actions, recently added.
- **Kellari** tab: search, type filters, finished-wines switch, type meter, wine grid grouped by type.
- **Wine page**: photo area in the wine-type colour, specs, drinking window, reviews, history, AI-data
  disclosure with "Tiedot oikein".
- **Add wine in the app**: camera → Claude reads the label (server side) → check/edit → save; duplicate,
  failure and manual-entry paths; undo after saving.
- Finnish UI. Light and dark mode following the phone. iOS-first, works on Android Chrome too.
- Installable, opens offline with the last loaded data (read-only).

- **Drink a bottle in the app** (added at the user's request): "Merkitse juoduksi" on the wine page,
  undo, then an optional review sheet (stars + note).

### Non-goals (this round)
- Editing wine details or reviews in the app (still in Claude). The wine page has no edit controls
  except "Tiedot oikein", "Merkitse juoduksi" and the review sheet that follows it.
- Recommendations / phase-3 chat. The main card's tap target is built so it can be repointed later.
- Push notifications, sharing, multiple households, statistics pages.
- Gemini support (not used for now).

### Anti-goals (failure even if it works)
- **The Anthropic API key or the service key anywhere in the app, the repo or GitHub Pages.**
- Feels like a website: browser chrome, jumpy layout, delayed taps, no motion.
- English text anywhere in the UI.
- A screen that goes blank on unusual data (see "Worst-case data").
- AI-filled data presented as checked fact.

## Constraints
- Hosting: the existing GitHub Pages site `https://momoylinen.github.io/wine-inventory/` (public repo).
  The OAuth consent page (`/oauth/consent/`) and label upload page (`/upload/`) already live there and
  must keep working.
- Backend: the existing Supabase project `mavnjqkekhfvzpwdupmc`, free tier. Reads and writes go through
  the existing RPCs with the user's own session (RLS, member check). Only the publishable key ships in the app.
- iOS Safari PWA limits: no SVG refraction in `backdrop-filter`, no Vibration API, storage may be evicted
  after weeks unused.
- The user sets `ANTHROPIC_API_KEY` themselves as a Supabase Edge Function secret. Nobody else handles the key.

## Approaches considered
1. **Plain HTML/JS, no build** (like the existing consent page). Lightest, but transitions, routing,
   service worker and install details all hand-built. Not chosen.
2. **Vite + Svelte + `vite-plugin-pwa`. Chosen** (my call; the user did not pick). Small fast bundle,
   app-like transitions are straightforward, the plugin generates manifest and service worker. Built and
   published to Pages by GitHub Actions.
3. **Ionic / Framework7 UI kit.** Native look out of the box, but heavy and generic for a handful of screens. Not chosen.

## Decisions made with the user
- PWA, not a store app. Scope: browse + wine pages + in-app add (via the user's Claude API key, server side).
- Finnish UI. Mobile-first, app-like.
- **iOS system backgrounds**, light and dark (`#F2F2F7` / `#000`, cards `#FFFFFF` / `#1C1C1E`).
- **Liquid glass only on floating controls**; content is plain grouped cards (decided after research:
  Safari cannot refract, and glass on plain backgrounds reads as grey boxes).
- **Colour by wine type**, controls neutral. **Brand colour: graphite** (`#1C1C1E` light, inverted to
  near-white in dark mode). Red wine keeps Bordeaux as its *type* colour.
- Types and colours: Punainen `#8E1D3A`, Valkoinen `#D2DB8E` (pale green-gold, changed so it reads apart from sparkling), Kuohuva `#D9B25F` **plus a bubble pattern** on its tiles and hero (a non-colour cue), Rosé `#F09A8A`,
  Oranssi `#D9773A`, Jälkiruokaviini `#C98A1E` (text-on-colour values in the prototype CSS `.t-*`).
- Tabs **Tänään** and **Kellari** (specific names over "Koti/Viinit").
- Home page is a stack of independent cards so new features slot in as cards.
- Motion as specified below; worst-case data fixes from the break-ui pass; Apple-design review fixes.
- **Undo of a brand-new wine removes the wine.** A wine whose every stock event is undone is hidden
  everywhere: lists, search, "Näytä loppuneet", and the duplicate guard (so re-adding the same label creates
  it fresh). Nothing is hard-deleted.
- **Adding a bottle to an existing wine never replaces its photo.** The in-app label photo is stored only
  when the wine has no photo yet.

## Design

### Screens and navigation
```
Login ──▶ Tänään ◀──tab──▶ Kellari
            │  └─ Lisää viini (full-screen modal) ─┐
            │                                      │
            └────────────▶ Viinin sivu ◀───────────┘ (push; back returns to where you came from)
```
- **Login**: app icon, "Viinikellari", one iOS-style grouped field card (Sähköposti / Salasana as two
  54 px rows split by an inset hairline, placeholders as visible labels with real hidden labels), and the
  primary "Kirjaudu" button below the card. The block sits slightly above centre. **Nothing else on the
  screen** (the user's rule: give no clues about what to log in with): no tagline, no helper text, no
  mention of Claude or which account to use, no decoration. The same rule covers errors: one generic
  message whether the email or the password is wrong, never "no such user". Inline error between the
  fields and the button
  ("Syötä sähköposti ja salasana." / "Väärä sähköposti tai salasana."). After login → Tänään.
- **Tänään**: greeting + large title; profile button (M) opens a small menu anchored to it
  ("Kirjautuneena: <nimi>", "Kirjaudu ulos"). Cards, top to bottom:
  1. Main card "Mitä avataan tänään?" + "N pulloa · N viiniä kellarissa" → opens Kellari (later: recommendations).
     Empty cellar: "Kellari on tyhjä" → opens Lisää viini.
  2. Quick actions: "Lisää viini" (→ add flow), "Onko meillä?" (→ Kellari with search focused).
  3. "Viimeksi lisätyt" (3 latest purchases).
- **Kellari** (layout "K1 Hylly", picked by the user from three variants): large title, sticky glass
  search + chips (Kaikki, Punaiset, Valkoiset, Kuohuvat, Roseet, Oranssit, Jälkiruoka), then:
  - a slim summary: "N pulloa · N viiniä" and a 6 px **type meter** (one bar, segments in the type colours,
    sized by bottles in stock, largest first). No stat cards.
  - wines **grouped by type**: a header per type (colour dot, plural type name, "N pulloa"), groups ordered
    by bottles in stock (largest first); inside each group a **two-column grid of tiles**. A tile has no
    card frame: a 172 px art block (radius 22) in the type colour, then the name (max 2 lines) and the
    region below it. On the art: the **vintage in large numerals** bottom-left ("NV" when there is none), a
    large cropped bottle silhouette as a faint watermark bottom-right, and a smoked pill top-left with the
    stock ("24 pulloa", "1 pullo", "Loppunut"). With a label photo, the photo fills the art block
    (contain, on the type colour) and replaces the numerals and watermark; the stock pill stays.
  - inside a group: in stock first, then alphabetical (fi).
  - "Näytä loppuneet" switch; finished wines stay in their type group, faded.
  Search is accent-insensitive over name + origin.
- **Ready-to-drink ("juomavalmis") exists only on the wine page** (decided by the user): the Juomaikkuna
  row under the facts strip (left out when the window is unknown). There is no ready filter, count, shelf, label or sort anywhere else in the app.
- **Viinin sivu**: full-bleed hero in the type colour (label photo when present: shown whole,
  `object-fit: contain`, never cropped), floating glass back button labelled with the screen it returns to,
  stock pill on the hero; title, origin, then a **facts strip** (replaces the old pills): equal columns
  between two hairlines, each with a small label, a 14 px semibold value and an optional sub-line, in this
  order — Tyyppi (short name: Punainen / Valkoinen / Kuohuva / Rosé / Oranssi / Jälkiruoka) · Alkoholi
  ("14 %") · **Hinta** ("32,90 €", sub-line = source: "Alko", "Tallink Silja" or "Ostohinta"). A column
  with no data is left out. **Under the strip, the drinking window has its own full-width row** (the
  user's call): "Juomaikkuna" on the left, "2025–2035 · Juomavalmis" on the right, with the status coloured
  (green "Juomavalmis", amber "Kypsyy vielä" / "Ohi parhaan"). Unknown window → no row.
  Then the **description as
  plain text straight on the page background** (17 px, no card and no heading — the user's call), then the
  cards Tiedot, Arviot, Historia. The description is `wines.description` (Claude's short tasting
  description); over 200 characters it clamps to 4 lines with "Näytä enemmän" / "Näytä vähemmän"; no
  description → nothing shown.
  **Tiedot card** (redesigned, then hardened with break-ui; reference build with all guards and the
  worst-case fixtures: `docs/design/tiedot-card-test.html`). Three sections, each left out when empty,
  hairlines only between sections that exist:
  - **Rypäleet**: a 6 px blend bar plus a list (name left, share right, a colour dot tying a row to its
    bar segment). Rules: no shares at all → no bar and no numbers, names only; bar shows the 4 largest
    grapes in the type colour stepping toward neutral grey (visible in light and dark), everything else as
    one grey "muut" segment; shares summing under 97 % add the missing part to "muut" (so "Sangiovese
    60 %" never looks like 100 %); 0 % or missing share → no number, not in the bar; shares formatted in
    Finnish ("87,5 %", non-breaking, never wrapping); long names wrap; more than 6 grapes → 6 rows +
    "Näytä kaikki (N)".
  - **Tyyli**: plain text.
  - **Sopii ruoalle**: chips (radius 14 so a two-line chip still reads); blank and repeated entries
    dropped, first letter capitalised.
  - Nothing in any section → the card shows only "Tarkempia tietoja ei vielä ole. Pyydä Claudea
    täydentämään ne."
  **Footer under the card** (not inside it): "Clauden täydentämä" + " · hinta tarkistettu <pvm>" when a
  reference price exists, with the "✓ Tiedot oikein" button; after checking it becomes a green
  "✓ Tarkistettu" (+ the same date) with no button. Shown only when there is a description or any spec.
  Historia shows 5 latest + "Näytä kaikki (N)".
  **Drink**: a floating glass bar at the bottom holds the primary button "Merkitse juoduksi" (hidden when
  stock is 0; no confirmation dialog — forgiveness via undo instead). Tap → stock −1 immediately
  (`drink_bottle`), toast "Merkitty juoduksi: <viini>" with **Kumoa** (`undo_last`), and a review sheet
  rises: "Miltä viini maistui?", five 48 px stars, optional note, "Tallenna arvio" (`review_wine` on that
  bottle) / "Ohita". Undo closes the sheet. Saving with neither stars nor note just closes it.
- **Lisää viini** (modal from the bottom): A1 camera (frame guide, shutter, "Valitse kuvista", Peruuta) →
  A2 "Claude lukee etikettiä…" → A3 check form (Tuottaja, Viinin nimi, Vuosikerta, Alue, type chips,
  quantity stepper, "Lisää N pulloa kellariin") or A4 "Tämä viini on jo kellarissa" ("Lisää 1 pullo samaan
  viiniin" / "Se on eri viini") or A5 "Etikettiä ei tunnistettu" ("Ota uusi kuva" / "Täytä tiedot itse").
  After saving: toast "Lisätty: … · N pulloa" with **Kumoa** (4.5 s).
- **Tab bar**: floating glass pill at the bottom on Tänään and Kellari; hidden on the wine page and in the modal.

### Visual system
- Font: system (`-apple-system`, SF). Large titles 34/28 px weight 700, tracking −0.02em; body 15–17 px;
  captions 12–13 px. **Use `rem` in the real app** so the phone's text size setting scales layout.
- Surfaces: system background + grouped cards (radius 18), separators inset like iOS lists.
- **Glass recipe** (floating controls only: search, chips, profile button, back button, tab bar, menu, toast):
  `backdrop-filter: blur(10px) saturate(190%) brightness(1.06)`, light fill (`rgba(255,255,255,.42)` light /
  `rgba(120,120,128,.18)` dark), 1 px gradient rim (bright top-left/bottom-right), faint inner bottom shadow,
  soft drop shadow. Sticky bars get a blurred, fading scroll edge instead of a divider.
- **Glass over the wine photo / type colour** (back button, stock pill on the hero, camera "Peruuta"):
  smoked glass, not the light recipe — dark tint `rgba(22,22,24,.34)` with a white top gloss, `blur(14px)
  saturate(140%)`, bright top rim, white text. It stays readable over any type colour and over real label
  photos (which are often white), and it doesn't turn into a saturated solid pill over a flat colour.
- Chips: 36 px tall glass pills (tap area extended to 44 px), 14 px medium text, a 9 px **dot in the type
  colour** before each type's label (same colours as the meter, so the chips double as its legend;
  "Kaikki" has no dot). Selected chip: graphite fill (`--on-bg`) with inverse text, dot kept.
- Primary buttons: graphite fill (`--on-bg`) with inverse text.
- Status colours: ok `#1E7B34`/`#30D158`, warning `#9A4B00`/`#FF9F0A`, stars `#B7790F`/`#FFD60A` (light/dark).
- Touch targets ≥ 44 × 44 px everywhere.
- Accessibility modes: `prefers-reduced-transparency` → glass becomes solid card; `prefers-contrast: more`
  → solid surfaces with 1.5 px borders and full-contrast secondary text; `prefers-reduced-motion` below.

### Motion
| What | How | Values |
|---|---|---|
| Open wine page / back | Grows out of the tapped tile (Kellari) or thumbnail (Tänään) and shrinks back into it; the screen below stays still; no tile on screen → grow/shrink from 94 % with a fade. See `2026-11-30-wine-page-zoom-design.md` | open 720 ms, close 400 ms, fallback 250 ms, `cubic-bezier(0.32,0.72,0,1)` |
| Bottle dive (`web` photo) | Dives toward the label (scale 1.9) and pulls back to the whole bottle | 1350 ms, peak at 42 % |
| Wine page parts | Rise 10 px and fade in, one after another, once the pull-back is under way | 320 ms ease-out, 40 ms apart, from 567 ms (160 ms without a dive) |
| **Drag back (real app)** | From the left edge, or down on the photo at the top of the page: the page shrinks toward its tile (scale to .8 over 260 px, follows 35 % of the finger); past 65 px (with the flick projected) it closes into the tile, else springs back | spring bounce 0, 0.35 s |
| Tänään arrival (once per app launch) | The shelf's light fades up, the bottles rise from the middle outwards, then Viiniapuri, the quick cards and the recent shelf rise in. Waits for the shelf photos (or 600 ms). See `2026-11-30-home-shelf-design.md` | glow 1.1 s; bottles 0.8 s `cubic-bezier(0.23,1,0.32,1)`, 80 ms apart; parts 360 ms from 450 ms, 70 ms apart |
| Shelf bottle tap | The bottle lifts with a pool of light under it, the others dim, its name tag rises above it; the tag opens the wine page (zoom from that bottle) | lift 18 px, 450 ms ease-out; tag 350 ms |
| Opening Viiniapuri from Tänään | The shelf hops in a wave, a ring bursts from the field, the chat floods out of the field as a growing circle, the field docks into the chat's composer, the chat's parts rise in | hop 550 ms, 40 ms apart; ring 700 ms; flood 700 ms `cubic-bezier(0.77,0,0.175,1)` from 160 ms; dock 750 ms drawer curve; parts from 600 ms |
| Add modal open / close | Rises from the bottom, leaves the same way | 500 ms, same curve |
| **Swipe down to close modal (real app)** | 1:1 drag, rubber-band past the top, momentum projection (`d = 0.998`) to decide close | spring damping 1.0 / 0.8 after a flick |
| Add steps | Cross-fade | 200 ms `cubic-bezier(0.23,1,0.32,1)` |
| Reading label | Light sweep across the photo while waiting | 1.4 s linear loop |
| Toast | Drops from the top, leaves upward | 400 ms ease |
| Profile menu | Scales from the M button (origin top right) | 200 ms, scale .95 → 1 + fade |
| Press | Buttons scale to .97 on press (not list rows: rows highlight) | 160 ms |
| Switch | Knob slides | 200 ms |
| Tabs, chips | **No motion on content**; chip colour fades | 150 ms |
Reduced motion: slides, the wine page zoom, the Tänään arrival and the Viiniapuri opening become 200 ms fades (no dive, no rising parts, no lift, no hop or ring, no drag back), the sweep stops, no press scaling.
Tool: CSS transitions / `@starting-style` for state changes; Motion (`motion` npm) springs for the two gestures.

### Copy rules
- All UI text in Finnish, as in the prototype. Singular/plural: pullo/pulloa, viini/viiniä,
  juomavalmis/juomavalmista. Dates `d.m.yyyy`. Percent with a space: `14 %`.
- Empty states: empty cellar, filter with no wines, search with no hits each have their own text (prototype).
- Never show "Juo milloin vain" for an unknown drinking window: show no badge.

### Worst-case data (must hold)
Missing region/country/specs, empty cellar, one wine, 300 wines, long names with the same prefix
(vintage shown on its own line), 13-grape blends, long reviews by long-named members, reviews without
stars, 22+ history entries, long unbreakable search. The prototype's "Testidata" switch (demo / worst /
empty / one / huge) is the reference; the real app keeps these as test fixtures.

### Data and backend
Reads (user session, RLS):
- **New RPC `list_wines(p_include_finished boolean)`**: one row per unmerged wine with everything the
  list and home need (name parts, vintage, colour, region, stock, `specs_verified`,
  `label_photo_path`, last purchase date). Same security pattern as phase 1 (definer + member check), pgTAP-tested.
- `get_wine` (exists) for the wine page. Photos: signed URLs (1 h), batched for the list.
Writes (all existing RPCs): `add_bottles` (with the duplicate guard), `update_wine({specs_verified:true})`
for "Tiedot oikein", `drink_bottle` + `review_wine` for drinking and the review sheet, `undo_last` for Kumoa, label photo via `create_photo_upload_token` + the existing
`/wine-mcp/upload` endpoint.

**Changed: fully-undone wines are hidden** (new migration, affects chat too): a wine counts as
"withdrawn" when it has stock events and all of them have `undone_at` set. `find_wines`, `list_inventory`,
the new `list_wines` and the duplicate guard inside `add_bottles` skip withdrawn wines; `add_bottles` with
the same identity then reuses the withdrawn row (its `identity_key` is still unique) by adding a fresh
purchase event, which makes it visible again. `get_wine` by id still works. pgTAP: add → undo → not found
by `find_wines`, not in `list_wines(true)`; add same wine again → `created`/`added` without
`possible_duplicates`, one `wines` row.

**Label photo rule**: after A3 "Lisää … kellariin" for a *new* wine, the app uploads the captured photo
through the existing token + `/wine-mcp/upload` path. After A4 "Lisää 1 pullo samaan viiniin" it uploads
only if `label_photo_path` is null.

**New: reference price** (asked by the user: "show pricing if we can get it from the Alko or Tallink
Silja website"). Findings (2026-11-30): neither shop offers a price feed or API; Alko's old downloadable
price list appears to be gone, alko.fi answers automated visitors with a bot challenge, and its terms allow
viewing for private use. So **the server never scrapes either site and never works around bot protection.**
Instead the price is looked up once, by Claude's own web search, when a wine is added:
- New nullable columns on `wines`: `ref_price numeric(10,2)`, `ref_price_currency text`,
  `ref_price_source text` (`alko` | `tallink_silja`), `ref_price_url text`, `ref_price_checked_at date`.
  Settable through `update_wine` (logged in `wine_edits`) and returned by `get_wine`.
- **Language:** the MCP server instructions and the label-reading prompt both say: write style, pairings
  and the description **in Finnish** (grape names stay in their original form). Found by break-ui: Claude
  otherwise saves "lamb, mushrooms" from an English chat and English leaks into the Finnish app.
- **In chat (MCP):** the server instructions gain a step: after adding a new wine, search for its current
  price on alko.fi or Tallink Silja's shop pages and save it with `update_wine`; skip silently if not found.
- **In the app:** the `read-label` function enables the Anthropic API's web search tool for one extra
  lookup of the same two sites and returns the price with its source URL, or nothing.
- **Display rule:** Hinta shows `ref_price` with its source when present; otherwise the latest purchase
  price the household recorded (`events.price`, sub-line "Ostohinta"); otherwise no Hinta column. A
  reference price is a snapshot from `ref_price_checked_at`; the wine page shows that date in the footer
  under the Tiedot card ("… · hinta tarkistettu 30.11.2026"). No automatic refresh in this round.
- A price is only saved when the page clearly matches producer, wine and vintage (or the wine is NV);
  otherwise nothing is saved. Never guess a price.

**New: label reading** — Edge Function route `POST /wine-mcp/read-label` (member JWT required):
1. App downsizes the photo (long edge ≤ 1568 px, JPEG) and posts it.
2. Function calls the Anthropic Messages API with the image and a tool schema returning
   `{producer, name, vintage, color, country, region, appellation, grapes, abv, style, drink_from,
   drink_until, pairings, description, is_wine_label, confidence}`; key from secret `ANTHROPIC_API_KEY`.
   Model: current Claude Sonnet (5.5) for vision quality/cost.
3. Function runs `find_wines` on the result and returns `{wine, candidates}`; `is_wine_label=false` or
   low confidence → the A5 failure screen.
4. Specs come back in the same call, so the check screen says what Claude filled
   (prototype copy "täydennetään tallennuksen jälkeen" becomes "Claude täydensi myös …").
5. Limits: 10 MB upload max, 60 reads per member per day (new small counter table), errors mapped to
   Finnish messages. Cost roughly 1–2 c per photo.

### Auth
`supabase-js` email + password, session persisted (same origin as the consent page, so the OAuth consent
step is already logged in). Sign-ups stay disabled. A logged-in non-member sees
"Tällä tunnuksella ei ole pääsyä viinikellariin." and a logout button.

### PWA, build, hosting
- Source in `app/` (Vite + Svelte + TypeScript). `base: '/wine-inventory/'`.
- Manifest: name "Viinikellari", `display: standalone`, `theme_color`/`background_color` follow the
  graphite/system colours, icons 192/512 + maskable + `apple-touch-icon`, iOS status-bar meta, safe-area insets.
- Service worker (`vite-plugin-pwa`, auto-update): precaches the app shell; **must not intercept
  `/wine-inventory/oauth/` and `/wine-inventory/upload/`** (navigate-fallback denylist).
- Offline: last successful list and opened wine pages cached locally; banner
  "Ei yhteyttä – näytetään viimeksi haetut tiedot"; add flow disabled offline.
- Pages workflow builds `app/`, then copies `web/` (consent, upload, config) into the output.

### Testing
- Unit (Vitest): search normalisation, sorting, plurals, date/percent formatting, type mapping, vintage split.
- Component tests with the worst-case fixtures (all five datasets render; no crash on nulls).
- pgTAP for `list_wines` and the read-limit counter; Deno tests for `read-label` with a fake Anthropic API.
- Playwright at 390 × 844, light and dark, against the local Supabase stack: login, browse, search,
  wine page, add (mocked reader), undo.
- Manual on an iPhone: install to home screen, gestures, offline, text size, reduce motion/transparency.

## Left to the builder
- Svelte store/routing structure; component boundaries.
- Exact prompt and tool schema wording for label reading; confidence threshold.
- Offline cache mechanism (IndexedDB vs Cache API).
- Icon artwork (graphite with a bottle mark, as on the login screen).
- Whether the gesture springs use Motion or a small hand-written spring.
