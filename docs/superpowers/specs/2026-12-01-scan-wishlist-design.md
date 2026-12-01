# Kuvaa pullo: scan any bottle, Toiveet (wishlist) and Juodut (drunk log)

Status: approved by the user 2026-12-01 (checked by a reviewer). "My call" marks choices the user did not make.
Visual source: canvas "Viinikellari PWA" (claude.ai artifact `C2wuHNWxp5R84scDKFtVBn`), row
"Kuvaa pullo – tunnista, toivo, muista juodut", boards S0–S8. All boards are one component, `Scan.dc.html`; **a
copy is in the repo** at `docs/design/viinikellari-canvas/Scan.dc.html`. The boards show layout and copy; sizes,
colours and glass come from the app's existing screens (wine page, Tänään cards, tab bar), not from the board CSS.
Builds on: `2026-11-30-wine-pwa-design.md` (add flow, camera), `2026-11-30-wine-photos-design.md` (studio photos,
`web`/`own`, photo-from-url), `2026-11-30-home-shelf-design.md` (Tänään).

## Intent

The household wants to photograph **any** bottle (in a shop, a restaurant, at a friend's) and get its information
back, then keep it: as something to **buy later** (Toiveet) or as something they **drank** (Juodut). Toiveet is
mainly a buy-later list. Juodut should let them look back at every wine they have drunk.

The user's rule: **keep the UX simple, not too much feedback.** One camera, one result screen, one tap per action,
at most one toast.

Success: from Tänään, one tap opens the camera; a photo gives a result that looks like a wine page within the
label reader's usual time; one tap saves it to Toiveet, Juodut or the cellar; Kellari shows all three lists.

### Goals
1. "Lisää viini" becomes **"Kuvaa pullo"**: the same camera, a new read-only **result** screen with three actions.
2. The result says when the wine is already known (in the cellar, wished, or drunk) and links to its page.
3. **Toiveet**: a household list; remove an item, or buy it (it moves into the cellar through the normal add).
4. **Juodut**: every bottle drunk, from the cellar and elsewhere, newest first, grouped by month.
5. Chat (MCP) tools for the wishlist and the drunk log.

### Non-goals
- No new kind of paid call: a scan is one label read (existing `/read-label`).
- No separate scan history: a scan that is not saved leaves nothing behind.
- No price tracking, shop availability or alerts; no per-member private lists.
- The label reader, the camera and the add form are reused as they are, apart from what is listed here.

### Anti-goals (a failure even if it works)
- Two camera buttons that do nearly the same thing.
- Confirmation dialogs, extra sheets or more than one toast after an action.
- A wished or tasted wine showing up in the cellar list, the Tänään shelf or Viiniapuri's proposals as if owned.
- Duplicate wine rows: scanning a wine that already exists must attach to that row.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| **A One camera (user's pick)** | "Kuvaa pullo" replaces "Lisää viini"; the result offers Kellariin / Toiveisiin / Joimme tämän | One button, one flow; adding to the cellar costs one more tap |
| B Separate Scan button | "Skannaa" next to "Lisää viini", add flow unchanged | Two buttons that both photograph a label; the user must choose before shooting |
| C Floating scan button everywhere | A camera button over every screen | Always reachable, but clutters the wine page and the chat |

Data (my call): **every saved scan is a row in `wines`** (with zero stock), plus a small row in a new `wishes` or
`tastings` table. Alternative considered: a separate `scanned_wines` table holding the wine as JSON. Rejected: it
would need its own photo storage, its own duplicate matching, its own page and its own path into the cellar. A
`wines` row reuses `find_wines`, `photo-from-url`, the wine page, reviews and `add_bottles` as they are.

## Design

### 1 Tänään (board S1)
The left quick card changes: icon camera (as the wine page's "Vaihda kuva"), title **"Kuvaa pullo"**, sub
**"Tunnista mikä tahansa viini"**. It opens the add route (`#/lisaa`) as today. The empty-cellar call to action and
the Kellari empty note keep their text but open the same flow.

### 2 Capture and reading
Unchanged: `LabelCamera` with the frame guide, then the reading state, then `/read-label` (one read against the
existing 60 per member per day). "Unreadable" and errors go to the existing failed screen; its "Täytä itse"
(manual form) still leads to adding to the cellar only.

### 3 Result screen (boards S2, S3, S7)
A new step `result` in the add flow, after reading, replacing the direct jump to `confirm` / `duplicate`. It is
drawn like the wine page, read-only:
- **Hero**: the studio panel. Before saving there is no stored photo, so it shows the member's own photo cropped to
  the label (from `label_box` / the frame guide), drawn like an `own` photo; when the reader found a
  `photo_page_url`, no fetch happens before saving (my call: the fetch is tied to a wine row and counts against
  the 30 a day).
- **Badge** bottom left of the hero (glass, as the stock pill): see "Known wine" below; otherwise **"Ei kellarissa"**.
- Title (Instrument Serif), origin line, the facts strip (Tyyppi, Rypäleet, Alkoholi, and the Alko/Tallink price
  with "Katso →" linking to `ref_price_url` when there is one), the drinking window row, the description, and a
  "Sopii" card with the pairings. Missing values are left out, as on the wine page.
- **Back** button top left: **"Kuvaa uusi"**, back to the camera (retake). Swipe down closes the flow as today.
- **Action bar** (glass, fixed at the bottom like the drink bar), user's layout: **two buttons side by side, one
  full-width below**:
  - **[Toiveisiin]** (heart icon) and **[Joimme tämän]** (glass icon): secondary.
  - **[Lisää kellariin]**: primary, full width.

#### Known wine (board S3)
The server picks a **match** among the reader's candidates: a candidate whose identity (`private.norm` of producer
and name, plus vintage or NV, the `identity_key` rule) equals the read wine's. At most one can match. With a match:
- Badge by priority: in stock → **"Kellarissa N pulloa"** (green dot); else an open wish → **"Toiveissa"**; else a
  tasting or a consume event → **"Juotu"** with the last date (e.g. "Juotu 1.12."). A match with none of these
  (withdrawn) shows "Ei kellarissa".
- A card row under the origin line: **"Teillä on tämä viini." / "Avaa viinin sivu"** (in stock), or
  **"Toiveissa." / "Avaa viinin sivu"**, or **"Olette juoneet tämän." / "Avaa viinin sivu"**. It opens the wine page.
- All three actions act on the matched wine (`wine_id`); no new row is created.
- Primary button text: **"Lisää pullo kellariin"** when in stock, else "Lisää kellariin".

Candidates that are similar but not the same identity are shown as today's duplicate choice only when the member
presses Lisää kellariin (the existing `duplicate` step). Toiveisiin and Joimme tämän with non-matching candidates
create a new wine row (`add_bottles`-style `confirm_new`); my call, because asking would be the extra feedback the
user does not want, and `merge_wines` exists for the rare mistake.

### 4 Actions
Each action is one tap, then **one toast with "Kumoa"**, then the flow closes back to where it was opened.

| Action | Server | Toast | Kumoa |
|---|---|---|---|
| Toiveisiin | `save_scan(p_kind 'wish', p_wine_id or p_wine)` | "Lisätty toiveisiin" | `remove_wish(id)` |
| Joimme tämän, wine not in stock | `save_scan(p_kind 'tasting', …)` | "Lisätty juotuihin" | `undo_tasting(id)` |
| Joimme tämän, matched wine **in stock** | user's choice: a small sheet with two options, **"Kellarista"** / **"Muualla"** (and a cancel by tapping outside). Kellarista → `drink_bottle(wine_id)` (today's "Merkitse juoduksi", no review sheet); Muualla → tasting as above | "Otettu kellarista" / "Lisätty juotuihin" | `undo_last` / `undo_tasting(id)` |
| Lisää kellariin | no match: the existing `confirm` step (the edit form, quantity), then `add_bottles` as today (with today's duplicate step for similar candidates); a match not in stock (wished, tasted or finished): the quantity choice only, `add_bottles(n, wine_id)`, as "Ostettu" (my call: the wine's details are already stored and edited on its page); a match in stock: `add_bottles(1, wine_id)` directly | today's toast | today's `undo_last` |

The toast leaves the user where they were (Tänään or Kellari), my call: jumping to the list would be more motion
than the user wants. After a save the app runs the **photo step of today's add flow** for the saved wine: fetch
`photo_page_url` via `POST /photo-from-url`; if that fails or there is none, upload the member's own photo cropped
to the label (`onlyIfEmpty`). Same code path, same limits.

Toiveisiin on a wine that already has an open wish does nothing new and shows the same toast (idempotent). Each
"Muualla" adds a tasting (drinking a wine twice is two tastings). The Kellarista / Muualla sheet appears only for a
wine with bottles in the cellar (user: "it depends, was the bottle from our cellar"); everywhere else Joimme tämän
means "drank it elsewhere" with no question. The sheet reuses the look of the wine page's photo sheet
(`PhotoSheet.svelte`).

### 5 Kellari: three views (boards S4, S6, S8)
Under the "Kellari" title a segmented control **Kellarissa · Toiveet · Juodut** (my call for the control's look:
the boards' pill segments). Routes: `#/kellari`, `#/kellari/toiveet`, `#/kellari/juodut`; the tab bar's Kellari
opens the last used view in the session (my call). The Kellarissa view is today's cellar, unchanged.

**Toiveet** (S4): open wishes, newest first. A row: the studio thumbnail (type colour stripe), name + vintage,
"region · type" or, when the wish has a note, the note in quotes; then the price ("Alko 26,98 €" / "Ei hintaa")
and who added it. Tap → the wine page. Empty: one line "Ei toiveita vielä. Kuvaa pullo ja lisää se toiveisiin."
No swipe actions (my call: the wine page has the buttons).

**Juodut** (S6): one list, newest first, month headers ("Joulukuu 2026"). Rows come from two places:
consume events of the cellar (not undone) and tastings (not undone). A row: thumbnail, name + vintage,
"date · member", the stars of **the member who drank it** (my call: for a consume event, the review tied to that
event, else that member's general review of the wine; for a tasting, that member's general review; else
"Ei arviota"; no schema change to `reviews`), and a tag
**Kellarista** or **Muualla**. Tap → the wine page. Paged by 50 (my call). Empty: "Ei vielä juotuja viinejä."

### 6 Wine page for a wished or tasted wine (board S5)
The same wine page. Differences when stock is 0:
- Hero pill: **"Toiveissa · <member>"** with an open wish, else **"Ei kellarissa"** (today it says "0 pulloa").
- With an open wish that has a note, a card under the origin line: "<member> · <date>" and the note.
- History lists tastings too: "Juotu muualla · <member>" with the date. The caller's own tasting row has a small
  "Poista" text button (`undo_tasting`, toast + Kumoa), so a wrong entry can be removed later (my call).
- A wished wine that is **in stock** (Toiveisiin on an owned wine = "buy more"): the normal drink bar stays; the
  wish card shows "Toiveissa · <member>" with a "Poista toiveista" text button (my call).
- Bottom bar with an open wish, same 2 + 1 layout: **[Joimme tämän] [Poista]**, full width **"Ostettu – lisää
  kellariin"**. Poista → `remove_wish`, toast "Poistettu toiveista" + Kumoa (`reopen_wish`). Ostettu → the add
  form's quantity step for this wine (no edits; same `add_bottles(n, wine_id)`), then today's toast.
- No open wish and stock 0: no bottom bar (as today).
- The wish note is edited from the wine page: a "Muistiinpano" row in the wish card (my call; one text field,
  max 500 characters). Adding a note is not part of the scan result (keeps it one tap).

### 7 Buying closes the wish
Any `add_bottles` purchase on a wine with an open wish closes that wish (`closed_reason 'bought'`), in the same
transaction. `undo_last` of that purchase reopens it. So "Ostettu", buying it in Alko and scanning again, or telling
the chat "ostin sen" all clear Toiveet the same way.

### 8 Where saved wines must not appear
Wines with no stock events at all (wish- or tasting-only) are not in the cellar list, **including "Näytä
loppuneet"**, the Tänään shelf, "Viimeksi lisätyt" or Viiniapuri's cellar (my call: they were never in the cellar).
The app calls `list_wines(true)` and filters in the client, so `list_wines` itself must leave these wines out
(and the Kellari empty state must not say "Kaikki pullot on juotu" because of them). They **are** found by
`find_wines` (so a scan or an add matches them) and by `get_wine`.

`add_bottles` today raises `exact_duplicate` when the identity exists and is not withdrawn. It must also **reuse a
wine that has no stock events at all** (a wish- or tasting-only wine) the same way it reuses a withdrawn one, so
adding a wished wine through the old manual path cannot fail.

## Data (migration `20261205000001_scan_wishlist.sql`)

```
wishes   id uuid pk, wine_id → wines, member_id → members (who added), note text (≤ 500),
         created_at, closed_at, closed_by → members, closed_reason text check in ('removed','bought')
         unique (wine_id) where closed_at is null          -- one open wish per wine, shared by the household
tastings id uuid pk, wine_id → wines, member_id → members, drunk_at timestamptz default now(),
         note text (≤ 500), created_at, undone_at
```
RLS on, select for members (`private.is_member()`), no direct writes, as the other tables. Every write is a
`security definer` RPC with `set search_path = ''`, `revoke … from public, anon`, `grant … to authenticated`:

- `save_scan(p_kind text, p_wine_id uuid default null, p_wine jsonb default null)` → `{wine_id, wish_id | tasting_id,
  created_wine boolean}`. With `p_wine`: the same key whitelist and `private.check_wine_values` as `add_bottles`;
  find-or-create by identity (reuse the identity row whatever its state). Records a `wine_edits` row
  (`field 'created'`, my call) when it creates a wine.
- `remove_wish(p_wish_id)`, `reopen_wish(p_wish_id)` (only a wish closed as `removed`, and only if the wine has no
  other open wish), `set_wish_note(p_wish_id, p_note)`.
- `undo_tasting(p_tasting_id)`: the caller's own tasting only.
- `list_wishes()` and `list_drunk(p_before timestamptz default null, p_limit int default 50)`: rows the two views
  need, including the thumbnail path/kind, price, member name and the caller's rating.
- `scan_match(p_wine jsonb)`, or the same logic inside `/read-label`: the match and its state for the result.
- `add_bottles` and `undo_last`: wish closing / reopening (section 7) and the reuse rule (section 8).
- `get_wine`: adds `open_wish {id, member, note, created_at}` and tastings in `events`/history.

Errors use the existing codes and Finnish messages (`lib/errors.ts`); new ones: `wish_not_found`,
`tasting_not_found`, `note_too_long`.

### Label read response
`/read-label` adds `match: { wine_id, in_stock, open_wish: boolean, last_drunk_at } | null` next to `candidates`.
No other change; the count against the daily limit is unchanged.

## Chat (MCP) tools
New, in `tools.ts`, same style as the existing ones (Finnish-friendly descriptions, `find_wines` first):
- `add_to_wishlist { wine_id? , wine? , note? }`
- `list_wishlist {}`
- `remove_from_wishlist { wine_id }`
- `log_tasting { wine_id?, wine?, note?, drunk_at? }` ("we drank this elsewhere"; stock unchanged)
- `list_drunk { limit? }`
- `remove_tasting { tasting_id }` (the caller's own)
`drink_bottle` stays the cellar path. `undo_last` stays stock-only (my call); the chat can call
`remove_from_wishlist` or `remove_tasting` explicitly.

## Constraints
- Finnish UI copy, as written above. Touch targets ≥ 44 px. Light and dark.
- No change to the label reader prompt or model; no new secrets; no new rate limit.
- The e2e suite runs only against the local stack; the label reader stays mocked there.

## Testing
- pgTAP (`supabase/tests/database/15_scan_wishlist.test.sql`): RLS (members read, nobody writes directly),
  `save_scan` find-or-create and idempotent wish, one open wish per wine, purchase closes and undo reopens,
  `add_bottles` reuses a wish-only wine, wish-only wines hidden from `list_wines` but found by `find_wines`,
  `list_drunk` merges consume events and tastings and leaves out undone ones, undo/remove permissions.
- Deno: `/read-label` `match`; the new MCP tools.
- Vitest: add-flow `result` step and actions; Kellari segments and routes; Toiveet/Juodut rows (worst case: long
  names, no price, no photo, no rating).
- Playwright: Tänään → Kuvaa pullo → result → Toiveisiin → Toiveet shows it → wine page → Ostettu → in the cellar;
  result → Joimme tämän → Juodut shows "Muualla"; a scan of an owned wine shows "Kellarissa", and its Joimme tämän →
Kellarista lowers the stock and shows "Kellarista" in Juodut.

## Left to the builder
Component split, store shape, exact SQL for the list RPCs, whether the match lives in SQL or the Edge Function,
icons (inline stroke SVG like the rest of the app), and animation of the segment switch (none or a quick fade,
reduced-motion safe).
