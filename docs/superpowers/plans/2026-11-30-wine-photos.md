# Bottle Photos (web photo, cropped label, studio look) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new wine gets a clean picture on its own (a product photo fetched from the web, otherwise the user's photo cropped to the label, never the raw snapshot), the wine page and tiles show photos in the "studio" look, and the user can replace or remove a photo.

**Architecture:** The label reader returns two more facts: a page that shows the bottle and where the label sits in the user's photo. After a wine is saved, the app asks a new Edge Function route to fetch the web photo (reusing the existing `fetchPhoto`), and falls back to uploading its own crop. A new `label_photo_kind` column tells the app how to draw a photo. Crop maths and the photo-choice order are pure, tested modules; components only draw.

**Tech Stack:** as the PWA: Supabase Postgres (pgTAP), Deno Edge Function, Svelte 5 + TypeScript + Vitest + Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-wine-photos-design.md`. Visual source: `PhotoLooks.dc.html` on the design canvas, boards PB1–PB4 (its CSS has the exact values: panel gradients, 6 px stripe, light glass, 204 × 252 card, shadows).

## Global Constraints

- **Never store or show the raw snapshot.** A photo taken by the user is stored only after it was cropped (to `label_box`, else to the frame guide). A photo picked in "Valitse kuvista" on the wine page is the one exception: the user chose that exact picture.
- **One ordinary request for a web photo; no retry, no workaround** when a site refuses. The server's existing URL rules (`isAllowedUrl`, real-image check, 10 MB) apply unchanged.
- No secret in the app or repo. Nothing is hard-deleted (replaced or removed photo files stay in storage).
- All UI text Finnish, exactly: "Vaihda kuva", "Lisää kuva", "Ota uusi kuva", "Valitse kuvista", "Poista kuva", "Kuva vaihdettu", "Kuva poistettu", "Kumoa", "Kuvaa ei voitu tallentaa. Yritä uudelleen."
- Look B values: panel `#FFFFFF → #E6E6EC` (light) / `#EDEDF0 → #CDCDD4` (dark); stripe 6 px in the type colour; `web` photo contained, 300 px tall on the wine page, `mix-blend-mode: multiply`; `own` photo 204 × 252 card, radius 14, `object-fit: cover`. Wines without a photo look exactly as today.
- Database house rules as before (`security definer`, `set search_path = ''`, member check first, revokes, `P0001` codes). Sizes in `rem`, touch targets ≥ 44 px, animate only `transform`/`opacity`.
- Existing behaviour that must not change: the price is accepted only from alko.fi / Tallink Silja hosts; "add to existing" never replaces a photo; "Juomavalmis" only on the wine page.

## Review Focus

