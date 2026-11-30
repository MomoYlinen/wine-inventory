# Wine page zoom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The wine page grows out of the tapped tile (and shrinks back into it), the `web` bottle dives into its label and pulls back, the page parts rise in one after another, and a drag shrinks the page back toward its tile.

**Architecture:** A new `lib/zoom.ts` holds pure geometry (unit-tested) plus the WAAPI animations. It plugs into the existing Svelte layer as `in:zoomIn` / `out:zoomOut` transition functions: they start `element.animate()` runs and return only a `duration`, so Svelte keeps the layer mounted for the close. The source tile is found by `data-zoom-id` inside `.base` at open and again at close. The drag is a new `shrinkBack` gesture in `lib/gestures.ts` that reuses its velocity and spring helpers.

**Tech Stack:** Svelte 5.59, TypeScript, Vite, Web Animations API, `motion` 14 (`animateValue`, `spring`), Vitest + jsdom, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-wine-page-zoom-design.md`

## Global Constraints

- Only `transform`, `opacity` and `clip-path` animate; nothing writes Svelte state per frame.
- Open: page 720 ms on `cubic-bezier(0.32, 0.72, 0, 1)`. Bottle dive (`web` only) 1350 ms, scale 1 → 1.9 → 1 around `50% 65%`: offset 0–0.42 on `cubic-bezier(0.77, 0, 0.175, 1)`, then 0.42–1 on `cubic-bezier(0.23, 1, 0.32, 1)`.
- Page parts: rise 10 px and fade, 320 ms `cubic-bezier(0.23, 1, 0.32, 1)`, 40 ms apart, starting at 567 ms (`web`) or 160 ms (no dive).
- `own` / no-photo clone of the tile art fades out over 240 ms (`ease`).
- Close: 400 ms `cubic-bezier(0.32, 0.72, 0, 1)`; page parts fade out in 120 ms. Fallback when there is no source tile on screen: shrink to 0.94 and fade, 250 ms (open: grow from 0.94 and fade in, same 250 ms).
- Tab bar: fades out over 200 ms on open and back in over 400 ms on close.
- Drag: `p = min(d / 260, 1)`, scale `1 − 0.2·p`, follow 35 % of the finger on both axes, radius up to 32 px; commit when `d + project(v) > 65`; spring back with bounce 0, `visualDuration` 0.35.
- Reduced motion: the existing 200 ms opacity fade, no dive, no rise, no drag.
- Copy and markup stay Finnish; no new user-visible text.

## Review Focus

- Tapping back while the open is still running: the page must reverse from where it is, not jump to full size first. (Task 2 test `closes from the current values while the open still runs`.)
- Opening a wine whose tile is scrolled off screen, or via a cold `#/viini/<id>` link: grow-and-fade fallback, never a zoom from a rect outside the viewport. (Task 1 test `onScreen`, Task 2 test `falls back without a source`.)
- Going back from far down the page: the hero must land in the tile, with no visible scroll jump. (Task 2 test `scrolls back up while closing`.)
- A wine whose detail loads after the open finished: its parts still appear (rise without the stagger wait), and a later refresh of the same page does not replay them. (Task 3 test `late parts rise once`.)
- The hero photo is not loaded yet when the page opens: geometry must not depend on the image's natural size. (Task 3: the hero `web` img box has a fixed 218 × 300 px size.)

---

### Task 1: Zoom geometry

**Files:**
- Create: `app/src/lib/zoom.ts`
- Test: `app/src/lib/zoom.test.ts`

