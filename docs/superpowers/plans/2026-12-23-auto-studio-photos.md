# Automatic Studio Photos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every newly added wine gets a studio photo by itself, from the app and from a chat.

**Architecture:** A server job (`studio_job.ts`) finds pictures (`photo_search.ts`, Claude with web search), cuts the
bottle out and composes the canvas (`studio.ts`, plain pixel code on `codecs.ts`), has Claude check the result, and
stores it only if the wine's photo has not changed. The app and the MCP tools only start the job.

**Tech Stack:** Deno 2 Edge Function, `@anthropic-ai/sdk` 1.14.0, jSquash WASM codecs, Postgres + pgTAP, Svelte 5 +
Vitest + Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-auto-studio-photos-design.md`

## Global Constraints
- Canvas 800 × 1100, bottle 900 tall (at most 640 wide), floor y = 1000, WebP quality 90, kind `web`.
- Limits: 5 pages per report, 2 reports, 8 pages, 3 pictures per page, 3 cut-outs checked, 110 s, 12 MP, 3 MB, source
  bottle ≥ 500 px, height/width 2.2 to 5.5.
- Logs: one line per job, never an address, a wine name, a member or the key.
- Finnish user text; no new user text is needed. Nothing is deployed or pushed to production in this plan.

## Changed while building
- `codecs.ts`, `codecs_wasm.ts` and `studio.ts` live in their own function, `supabase/functions/studio/`, with
  `handler.ts`; the search calls it through `studio_client.ts`. The search (`photo_search.ts`, `search.ts`) lives in
  `supabase/functions/studio-search/`; `wine-mcp/studio_job.ts` only prepares it and hands it over through
  `studio_search_client.ts`. Three functions to deploy, `wine-mcp` last.
- Up to 4 picture addresses per page. Without a key the job does nothing at all. `log_tasting` starts it too.

## Review Focus
1. Member picks a photo while the job runs: theirs stays. (Tasks 2, 5)
2. The app is closed right after saving: the job still finishes. (Task 6)
3. A page or picture that hangs, is huge, or is a decompression bomb: skipped, the job goes on. (Tasks 1, 3, 5)
4. Light bottle or white capsule on white: not eaten by the cut-out. (Task 1)
5. No `ANTHROPIC_API_KEY`, or the API fails: the cropped label stays, saving is unaffected. (Tasks 5, 6)

### Task 1: Studio picture
**Files:** Create `codecs.ts`, `codecs_wasm.ts` (generated), `studio.ts`, `studio_test.ts` in
`supabase/functions/wine-mcp/`; `scripts/embed-codecs.ts`. Modify `deno.json`.
**Produces:** `decodeImage(bytes): Promise<Img>`, `encodeWebp(img, quality?): Promise<Uint8Array>`,
`imageSize(bytes): {width,height}|null`; `makeStudio(bytes): Promise<Studio>` where
`Studio = { webp(): Promise<Uint8Array>; preview(): Promise<Uint8Array> }`, throwing `StudioError` with code
`too_big | unsupported | not_plain | too_small | not_a_bottle`.
- [ ] Tests on drawn pictures: transparent, white background, grey floor shadow removed, white capsule kept, speck and
  second object dropped, photo background → `not_plain`, 300 px → `too_small`, square object → `not_a_bottle`, header
  saying 10000 × 10000 → `too_big` without decoding; canvas size, floor line and transparent corners
- [ ] Fail, implement, pass, commit

### Task 2: Store only if unchanged
**Files:** Create `supabase/migrations/20261223000001_replace_label_photo.sql`,
`supabase/tests/database/22_replace_label_photo.test.sql`. Modify `upload.ts`, `upload_test.ts`.
**Produces:** RPC `replace_label_photo(p_wine_id, p_path, p_member_id, p_kind, p_expected) returns boolean` (service role
only); `storeLabelPhotoIfUnchanged(admin, wineId, memberId, bytes, contentType, kind, expected): Promise<boolean>`.
- [ ] Tests: unchanged null → true, unchanged path → true and logged in `wine_edits`, changed → false and untouched,
  merged wine → false, members cannot call it; the unused file is removed
- [ ] Fail, implement, pass, commit

### Task 3: Pictures on a page
**Files:** Modify `photo_fetch.ts`, `photo_fetch_test.ts`.
**Produces:** `findImageUrls(html, pageUrl): string[]`, `fetchPhotos(url, fetchFn, maxBytes, signal?): AsyncGenerator<{bytes, contentType}>`.
- [ ] Tests: order JSON-LD, og, twitter; `@graph`, array and object images; size queries and `-600x600` suffixes give the
  original first; at most 3; a failing picture does not stop the next; private addresses refused
- [ ] Fail, implement, pass, commit

### Task 4: Search and check
**Files:** Create `photo_search.ts`, `photo_search_test.ts`.
**Produces:** `searchPhotos(wine, tryPage, deps): Promise<boolean>` (`tryPage(url): Promise<string>`, `"ok"` ends it),
`checkPhoto(wine, original, preview, deps): Promise<boolean>`, `WineFacts`.
- [ ] Tests: pause_turn resumed, second report after failures, at most 2 reports and 8 pages, bad addresses dropped,
  refusal and API error → false, check needs all three answers true
- [ ] Fail, implement, pass, commit

### Task 5: The job
**Files:** Create `studio_job.ts`, `studio_job_test.ts`.
**Produces:** `runStudioJob(wineId, pageUrl, deps): Promise<"stored" | "none">`; never throws.
- [ ] Tests: page from the reader first, search only if needed, 3 checks at most, daily limit, changed photo kept,
  deadline, no key → no search but the reader's page still tried without storing an unchecked picture
- [ ] Fail, implement, pass, commit

### Task 6: Routes, tools, app
**Files:** Create `studio_route.ts`, `studio_route_test.ts`. Modify `index.ts`, `tools.ts`, `server.ts`,
`photo_route.ts` and their tests; `app/src/lib/api.ts`, `addFlow.ts` and tests; `app/e2e/app.spec.ts`; `README.md`.
- [ ] `POST /studio-photo { wine_id, page_url? }` → `{ stored: boolean }`, handed to `EdgeRuntime.waitUntil`
- [ ] `add_bottles` / `add_to_wishlist` start the job for a created wine; `set_photo_from_url` gives the studio look
- [ ] App: crop first, then `studioPhoto`; both refresh the list
- [ ] Fail, implement, pass, commit

### Task 7: Prove it
- [ ] All suites pass; run the function in a separate local container with a 2 s computing limit
- [ ] Live run on real wines with `scripts/studio-live-check.ts`; contact sheet to the user
- [ ] Independent review of the whole branch; fix what it finds