1. **A web photo of the wrong thing** (the page's main image is a logo or a banner). Expected: still stored (we cannot tell), but the user can fix it in two taps with "Vaihda kuva". Pinned in Task 7 (replace flow) — no automatic check.
2. **`label_box` that is nonsense** (outside the image, tiny, zero size). Expected: ignored; the frame crop or no photo is used. Pinned in Tasks 2 and 4.
3. **The web fetch is slow or hangs.** Expected: the save toast is not delayed, and after 15 s the app falls back to its own crop. Pinned in Tasks 3 and 5.
4. **User edits producer/name/vintage after the read.** Expected: the found web photo is dropped with the price (it belonged to another identification). Pinned in Task 5.
5. **Photo fails to load on the phone** (expired link, offline). Expected: the tile and hero fall back to the colour look, including the vintage numerals. Pinned in Task 6.

---

## File Structure

```
supabase/migrations/20261202000001_photo_kind.sql      column, set/clear/restore photo, list_wines, fetch counter, whole-year check
supabase/tests/database/12_photos.test.sql
supabase/functions/wine-mcp/
  label_reader.ts (+test)      photo_page_url, label_box, unrestricted search
  upload.ts tools.ts           storeLabelPhoto(kind), unique file key
  photo_route.ts (+test)       POST /photo-from-url
  read_label_route.ts index.ts response fields, routing
app/src/lib/ types.ts api.ts image.ts addFlow.ts names.ts (+tests)
app/src/components/ LabelCamera.svelte PhotoSheet.svelte WineTile.svelte (+tests)
app/src/screens/ AddWine.svelte Wine.svelte Today.svelte
app/src/stores/ wines.ts session.ts (+tests)            the open review items
app/src/styles/tokens.css                               --studio-a, --studio-b
app/e2e/app.spec.ts  README.md
```

Shared types (extend `app/src/lib/types.ts`; the server mirrors them):

```ts
export type PhotoKind = 'web' | 'own';
export interface Box { x: number; y: number; w: number; h: number }      // fractions 0–1 of the image
// WineListItem gains:  photoKind: PhotoKind | null   (null with a photo = draw as 'own')
// ReadLabelResponse 'read' gains:  photo_page_url: string | null; label_box: Box | null
```

---

### Task 1: Database: photo kind, clear/restore, fetch counter

**Files:** Create `supabase/migrations/20261202000001_photo_kind.sql`, `supabase/tests/database/12_photos.test.sql`. Modify `09_list_wines.test.sql` only if it lists columns.

**Interfaces (produces):**
- `wines.label_photo_kind text check (label_photo_kind in ('web','own'))`, nullable.
- `set_label_photo(p_wine_id uuid, p_path text, p_member_id uuid, p_kind text default null) returns void` (drop the 3-argument version first; same grants: service_role only). Writes path and kind; logs `label_photo_path` in `wine_edits` as today.
- `clear_label_photo(p_wine_id uuid) returns jsonb` → `{ "path": <old path or null>, "kind": <old kind or null> }`; sets both to null; logs the edit. Member-callable.
- `restore_label_photo(p_wine_id uuid, p_path text, p_kind text) returns void`: member-callable; raises `invalid_value` unless `p_path` starts with the wine's id and matches `^[0-9a-f-]{36}[-.][A-Za-z0-9.]+$`, and `p_kind` is null, `web` or `own`.
- `list_wines` returns one more column, `label_photo_kind text`, after `label_photo_path` (drop and recreate; same grants).
- `label_reads.photo_fetches int not null default 0`; `count_photo_fetch() returns int`: like `count_label_read`, limit 30, raises `fetch_limit`.
- `private.check_wine_values`: `drink_from` / `drink_until` must be whole numbers (open review item 6).

- [ ] **Step 1: failing pgTAP test** `12_photos.test.sql`: `set_label_photo(w, 'x.jpg', m, 'web')` as service_role → `get_wine` shows kind `web`; without `p_kind` → kind null; kind `'logo'` violates the check; `clear_label_photo(w)` returns the old path and kind and nulls both, adds a `wine_edits` row; `restore_label_photo(w, <w>||'-1.jpg', 'own')` restores; `restore_label_photo(w, 'other.jpg', 'own')` throws `invalid_value`; anon and non-member are refused for clear/restore; `list_wines()` has `label_photo_kind`; `count_photo_fetch` returns 1, at 30 throws `fetch_limit` without incrementing; `update_wine(w, '{"drink_from":2019.5}')` throws `invalid_value`.
- [ ] **Step 2:** `supabase db reset && supabase test db` → FAIL. **Step 3:** write the migration. **Step 4:** → PASS (12 files).
- [ ] **Step 5:** Commit `feat(db): photo kind, clear and restore photo, fetch counter`.

### Task 2: Reader and storage: photo page, label box, kind

**Files:** Modify `label_reader.ts`, `label_reader_test.ts`, `upload.ts`, `tools.ts`, `read_label_route.ts`, their tests.

**Interfaces (produces):**
- `LabelResult` `read` gains `photoPageUrl: string | null` and `labelBox: Box | null`. `parseLabelResponse`: `photo_page_url` kept only if it parses as `https:`, has no credentials and passes `isAllowedUrl` (import from `photo_fetch.ts`); `label_box` kept only if `x, y, w, h` are finite, `0 ≤ x, y < 1`, `w, h ≥ 0.05`, `x + w ≤ 1.02`, `y + h ≤ 1.02` (then clamped to the image).
- `record_wine` schema gains `photo_page_url` (string) and `label_box` (`{x,y,w,h}` numbers). System prompt additions: give `photo_page_url` only for a page whose main picture is a clean bottle photo of exactly this producer and wine (producer's site or a shop), otherwise leave it out; give `label_box` as fractions of the photo's width and height. The web search tool: no `allowed_domains`, `max_uses: 3`. The price rule and its host check are unchanged.
- `storeLabelPhoto(admin, wineId, memberId, bytes, contentType, kind: 'web' | 'own')`: file key `<wineId>-<epoch ms>.<ext>` (a new file per upload, so the CDN never serves an old picture and "Kumoa" can restore), passes `p_kind`. `handleUpload` stores `own`; the MCP tool `set_photo_from_url` stores `web`.
- `/read-label` response `read` gains `photo_page_url` and `label_box`.

- [ ] **Step 1: failing tests:** parse keeps `https://www.producer.example/wine` and drops `http://…`, `https://user:pw@x.example/`, `https://localhost/x`, a non-string; `label_box {x:.2,y:.3,w:.5,h:.4}` kept; `{x:.2,y:.3,w:.01,h:.4}`, `{x:1.2,…}`, a string, NaN → null (**Review Focus 2**); request body has no `allowed_domains` and `max_uses` 3; `storeLabelPhoto` key matches `^<id>-\d+\.jpg$` and the RPC got `p_kind: 'web'`; the route's 200 body carries both fields. **Step 2:** FAIL. **Step 3:** implement. **Step 4:** full Deno suite PASS, `deno check`/`lint` clean.
- [ ] **Step 5:** Commit `feat(mcp): reader returns a photo page and the label box; photos carry a kind`.

### Task 3: `/photo-from-url` route

**Files:** Create `photo_route.ts`, `photo_route_test.ts`. Modify `index.ts`.

**Interfaces (produces):** `handlePhotoFromUrl(req, env, deps: { verify; dbFor(token): Db; admin: Db; fetchFn: typeof fetch; store: typeof storeLabelPhoto; fetchPhoto: typeof fetchPhoto })`. `OPTIONS` → 204 + CORS. `POST` JSON `{ wine_id: uuid, url: string }`: no bearer → 401 `{"error":"Kirjautuminen on vanhentunut. Kirjaudu uudelleen."}`; bad JSON, non-uuid, or URL failing the Task 2 rule → 400 `{"error":"Kuvaa ei voitu hakea."}`; `count_photo_fetch` raising `fetch_limit` → 429 same text; then `create_photo_upload_token(p_wine_id)` with the member's client (unknown wine → 400), `fetchPhoto(url)` under a 15 s abort, `consume_photo_upload_token` + `store(…, 'web')` → 200 `{"ok":true}`; any fetch/store failure → 502 same text, one `console.error` line (status or error name only). Body limit 2 kB.

- [ ] **Step 1: failing tests** for each status; the fetch is not attempted when auth, input or the limit fails; a fetch that never resolves ends in 502 after the abort (fake timers; **Review Focus 3**); success stores kind `web`. **Step 2:** FAIL. **Step 3:** implement + route in `index.ts`. **Step 4:** Deno suite PASS.
- [ ] **Step 5:** Commit `feat(mcp): fetch a web photo for a wine on request`.

### Task 4: App data layer and crop maths

**Files:** Modify `types.ts`, `api.ts`, `image.ts`, `errors.ts`, tests.

**Interfaces (produces):**
- `api.listWines` / `getWine` map `label_photo_kind` → `photoKind`. `api.photoFromUrl(wineId, url): Promise<void>` (POST to `/photo-from-url`, 20 s timeout). `api.clearPhoto(wineId): Promise<{ path: string | null; kind: PhotoKind | null }>`, `api.restorePhoto(wineId, path, kind): Promise<void>`. `readLabel` passes `photo_page_url` / `label_box` through (missing → null, so an old function version still works).
- `image.ts`: `cropRect(box: Box, imgW, imgH, margin = 0.06): { x, y, w, h }` in whole pixels; the margin is that fraction of the image's width (left and right) and height (top and bottom), added on every side and clamped to the image; `frameBox(view: { w, h }, video: { w, h }, frame: { x, y, w, h }): Box` (the frame guide's rectangle in viewfinder pixels → fractions of the video frame, for a viewfinder drawn with `object-fit: cover`); `crop(photo: Blob, box: Box): Promise<Blob>` (JPEG 0.85, via `cropRect`).
- `withTimeout` (open review item 2): when `AbortSignal.timeout` or `AbortSignal.any` is missing, fall back to an `AbortController` + `setTimeout` that also follows the caller's signal.
- `errors.ts`: `fetch_limit` → "Kuvaa ei voitu hakea."

- [ ] **Step 1: failing tests:** `cropRect({x:.25,y:.25,w:.5,h:.5}, 1000, 2000)` → `{x:190,y:380,w:620,h:1240}`; a box touching the edge is clamped (no negative, no overflow); `frameBox({w:390,h:600},{w:1080,h:1920},{x:74,y:90,w:242,h:420})` ≈ `{x:0.190,y:0.197,w:0.621,h:0.606}` to 3 decimals (cover scale 390/1080, 46.7 px of the video hidden above the view), and a landscape video in a portrait view gives a box inside 0–1; `photoKind` mapping incl. null; `photoFromUrl` sends the bearer and body, a 502 rejects; `withTimeout` works with both `AbortSignal` statics deleted. **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npm test`, `npm run check` PASS.
- [ ] **Step 5:** Commit `feat(app): photo kind, crop maths, photo-from-url client`.

### Task 5: Add flow: choose and attach the photo

**Files:** Create `app/src/components/LabelCamera.svelte` (+test) by moving the viewfinder, frame guide, shutter, gallery input and the single `stopCamera()` out of `AddWine.svelte`. Modify `addFlow.ts`, `AddWine.svelte`, tests.

**Interfaces (produces):**
- `LabelCamera` props: `blocked: boolean`, `oncapture(photo: Blob, frame: Box | null)` (`frame` from `frameBox` for a viewfinder shot, `null` for a picked file), `oncancel()`. Same markup, copy and camera hygiene as today.
- `addFlow.capture(file, frame: Box | null = null)`; state gains `photoPageUrl`, `labelBox`, `frameBox`. `AddFlowDeps.api` gains `photoFromUrl`; deps gain `crop`. New callback `onPhoto?()` (the screen refreshes the list).
- `attachPhoto(wineId)`, started (not awaited) after `created`, and after add-to-existing only when that wine has no photo: (1) `photoPageUrl` → `api.photoFromUrl`; on success stop; (2) `box = labelBox ?? frameBox`; with a box and a photo → `api.uploadLabel(wineId, await crop(photo, box))`; (3) otherwise nothing. Every failure is swallowed; `onPhoto` is called when a photo was stored. The uncropped photo is never uploaded.
- Editing producer, name or vintage after a read clears `photoPageUrl` together with the price.

- [ ] **Step 1: failing tests:** web success → `uploadLabel` not called, `onPhoto` once; web rejects → cropped upload with the `labelBox` (**Review Focus 3**: `onSaved` and the toast happen before the photo settles); no `labelBox` but `frameBox` → crop to it; neither → nothing uploaded; manual entry after a failed read with a viewfinder shot → frame crop; `setField('producer', …)` after a read → `photoFromUrl` not called (**Review Focus 4**); add-to-existing with a photo → nothing; `crop` rejecting → nothing uploaded and no error shown. `LabelCamera`: the existing camera tests move with it (stop on cancel, destroy, late stream), plus `oncapture` gets a `Box` for a viewfinder shot and `null` for a file. **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npm test`, `check`, `build` PASS.
- [ ] **Step 5:** Commit `feat(app): attach a web photo or a cropped label after adding`.

### Task 6: Look B on the wine page, tiles and Tänään

**Files:** Modify `tokens.css` (`--studio-a`, `--studio-b`, light and dark), `names.ts` (+test), `Wine.svelte`, `WineTile.svelte`, `Today.svelte`, tests.

**Interfaces (produces):** `names.tilePlace(w: WineListItem, showsPhoto: boolean): string` → with a photo and a vintage `"2019 · Saint-Émilion Grand Cru"`, otherwise `tileRegion(w)`. Hero and tile draw by `photoKind ?? 'own'` exactly as boards PB1–PB3 (classes `studio`, `web`, `own`; light glass for the back button and stock pill on the studio hero). The Tänään thumbnail shows the photo on the panel when there is one.

- [ ] **Step 1: failing tests:** `tilePlace` (photo + vintage, photo + no vintage, no photo); a wine with `photoUrl` and kind `web` renders the hero with class `studio` and the image with class `web`; kind null renders `own`; no photo → no `studio` class and the bottle outline as today; **Review Focus 5:** firing `error` on the image removes `studio`, shows the numerals on the tile again and the place line without the vintage prefix; "Juomavalmis" still only in the window row. **Step 2:** FAIL. **Step 3:** implement from the canvas CSS. **Step 4:** PASS; check both themes in a browser at 390 px with a seeded photo.
- [ ] **Step 5:** Commit `feat(app): studio look for wines with a photo`.

### Task 7: "Vaihda kuva" on the wine page

**Files:** Create `app/src/components/PhotoSheet.svelte` (+test). Modify `Wine.svelte` (+test).

**Interfaces (produces):** a 44 px round button on the hero, bottom right: accessible name "Vaihda kuva" with a photo, "Lisää kuva" without; hidden when the page shows a cached copy. It opens `PhotoSheet` (`role="dialog"`, same sheet pattern as `ReviewSheet`): "Ota uusi kuva" → `LabelCamera` full screen → `crop(photo, frame)` → `uploadLabel` → toast "Kuva vaihdettu" and the detail reloads (a picked file inside the camera is used as picked); "Valitse kuvista" → downscale → `uploadLabel`; "Poista kuva" (only with a photo) → `clearPhoto` → toast "Kuva poistettu" with Kumoa → `restorePhoto(old path, old kind)`. Any failure → toast "Kuvaa ei voitu tallentaa. Yritä uudelleen." and the photo stays as it was. The list store is refreshed after each change. Double taps send one request.

- [ ] **Step 1: failing tests** for each path, the names of the button in both states, Kumoa restoring path and kind, the failure toast, the one-request guard, focus returning to the button when the sheet closes. **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(app): replace or remove a wine's photo`.

### Task 8: Open review items in the stores

**Files:** Modify `stores/wines.ts`, `stores/session.ts`, their tests.

- [ ] **Step 1: failing tests:** (1) a background refresh failing with a non-network code leaves `offline` false; failing with `network` sets it and one retry runs after 5 s (fake timers) and clears it on success; (4) `refresh()` called while a request is running causes exactly one more request after it, and its result wins; (3) a server `SIGNED_OUT` runs the same reset as explicit sign-out (list, cache, toast, hash); (5) a successful member lookup after reconnect triggers a list refresh; (7) the `resetApp` test fills the list first and then asserts it is empty.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npm test` PASS.
- [ ] **Step 5:** Commit `fix(app): refresh, offline flag and sign-out edge cases`.

### Task 9: End-to-end, docs, deploy

**Files:** Modify `app/e2e/app.spec.ts`, `README.md`.

- [ ] **Step 1: e2e cases** (mocked `/read-label` and `/photo-from-url`): read with `photo_page_url` and the fetch route answering 200 while a seeded `web` photo exists → the wine page has the studio hero; fetch route 502 + `label_box` → an upload request with an image smaller than the original is sent; "Poista kuva" → colour hero, Kumoa → studio hero again. Run `npm run e2e` → all pass in light and dark.
- [ ] **Step 2:** README: one paragraph on where photos come from and the 30-fetch limit. Run every suite once more (pgTAP, Deno, Vitest, check, build, Playwright).
- [ ] **Step 3 (with the user's go-ahead):** `supabase db push` → `supabase functions deploy wine-mcp --use-api` → pull request → merge. Check live: `/photo-from-url` without auth → 401 with CORS; `list_inventory` through the chat connector still answers.
- [ ] **Step 4 (user, on the phone):** add a new bottle → after a few seconds the wine page shows a clean picture; "Vaihda kuva" → "Ota uusi kuva" replaces it; "Poista kuva" + Kumoa; the "Ei yhteyttä" banner no longer sticks after a short blip.