**Interfaces:**
- Produces:
  - `type Rect = { x: number; y: number; w: number; h: number }`
  - `type Frame = { transform: string; clipPath: string }`
  - `startFrame(tile: Rect, view: { w: number; h: number }, heroH: number, radius: number): Frame & { s: number; ox: number; oy: number }` — `s = max(tile.w / view.w, tile.h / heroH)`, clip `cw = tile.w / s`, `ch = tile.h / s`, `cx = (view.w − cw) / 2`, `cy = (heroH − ch) / 2`; transform `translate(${tile.x − cx·s}px, ${tile.y − cy·s}px) scale(${s})` (origin 0 0); clip `inset(${cy}px ${view.w − cx − cw}px ${view.h − cy − ch}px ${cx}px round ${radius / s}px)`. `ox`, `oy` are the translate values.
  - `REST: Frame` = `{ transform: 'translate(0px, 0px) scale(1)', clipPath: 'inset(0px 0px 0px 0px round 0px)' }`
  - `bottleFrom(tileImg: Rect, heroImg: Rect, start: { s: number; ox: number; oy: number }): string` — the counter-transform (origin centre) that puts the hero img, under the start page transform, exactly on the tile img: `translate(${dx}px, ${dy}px) scale(${k})` with `k = tileImg.h / (start.s · heroImg.h)` and dx, dy the centre difference divided by `s`.
  - `dragFrame(dx: number, dy: number, d: number, view: { w: number; h: number }): Frame` — `p = min(d / 260, 1)`, `sc = 1 − 0.2p`, transform `translate(${view.w·(1−sc)/2 + 0.35dx}px, ${view.h·(1−sc)/2 + 0.35dy}px) scale(${sc})`, clip `inset(0px 0px 0px 0px round ${32p / sc}px)`.
  - `onScreen(r: Rect, view: { w: number; h: number }): boolean` — true when the whole rect is inside the viewport.

- [ ] **Step 1: Write the failing tests** in `zoom.test.ts`:
  - `startFrame fits a 175×172 tile at (16, 300) into a 390×844 view with a 380 px hero`: `s` ≈ 0.4526 (`172/380`); the clip's top and bottom insets keep 380 − 0 of the hero; transform starts with `translate(` and ends with `scale(0.4526…)`.
  - `startFrame uses the width ratio for a wide tile` (tile 300×100, hero 380: `s = 300/390`).
  - `bottleFrom returns scale 1 and no shift when the tile img already matches` (tile img = start transform applied to hero img) → `translate(0px, 0px) scale(1)`.
  - `dragFrame at d = 0 is REST's transform`; `at d = 260 the scale is 0.8 and the radius 40px` (32 / 0.8).
  - `onScreen is false for a rect partly above the top` (y = −10) and true for one inside.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/zoom.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** the five exports above in `zoom.ts` (pure, no DOM).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `feat(app): zoom geometry for the wine page open` (also commit the spec and this plan).

### Task 2: Open and close the page layer

**Files:**
- Modify: `app/src/lib/zoom.ts` (animations)
- Modify: `app/src/App.svelte` (layer uses `in:zoomIn out:zoomOut`; remove `follow` / `release` drift; tab bar wrapper fades)
- Modify: `app/src/styles/motion.css` (remove `.base` / `.base.under` rules and their reduced-motion block)
- Modify: `app/src/components/WineTile.svelte` (`data-zoom-id={wine.id}` on `.art`), `app/src/screens/Today.svelte` (`data-zoom-id={w.id}` on `.thumb`)
- Test: `app/src/lib/zoom.test.ts`, `app/src/App.test.ts`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces:
  - `zoomIn(node: HTMLElement, p: { id: string }): TransitionConfig` and `zoomOut(node: HTMLElement, p: { id: string }): TransitionConfig` — Svelte transition functions. They find `.base [data-zoom-id="<id>"]`, check `onScreen`, start WAAPI animations on `node` (the `.layer`), and return `{ duration }` only (720 / 400 ms, 250 for the fallback, 200 under reduced motion via the existing `calm()` css). `zoomOut` first commits and cancels any running animation on the layer so it starts from the current values.
  - The source art gets `visibility: hidden` from open until the close finishes.
  - `export const ZOOM = { open: 720, dive: 1350, close: 400, fallback: 250 }` for tests and Task 3.
  - Close from scrolled: `.scroll` jumps to `scrollTop = 0`, its first child gets `translateY(-old)` animated to 0 alongside the shrink.
