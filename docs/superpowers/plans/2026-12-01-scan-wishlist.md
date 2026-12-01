# Kuvaa pullo, Toiveet and Juodut Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One camera ("Kuvaa pullo") whose result can be saved to the cellar, to a household wishlist (Toiveet) or to a drunk log (Juodut), with Kellari showing all three and chat tools for the two new lists.

**Architecture:** Every saved scan is an ordinary `wines` row (zero stock) plus a row in a new `wishes` or `tastings` table, written only through `security definer` RPCs. `/read-label` adds a `match` for the exact-identity wine. The app's add flow gains a read-only `result` step; Kellari gets three views behind a segmented control; the wine page learns about open wishes and tastings.

**Tech Stack:** Supabase Postgres + pgTAP, Deno Edge Function (`wine-mcp`, zod tools), Svelte 5 + TypeScript + Vite PWA, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-scan-wishlist-design.md` (read it first; section numbers below refer to it). Visual source: `docs/design/viinikellari-canvas/Scan.dc.html` (boards S0–S8).

## Global Constraints

- All UI copy Finnish, exactly as the spec writes it ("Kuvaa pullo", "Tunnista mikä tahansa viini", "Ei kellarissa", "Kellarissa N pulloa", "Toiveissa", "Juotu 1.12.", "Kuvaa uusi", "Toiveisiin", "Joimme tämän", "Lisää kellariin", "Lisää pullo kellariin", "Kellarista", "Muualla", "Lisätty toiveisiin", "Lisätty juotuihin", "Otettu kellarista", "Poistettu toiveista", "Kumoa", "Ostettu – lisää kellariin", "Poista", "Poista toiveista", "Kellarissa · Toiveet · Juodut", "Ei toiveita vielä. Kuvaa pullo ja lisää se toiveisiin.", "Ei vielä juotuja viinejä.", "Ei hintaa", "Ei arviota", "Juotu muualla").
- Every new RPC: `language plpgsql security definer set search_path = ''`, first line `perform private.current_member_id()` (or use it), `revoke all … from public, anon`, `grant execute … to authenticated`. Tables: RLS on, select for members via `(select private.is_member())`, `revoke insert, update, delete, truncate … from anon, authenticated`.
- Errors are `raise exception '<code>' using errcode = 'P0001'`; new codes `wish_not_found`, `tasting_not_found`, `note_too_long`, `invalid_kind`, each with a Finnish text in `supabase/functions/wine-mcp/errors.ts` and `app/src/lib/errors.ts`.
- Notes ≤ 500 characters. Touch targets ≥ 44 px. Light and dark. Only `transform`/`opacity` animated.
- No change to the label reader prompt/model, no new secrets, no new rate limit; a scan is one `count_label_read`.
- One action → at most one toast (with "Kumoa"). No confirmation dialogs.
- E2E only against the local stack; the reader stays mocked.
- Work in the worktree `.claude/worktrees/scan-wishlist` on branch `feat/scan-wishlist`. Do not push, open a PR or touch production.

## Review Focus

1. **Two members wish the same wine at the same moment** → one open wish, both calls succeed (Task 1: catch `unique_violation` in `save_scan`, test calls it twice).
2. **Vintage mismatch** (reader says 2022, cellar has 2021 or NV) → no `match`, result says "Ei kellarissa", Lisää kellariin goes through today's duplicate step (Task 3 + Task 4 tests).
3. **Offline** → Toiveet and Juodut show the last loaded rows with the offline banner; the three result actions and Poista/Ostettu are disabled like today's add buttons (Task 8, Task 9 tests).
4. **Worst-case rows**: 120-character name, no vintage (NV), no price, no photo, no rating, note with line breaks → one-line ellipsis, placeholder thumbnail, "Ei hintaa"/"Ei arviota", no horizontal scroll (Task 8 component tests; e2e no-horizontal-scroll check in Task 10).
5. **Kumoa after the world moved on** (wish bought by another member before Kumoa on "Lisätty toiveisiin") → `remove_wish` on a closed wish answers `wish_not_found`, the toast shows its Finnish text, nothing else changes (Task 1 test, Task 6 test).

---

### Task 1: Tables and write RPCs for wishes and tastings

**Files:**
- Create: `supabase/migrations/20261205000001_scan_wishlist.sql`
- Create: `supabase/tests/database/15_scan_wishlist.test.sql`

**Interfaces:**
- Produces (SQL, all `public.` unless noted):
  - tables `wishes(id uuid pk default gen_random_uuid(), wine_id uuid not null → wines, member_id uuid not null → members, note text check (char_length(note) <= 500), created_at timestamptz not null default now(), closed_at timestamptz, closed_by uuid → members, closed_reason text check in ('removed','bought'))` with `unique index wishes_open_uniq on wishes (wine_id) where closed_at is null`; `tastings(id uuid pk, wine_id → wines, member_id → members, drunk_at timestamptz not null default now(), note text ≤ 500, created_at timestamptz not null default now(), undone_at timestamptz)`, index `(wine_id)` and `(drunk_at desc)` on tastings.
  - `private.has_stock_events(p_wine_id uuid) returns boolean` (any row in `events`).
  - `save_scan(p_kind text, p_wine_id uuid default null, p_wine jsonb default null) returns jsonb` → `{"wine_id", "wish_id" | "tasting_id", "created_wine": bool}`. `p_kind in ('wish','tasting')` else `invalid_kind`. With `p_wine`: same key whitelist, `missing_field`/`invalid_color`/`private.check_wine_values` as `add_bottles`; find by `identity_key` (any state, `merged_into is null`) else insert (catch `unique_violation` and re-select). A created wine logs `wine_edits(field 'created', new_value = the wine jsonb)`. Wish: existing open wish → return it. Tasting: always insert.
  - `remove_wish(p_wish_id uuid) returns jsonb {wish_id, wine_id}` (open wish only, else `wish_not_found`; sets `closed_reason 'removed'`, `closed_by`).
  - `reopen_wish(p_wish_id uuid) returns jsonb` (only `closed_reason 'removed'` and no other open wish for the wine, else `wish_not_found`).
  - `set_wish_note(p_wish_id uuid, p_note text) returns void` (blank → null; > 500 → `note_too_long`).
  - `undo_tasting(p_tasting_id uuid) returns jsonb {tasting_id, wine_id}` (caller's own, not undone, else `tasting_not_found`).

- [ ] **Step 1: Write the failing pgTAP test** `15_scan_wishlist.test.sql` (pattern of `12_photos.test.sql`, two members Alice/Bob + a non-member). Assertions:
  - `has_table('public','wishes')`, `has_table('public','tastings')`; RLS: Bob can `select` Alice's wish; `insert into public.wishes …` as authenticated throws `42501`; non-member sees 0 rows.
  - `save_scan('wish', null, '{"producer":"Scan Wine","color":"red","vintage":2022}')` → `created_wine = true`; same call again → same `wish_id`, `created_wine = false`, `count(*) from wines where producer='Scan Wine'` = 1.
  - Bob `save_scan('wish', <that wine_id>)` → Alice's `wish_id` (one open wish per wine).
  - `save_scan('tasting', <wine_id>)` twice → 2 rows in `tastings`.
  - `save_scan('other', …)` throws `invalid_kind`; `p_wine` without color throws `missing_field`; unknown key throws `unknown_field`.
  - `remove_wish` → closed, reason `removed`; second `remove_wish` throws `wish_not_found`; `reopen_wish` reopens; `set_wish_note` with 501 chars throws `note_too_long`, with `'  '` stores null.
  - Bob `undo_tasting(<Alice's tasting>)` throws `tasting_not_found`; Alice's own works and sets `undone_at`.
  - `wine_edits` has one `field = 'created'` row for the scanned wine.
- [ ] **Step 2: Run** `supabase db reset && supabase test db` — expected: 15 fails (missing tables/functions), others pass.
- [ ] **Step 3: Write the migration** with the tables, RLS block (same `do $$ … $$` shape as the schema migration) and the six functions above.
- [ ] **Step 4: Run** `supabase db reset && supabase test db` — expected: all pass.
- [ ] **Step 5: Commit** `feat(db): wishes and tastings tables with save_scan and their write RPCs`.

### Task 2: Cellar rules: buying closes a wish, reuse of never-stocked wines, hidden from lists

**Files:**
- Modify: `supabase/migrations/20261205000001_scan_wishlist.sql` (append `create or replace` of `add_bottles`, `undo_last`, `list_wines`, `list_inventory` — copy the latest bodies: `add_bottles` from `20261201000005_add_bottles_checks.sql`, `undo_last` from `20261130000006_review_fixes.sql`, `list_wines` from `20261202000001_photo_kind.sql`, `list_inventory` from `20261201000002_withdrawn_wines.sql`)
- Modify: `supabase/tests/database/15_scan_wishlist.test.sql`

**Interfaces:**
- Consumes: Task 1 tables and `private.has_stock_events`.
- Produces: `add_bottles` returns the same shape plus `"closed_wish_id": uuid|null`; `undo_last` of a purchase whose wish was closed by that purchase reopens it (wish gets `closed_by_event uuid` column, added here, set by `add_bottles`).

- [ ] **Step 1: Add failing assertions:**
  - wish-only wine (from `save_scan`), then `add_bottles(2, null, <same wine json>)` → `status 'created'` with the **same** `wine_id` (no `exact_duplicate`), wish closed `bought`.
  - `add_bottles(1, <wine_id>)` on a wine with an open wish → `closed_wish_id` = that wish; `undo_last()` → wish open again.
  - `list_wines(true)` does not return the wish-only wine nor a tasting-only wine; after a purchase it does.
  - `list_inventory()` does not return them either; `find_wines('Scan Wine')` does.
  - existing tests 02, 08, 09, 11 still pass (run the whole suite).
- [ ] **Step 2: Run** `supabase test db` — expected: the new assertions fail.
- [ ] **Step 3: Implement:** in `add_bottles` the unique-violation branch reuses the identity row when `private.is_withdrawn(v_old) or not private.has_stock_events(v_old)`; after inserting the purchase event, close the open wish of that wine (`closed_reason 'bought'`, `closed_by_event` = the event id). In `undo_last`, after undoing a purchase, reopen a wish with `closed_by_event = v_ev.id` unless another wish is open. `list_wines`/`list_inventory`: add `and private.has_stock_events(w.id)`.
- [ ] **Step 4: Run** `supabase db reset && supabase test db` — all pass.
- [ ] **Step 5: Commit** `feat(db): buying closes the wish, undo reopens it; never-stocked wines stay out of the cellar`.

### Task 3: Read RPCs: lists, match and the wine page

**Files:**
- Modify: `supabase/migrations/20261205000001_scan_wishlist.sql` (append; `get_wine` from `20261130000003_lookup_rpcs.sql`)
- Modify: `supabase/tests/database/15_scan_wishlist.test.sql`

**Interfaces:**
- Produces:
  - `list_wishes() returns table (wish_id uuid, wine_id uuid, producer text, name text, vintage int, color text, region text, label_photo_path text, label_photo_kind text, ref_price numeric, ref_price_source text, ref_price_url text, note text, added_by text, created_at timestamptz, in_stock int)`, open wishes, newest first.
  - `list_drunk(p_before timestamptz default null, p_limit int default 50) returns table (kind text /* 'cellar' | 'elsewhere' */, id uuid /* event or tasting id */, wine_id uuid, producer text, name text, vintage int, color text, label_photo_path text, label_photo_kind text, drunk_at timestamptz, member_name text, rating smallint, mine boolean)`: consume events (`type='consume'`, not undone, `drunk_at = occurred_at`) ∪ tastings (not undone), `drunk_at < coalesce(p_before, 'infinity')`, newest first, `limit least(p_limit, 100)`. Rating per spec §5 (event review, else that member's general review).
  - `scan_match(p_wine jsonb) returns jsonb`: `null` or `{"wine_id", "in_stock", "open_wish": bool, "last_drunk_at": timestamptz|null}` for the non-merged wine whose `identity_key` equals the key built from `p_wine` (same expression as `add_bottles`).
  - `get_wine` adds `"open_wish": {id, by, note, created_at} | null` and `"tastings": [{id, by, drunk_at, mine}]` (not undone, newest first).

- [ ] **Step 1: Add failing assertions:** `list_wishes()` returns the open wish with `added_by = 'Alice'` and not a removed one; `list_drunk()` returns a consume event as `kind 'cellar'` and a tasting as `'elsewhere'`, ordered by `drunk_at desc`, excludes undone of both, `mine` true only for the caller, rating = the drinker's review; `p_before` pages; `scan_match('{"producer":"Scan Wine","color":"red","vintage":2022}')` → the wine with `open_wish true`; with `"vintage":2021` → `null`; `get_wine` has `open_wish.by = 'Alice'` and one tasting.
- [ ] **Step 2: Run** `supabase test db` — new assertions fail.
- [ ] **Step 3: Implement** the four functions.
- [ ] **Step 4: Run** `supabase db reset && supabase test db` — all pass.
- [ ] **Step 5: Commit** `feat(db): list_wishes, list_drunk, scan_match; get_wine shows the wish and tastings`.

### Task 4: `/read-label` match and the chat tools

**Files:**
- Modify: `supabase/functions/wine-mcp/read_label_route.ts`, `read_label_route_test.ts`
- Modify: `supabase/functions/wine-mcp/tools.ts`, `tools_test.ts`, `errors.ts`

**Interfaces:**
- Consumes: `scan_match`, `save_scan`, `remove_wish`, `undo_tasting`, `list_wishes`, `list_drunk` (Tasks 1–3).
- Produces: read-label 200 body gains `match: { wine_id: string; in_stock: number; open_wish: boolean; last_drunk_at: string | null } | null` (a failed `scan_match` logs the error code only and answers `match: null`). Tools: `add_to_wishlist {wine_id?, wine?, note?}` (save_scan + set_wish_note when note), `list_wishlist {}`, `remove_from_wishlist {wine_id}` (finds the open wish via `list_wishes`), `log_tasting {wine_id?, wine?, note?, drunk_at?}`, `list_drunk {limit?}`, `remove_tasting {tasting_id}`. Exactly one of `wine_id`/`wine` is required (`Invalid input` otherwise).

- [ ] **Step 1: Write failing Deno tests:** read-label returns `match` from a fake `scan_match`; `match: null` when the rpc errors; each new tool calls the right rpc with the right args (fake `Db` as in `tools_test.ts`); `add_to_wishlist` with both `wine_id` and `wine` is an input error; `friendlyError('wish_not_found')` is Finnish.
- [ ] **Step 2: Run** `cd supabase/functions/wine-mcp && deno test -A` — new tests fail.
- [ ] **Step 3: Implement** (tool descriptions in English like the others; say "stock unchanged" for `log_tasting` and "use find_wines first").
- [ ] **Step 4: Run** `deno test -A` — all pass; `deno check index.ts` clean.
- [ ] **Step 5: Commit** `feat(server): read-label reports the exact match; wishlist and tasting tools for the chat`.

### Task 5: App API, types and error texts

**Files:**
- Modify: `app/src/lib/types.ts`, `app/src/lib/api.ts`, `app/src/lib/api.test.ts`, `app/src/lib/errors.ts`, `app/src/lib/errors.test.ts`

**Interfaces:**
- Produces (TypeScript):
  - `type ScanMatch = { wineId: string; inStock: number; openWish: boolean; lastDrunkAt: string | null }`; `ReadLabelResponse` (status `read`) gains `match: ScanMatch | null` (older server: `null`).
  - `type WishItem = { wishId; wineId; producer; name; vintage: number | null; type: WineType; region: string | null; photoUrl: string | null; photoKind: PhotoKind | null; price: { amount: number; source: string | null; url: string | null } | null; note: string | null; addedBy: string; createdAt: string; inStock: number }`.
  - `type DrunkItem = { kind: 'cellar' | 'elsewhere'; id; wineId; producer; name; vintage: number | null; type: WineType; photoUrl; photoKind; drunkAt: string; by: string; rating: number | null; mine: boolean }`.
  - `WineDetail` gains `openWish: { id: string; by: string; note: string | null; createdAt: string } | null` and `tastings: { id: string; by: string; at: string; mine: boolean }[]`.
  - api: `saveScan(kind: 'wish' | 'tasting', target: { wineId: string } | { wine: WineDraft & Partial<RefPriceFields> }): Promise<{ wineId: string; id: string; createdWine: boolean }>`, `removeWish(id)`, `reopenWish(id)`, `setWishNote(id, note)`, `undoTasting(id)`, `listWishes(): Promise<WishItem[]>`, `listDrunk(before?: string): Promise<DrunkItem[]>` (both sign photo URLs with `signMany`).

- [ ] **Step 1: Failing Vitest:** each method sends the right rpc name and args (fake client as in `api.test.ts`) and maps snake_case to the types above; `readLabel` without `match` yields `match: null`; `errorText('wish_not_found')` etc. return Finnish strings.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/api.test.ts src/lib/errors.test.ts` — fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — passes; `npm run check` clean.
- [ ] **Step 5: Commit** `feat(app): api for scans, wishes, tastings and the drunk list`.

### Task 6: Add flow: result step and its actions

**Files:**
- Modify: `app/src/lib/addFlow.ts`, `app/src/lib/addFlow.test.ts`

**Interfaces:**
- Consumes: Task 5 api.
- Produces: `Step` gains `'result' | 'quantity'`; state gains `match: ScanMatch | null`, `drinkChoice: boolean`, `buyWine: { wineId: string; title: string } | null`. After a read the step is always `'result'`. New methods: `toWish()`, `drank()` (opens `drinkChoice` when `match?.inStock > 0`, else logs a tasting), `drankFrom(where: 'cellar' | 'elsewhere')`, `closeDrinkChoice()`, `toCellar()`, `buy(wine: { wineId: string; title: string })` (enters `'quantity'` directly, for the wine page's "Ostettu"), `saveQuantity()`. Callbacks unchanged (`onSaved` closes the modal).
- Behaviour (spec §3–4): `toWish`/tasting → `api.saveScan(kind, match ? { wineId } : { wine: wineToSend() })`, toast "Lisätty toiveisiin"/"Lisätty juotuihin" with undo → `removeWish(id)`/`undoTasting(id)`, then `onSaved`; then `attachPhoto(wineId, source)` only when the wine has no photo (same check as `addToExisting`). `drankFrom('cellar')` → `api.drinkBottle(match.wineId)`, toast "Otettu kellarista", undo → `undoLast`. `toCellar`: no match → `'confirm'` (or `'duplicate'` when `candidates.length > 0`, as today); match not in stock → `'quantity'`; match in stock → `addBottles({ quantity: 1, wineId })` with today's toast. `saveQuantity` → `addBottles({ quantity, wineId })`.

- [ ] **Step 1: Failing tests** (fake api as in `addFlow.test.ts`): a read lands on `'result'` with `match`; `toWish` without match sends `{ wine }`, with match sends `{ wineId }`; toast text and undo call `removeWish` with the returned id; `drank` with `inStock 2` sets `drinkChoice` and calls nothing; `drankFrom('cellar')` calls `drinkBottle`; `drank` with `inStock 0` calls `saveScan('tasting', …)`; `toCellar` routes to `'confirm'`, `'duplicate'`, `'quantity'` or a direct add per the three cases; Kumoa failing with `wish_not_found` shows `errorText('wish_not_found')`; a late read after `retake` is still dropped.
- [ ] **Step 2: Run** `npx vitest run src/lib/addFlow.test.ts` — fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — passes.
- [ ] **Step 5: Commit** `feat(app): the add flow becomes a scan with a result and three actions`.

### Task 7: Result screen, drink choice sheet and the Tänään card

**Files:**
- Create: `app/src/components/ScanResult.svelte`, `ScanResult.test.ts`, `app/src/components/DrinkChoice.svelte`, `DrinkChoice.test.ts`
- Modify: `app/src/screens/AddWine.svelte`, `AddWine.test.ts`, `app/src/screens/Today.svelte`, `Today.test.ts`

**Interfaces:**
- Consumes: Task 6 state and methods; `FactsStrip`, `lib/facts.ts`, `lib/image.ts` `crop` (for the hero preview from `labelBox ?? frameBox`).
- Produces: `ScanResult` props `{ draft: Draft; price: RefPriceFields | null; match: ScanMatch | null; preview: string | null; busy: boolean; blocked: boolean; onwish; ondrank; oncellar; onretake }`. `DrinkChoice` props `{ onpick: (w: 'cellar' | 'elsewhere') => void; onclose }`, look of `PhotoSheet.svelte`.

- [ ] **Step 1: Failing component tests:** ScanResult shows "Ei kellarissa" with no match; "Kellarissa 2 pulloa" + "Teillä on tämä viini." + "Lisää pullo kellariin" with `inStock 2`; "Toiveissa" with `openWish`; "Juotu 1.12." with `lastDrunkAt`; buttons in order Toiveisiin, Joimme tämän, then the full-width primary; the price fact links to `ref_price_url`; missing values are left out. DrinkChoice: two buttons "Kellarista"/"Muualla", Escape and backdrop call `onclose`. AddWine renders `ScanResult` on `'result'` and a quantity-only screen on `'quantity'` (stepper + "Lisää N kellariin"). Today: card title "Kuvaa pullo", sub "Tunnista mikä tahansa viini".
- [ ] **Step 2: Run** `npx vitest run src/components/ScanResult.test.ts src/components/DrinkChoice.test.ts src/screens/AddWine.test.ts src/screens/Today.test.ts` — fails.
- [ ] **Step 3: Implement** (hero: studio panel, own photo cropped to the label drawn as `own`; back button "Kuvaa uusi" = `retake`; action bar = Wine page `.drinkbar` look with a 2-column grid, primary spans both).
- [ ] **Step 4: Run** — passes; `npm run check` clean.
- [ ] **Step 5: Commit** `feat(app): scan result screen, cellar-or-elsewhere choice, Kuvaa pullo on Tänään`.

### Task 8: Kellari views: segments, Toiveet, Juodut

**Files:**
- Modify: `app/src/stores/nav.ts`, `nav.test.ts`, `app/src/screens/Cellar.svelte`, `Cellar.test.ts`, `app/src/components/TabBar.svelte`
- Create: `app/src/stores/lists.ts`, `lists.test.ts`, `app/src/components/CellarSegments.svelte`, `app/src/components/ListRow.svelte`, `ListRow.test.ts`, `app/src/screens/Wishes.svelte`, `Wishes.test.ts`, `app/src/screens/Drunk.svelte`, `Drunk.test.ts`

**Interfaces:**
- Consumes: Task 5 `listWishes`, `listDrunk`.
- Produces: `NavState` gains `view: 'cellar' | 'wish' | 'drunk'` (meaningful on tab `cellar`); hashes `#/kellari`, `#/kellari/toiveet`, `#/kellari/juodut`; `goView(view)`; a wine opened from a view returns to it; the tab bar's Kellari opens the last view of the session. `stores/lists.ts`: `wishes` and `drunk` readable stores with `ensureLoaded()`, `refresh()`, `loadMore()` (drunk, by `before = last.drunkAt`), keeping the last rows when offline. `AddWine`'s `reload` also refreshes both. `ListRow` props `{ type: WineType; photoUrl; photoKind; title; sub; meta: Snippet; onopen }`.

- [ ] **Step 1: Failing tests:** nav parses the three hashes and `goView` writes them; back from a wine opened in Juodut returns to `#/kellari/juodut`; Cellar shows the segmented control with `aria-current` on the active one; Wishes renders rows (title with vintage or none, note in quotes instead of region, "Alko 26,98 €" or "Ei hintaa", added by), the empty text, and opens the wine on tap; Drunk groups by month header ("Joulukuu 2026"), shows stars or "Ei arviota" and the tag Kellarista/Muualla, loads more at the end; ListRow with a 120-character name and no photo stays one line with the type placeholder.
- [ ] **Step 2: Run** the new and changed tests — fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — passes; `npm run check` clean.
- [ ] **Step 5: Commit** `feat(app): Kellari shows Kellarissa, Toiveet and Juodut`.

### Task 9: Wine page for wishes and tastings

**Files:**
- Modify: `app/src/screens/Wine.svelte`, `Wine.test.ts`, `app/src/lib/history.ts`, `history.test.ts`, `app/src/stores/nav.ts` (route `#/osta/<id>` → add modal in buy mode), `app/src/screens/AddWine.svelte` (calls `flow.buy` when opened in buy mode)

**Interfaces:**
- Consumes: Task 5 `WineDetail.openWish`, `tastings`, `removeWish`, `reopenWish`, `setWishNote`, `undoTasting`, `saveScan`; Task 6 `buy`; Task 7 quantity screen.
- Produces: `openBuy(wineId: string)` in `nav.ts`.

- [ ] **Step 1: Failing tests:** stock 0 + open wish → pill "Toiveissa · Alice", the wish card with the note and an editable "Muistiinpano" (saves on blur via `setWishNote`), bottom bar [Joimme tämän] [Poista] + "Ostettu – lisää kellariin"; Poista → `removeWish`, toast "Poistettu toiveista", Kumoa → `reopenWish`; Ostettu → `openBuy(id)`; Joimme tämän → `saveScan('tasting', { wineId })`; stock 0 without a wish → pill "Ei kellarissa" and no bar; stock > 0 with a wish → the drink bar and a "Poista toiveista" text button; history merges tastings as "Juotu muualla · <name>" and the caller's own has "Poista" (`undoTasting`, toast + Kumoa calls `saveScan('tasting', { wineId })` again).
- [ ] **Step 2: Run** `npx vitest run src/screens/Wine.test.ts src/lib/history.test.ts src/stores/nav.test.ts` — fails.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` — passes; `npm run check` clean.
- [ ] **Step 5: Commit** `feat(app): the wine page handles wished and tasted wines`.

### Task 10: End-to-end, README and the full check

**Files:**
- Modify: `app/e2e/app.spec.ts` (the read-label mock gains `match`), `README.md` (section "Kuvaa pullo, Toiveet ja Juodut": what it does, the tables, the chat tools, that a scan counts as one label read)

- [ ] **Step 1: Write e2e tests** (mocked reader, local stack):
  - `(ab)` Tänään → Kuvaa pullo → result "Ei kellarissa" → Toiveisiin → toast "Lisätty toiveisiin" → Kellari → Toiveet shows the wine → open it → "Ostettu – lisää kellariin" → quantity 2 → Kellarissa shows it with 2 bottles and Toiveet is empty.
  - `(ac)` result → Joimme tämän → Juodut shows the wine with "Muualla"; Kumoa removes it.
  - `(ad)` a scan whose mock `match` is a seeded wine with stock → "Kellarissa N pulloa" → Joimme tämän → Kellarista → stock −1 and Juodut shows "Kellarista".
  - `(ae)` Toiveet and Juodut: no horizontal scroll, no English UI words, light and dark.
  - Existing `(e)`, `(f)`, `(m)`, `(n)` updated to pass through the result step ("Lisää kellariin").
- [ ] **Step 2: Run** with the stack up (`supabase start`, `supabase functions serve wine-mcp --env-file supabase/.env.local`): `cd app && npm run e2e` — expected: all pass (Tasks 1–9 are in); a failure is a bug in the owning task, fix it there.
- [ ] **Step 3: Full check:** `supabase db reset && supabase test db`, `cd supabase/functions/wine-mcp && deno test -A`, `cd app && npm test && npm run check && npm run build && npm run e2e` — all green.
- [ ] **Step 4: Commit** `test(e2e): scan to wishlist, tasting and drinking from the cellar; README`.