- [ ] **Step 1: Write the failing tests.** In `zoom.test.ts` stub `Element.prototype.animate` (jsdom lacks it) to record keyframes and return a fake animation with `commitStyles`, `cancel`, `finished`:
  - `zoomIn animates the layer from the tile's start frame to REST in 720 ms` (a `.base` with a `[data-zoom-id="a"]` element whose `getBoundingClientRect` is stubbed on screen).
  - `falls back without a source`: no tile → keyframes scale 0.94 → 1 with opacity 0 → 1, 250 ms.
  - `closes from the current values while the open still runs`: after `zoomIn`, `zoomOut` calls `commitStyles` and `cancel` on the running animation and its first keyframe is the layer's inline transform.
  - `scrolls back up while closing`: `.scroll` with `scrollTop = 500` → after `zoomOut`, `scrollTop` is 0 and the content got a `translateY(-500px)` → `translateY(0px)` animation of 400 ms.
  - `hides the source art while open and shows it after the close`.
  - In `App.test.ts`: keep `takes the screen underneath out of reach…` passing; replace any `.under` assertion; add `the tab bar is still in the DOM while the page opens and gone after`.
- [ ] **Step 2: Run** `npx vitest run src/lib/zoom.test.ts src/App.test.ts` → the new tests FAIL.
- [ ] **Step 3: Implement** `zoomIn` / `zoomOut` in `zoom.ts`; switch the layer in `App.svelte` to `in:zoomIn={{ id: $nav.wineId }} out:zoomOut={{ id: … }}` (keep the id of the leaving page: capture it in a local `$derived` before nav clears it); wrap `<TabBar />` in an element with `in:fade={{ duration: 400 }} out:fade={{ duration: 200 }}` (from `lib/transitions`); delete `follow`, `release` and the `.base` rules; add the two `data-zoom-id` attributes. Remove the `push` export and its tests once nothing uses it.
- [ ] **Step 4: Run** `npx vitest run` → all PASS; `npm run check` → 0 errors.
- [ ] **Step 5: Commit** `feat(app): the wine page grows out of its tile and shrinks back into it`.

### Task 3: Hero preview, bottle dive, page parts, clone

**Files:**
- Modify: `app/src/screens/Wine.svelte`
- Modify: `app/src/lib/zoom.ts`
- Test: `app/src/screens/Wine.test.ts`, `app/src/lib/zoom.test.ts`

**Interfaces:**
- Consumes: `zoomIn` (Task 2) — it now also looks inside the layer for `[data-zoom-flip]`, `[data-zoom-dive]` and the tile's `img`, and adds the clone.
- Produces:
  - Hero markup: `.hero > [data-zoom-flip] > [data-zoom-dive] > img.web|img.own`. `img.web` gets a fixed box `width: 13.625rem; height: 18.75rem; object-fit: contain` (218 × 300, the studio canvas ratio). The scroll-driven animation stays on the img.
  - Until `wine` loads, the hero renders from `$wines.find(w => w.id === id)` (photo URL, kind, type colour, stock text); the rest waits as today.
  - `riseIn(i: number): Attachment` exported from `zoom.ts` — on mount it runs the rise with `delay = max(0, start + 40i − elapsed)` where `start` (567 or 160) and the open time are set by `zoomIn` for this layer; does nothing under reduced motion or when the layer did not zoom. Elements: back 0, stock 1, photo button 2, h1 3, origin 4, facts 5, window row 6, description 7, Tiedot 8, Arviot 9, Historia 10, drink bar 11.
  - Dive (`web` only): animation on `[data-zoom-dive]`, keyframes `scale(1)` → `scale(1.9)` (offset 0.42) → `scale(1)`, 1350 ms, origin `50% 65%`. Flip: `bottleFrom(...)` → REST on `[data-zoom-flip]`, 720 ms, same curve as the page.
  - `riseIn` marks its element `data-rise`; `zoomOut` fades every `[data-rise]` in the layer to opacity 0 in 120 ms (`ease`) at the start of a close (test `fades the page parts in 120 ms when closing`).
  - Clone (`own` or no photo): `tileArt.cloneNode(true)` placed absolutely in the hero at the tile rect in page coordinates (`(tile − o) / s`), opacity 1 → 0 in 240 ms `ease`, removed on finish.
- [ ] **Step 1: Write the failing tests.**
  - `Wine.test.ts`: `shows the listed photo in the hero before the detail loads` (`getWine` pending; `$wines` seeded with a `web` photo → `img.web` present); `late parts rise once` (open, resolve detail after the stagger window → h1 gets one rise animation; a `refresh` does not add another).
  - `zoom.test.ts`: `dives a web bottle for 1350 ms around 50% 65%`; `clones the tile art for an own photo and removes it after 240 ms`; `no dive and parts start at 160 ms without a web photo`.
- [ ] **Step 2: Run** `npx vitest run src/screens/Wine.test.ts src/lib/zoom.test.ts` → FAIL.
- [ ] **Step 3: Implement** the markup in `Wine.svelte` (wrappers, preview hero, `{@attach riseIn(n)}` on the twelve parts) and the dive, flip, clone and rise in `zoom.ts`.
- [ ] **Step 4: Run** `npx vitest run` and `npm run check` → PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(app): the bottle dives into its label and the wine page parts rise in`.

### Task 4: Drag to go back

**Files:**
- Modify: `app/src/lib/gestures.ts`, `app/src/App.svelte`
- Test: `app/src/lib/gestures.test.ts`

**Interfaces:**
- Consumes: `dragFrame`, `REST` (Task 1); `zoomOut` reads the inline values the drag leaves (Task 2).
- Produces: `shrinkBack(el: HTMLElement, opts: ShrinkOptions): () => void` with
  `interface ShrinkOptions { onMove(dx: number, dy: number, d: number): void; onCommit(): void; onCancel(): void; canStart?(e: PointerEvent, axis: 'x' | 'y'): boolean }`.
  Starts on a rightward drag from the left 24 px edge (axis x) or a downward drag anywhere `canStart` allows (axis y; App passes "inside the hero, `.scroll` at top, no sheet open"). `d` = offset along the axis, clamped ≥ 0. Release: `d + project(v) > 65` → `onCommit()` (App calls `back()`; `zoomOut` closes from the dragged frame). Else spring `d` → 0 with `animateValue` (bounce 0, `visualDuration` 0.35, release velocity), calling `onMove` with dx, dy scaled by `d_now / d_release`, then `onCancel()`. Not attached under reduced motion. Keeps the existing click-swallow after a drag and the iOS `touchmove` `preventDefault` once dragging.
  `swipeBack` is removed with its tests.
- [ ] **Step 1: Write the failing tests** in `gestures.test.ts` (reuse its pointer helpers and the spring mock): `an edge drag of 80 px commits`, `a 40 px drag released slowly springs back to 0 and calls onCancel`, `a downward drag only starts when canStart allows axis y`, `a quick 30 px flick commits` (velocity projection), `no listeners under reduced motion`.
- [ ] **Step 2: Run** `npx vitest run src/lib/gestures.test.ts` → FAIL.
- [ ] **Step 3: Implement** `shrinkBack`; in `App.svelte` attach it to the wine layer with `onMove` writing `dragFrame(...)` to the layer's `style.transform` / `style.clipPath` and `onCancel` clearing them.
- [ ] **Step 4: Run** `npx vitest run` and `npm run check` → PASS.
- [ ] **Step 5: Commit** `feat(app): drag the wine page to shrink it back into its tile`.

### Task 5: End-to-end, spec and look check

**Files:**
- Modify: `app/e2e/app.spec.ts`
- Modify: `docs/superpowers/specs/2026-11-30-wine-pwa-design.md` (Motion table: replace the push row with the zoom, the dive, the parts and the drag), the zoom spec status line ("approved, built").

- [ ] **Step 1: Add e2e test `(p) a wine opens from its tile and the tile shows again after back`**: in Kellari click a tile → its `.art` has `visibility: hidden` while the page is open → the h1 is visible → click "Kellari" back → the tile art is visible again. Also: with `page.emulateMedia({ reducedMotion: 'reduce' })` the layer has no inline transform after opening.
- [ ] **Step 2: Run** the local stack, `supabase functions serve wine-mcp --env-file supabase/.env.local` in the background, then `cd app && npm run e2e` → 32 passed (light + dark). Fix any test that clicked mid-animation by waiting for the h1, not by adding sleeps.
- [ ] **Step 3: Look check** at 390 × 844 in light and dark: screenshots at 0, 200, 720 and 1350 ms of an open from Kellari and from Tänään, and halfway through a close; compare with the approved prototype.
- [ ] **Step 4: Update the two spec docs.**
- [ ] **Step 5: Commit** `test(e2e): wine page zoom; docs: motion table`.
