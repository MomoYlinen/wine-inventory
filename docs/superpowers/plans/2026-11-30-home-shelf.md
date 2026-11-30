# Tänään shelf Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tänään greets you with a shelf of your own bottles, has Viiniapuri's field and chips on it, opens the
chat with a flood animation, shows "Viimeksi lisätyt" as a shelf with per-type placeholder bottles, and uses
Instrument Serif for titles; the sign-in screen gets drawn bottles.

**Architecture:** Pure helpers in `lib/shelf.ts` (daily pick, centre-out order, foot offset). Four new components
(`HeroShelf`, `AskBar`, `RecentShelf`, `PlaceholderBottle`) composed by `Today.svelte`. The chat-opening sequence
lives in `lib/askOpen.ts` as a Svelte `in:` transition used by the chat layer in `App.svelte` when the chat was
opened from the field. Arrival motion is CSS keyframes started by a class, compositor-only.

**Tech Stack:** Svelte 5 (runes, attachments), TypeScript, Vite + vite-plugin-pwa, Vitest + Testing Library
(jsdom, WAAPI stub in `src/test-setup.ts`), Playwright e2e at 390×844 (light + dark projects).

**Spec:** `docs/superpowers/specs/2026-11-30-home-shelf-design.md`. Visual values:
`docs/design/viinikellari-canvas/Welcome.dc.html` (look `a`, font `instrument`) and
`docs/design/viinikellari-canvas/Placeholders.dc.html`. Copy CSS values from those files; this plan names them,
it does not repeat them.

## Global Constraints

- Finnish UI only; reuse existing copy: "Mitä avataan tänään?", "Mitä on ruokana?", the chat's ready-made questions.
- Animate only `transform`, `opacity`, and `clip-path` (the flood). No per-frame Svelte state.
- Every animation has a `prefers-reduced-motion: reduce` path: 200 ms opacity only, nothing moves.
- Light and dark mode; tokens in `styles/tokens.css`; touch targets ≥ 44 px (chips 40 px tall inside a 44 px row).
- Font: Instrument Serif 400, self-hosted latin subset `woff2`, `font-display: swap`, OFL licence file beside it.
- Line heights with the display font: multi-line titles 1.15, greeting 1.1, clamped two-line names 1.25.
- Studio photo foot: `FOOT = 998 / 1100` of the image height (all 39 `web` photos are 800×1100 cut-outs).
- No new server calls, no database changes.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A cellar with **no `web` photos** (or 1–2): the hero still looks deliberate (placeholders / centred row), no gaps.
2. **Long wine names and names with å/ä/ö** in the shelf tag and recent shelf: ellipsis, never clipped glyphs.
3. **Tapping during the arrival** or tapping a second bottle while one is lifted: exactly one lifted, taps never lost.
4. **Opening the chat twice quickly / back during the flood**: no stuck clip-path, no orphan ring element.
5. **Same wine on both shelves**: the zoom opens from the one tapped and closes back into it.

Tests pinning these are listed in Tasks 2, 5, 6 and 7.

---

### Task 1: Instrument Serif and the display token

**Files:**
- Create: `app/public/fonts/instrument-serif-latin.woff2`, `app/public/fonts/OFL.txt`
- Modify: `app/src/styles/tokens.css`, `app/src/styles/base.css`, `app/vite.config.ts` (workbox),
  `app/src/screens/Cellar.svelte:142` (h1), `app/src/screens/Wine.svelte:466-474` (h1),
  `app/src/screens/Pairing.svelte:393-397` (h1)
- Test: `app/src/styles/fonts.test.ts`

**Interfaces:**
- Produces: CSS custom property `--font-display: 'Instrument Serif', Georgia, serif;` (defined in `tokens.css`);
  `@font-face` family name `'Instrument Serif'`.

- [ ] **Step 1: Fetch the font.** Get the latin `woff2` URL from
  `https://fonts.googleapis.com/css2?family=Instrument+Serif&display=swap` (request with a modern browser
  User-Agent), save it as `public/fonts/instrument-serif-latin.woff2`; save
  `https://raw.githubusercontent.com/google/fonts/main/ofl/instrumentserif/OFL.txt` as `public/fonts/OFL.txt`.
  Check: `file public/fonts/instrument-serif-latin.woff2` says "Web Open Font Format (Version 2)".
- [ ] **Step 2: Write the failing test** `fonts.test.ts` (reads files with `node:fs`):
  - `it('ships Instrument Serif with its licence')`: both files exist; the woff2 is > 10 kB.
  - `it('declares the face and the display token')`: `base.css` contains `font-family: 'Instrument Serif'`,
    `font-display: swap` and `url('/wine-inventory/fonts/instrument-serif-latin.woff2')`
    (or the `import.meta.env.BASE_URL`-relative form the build accepts); `tokens.css` contains `--font-display:`.
  - `it('precaches the font for offline use')`: `vite.config.ts` contains `woff2` inside `globPatterns`.
- [ ] **Step 3: Run** `cd app && npx vitest run src/styles/fonts.test.ts` → FAIL.
- [ ] **Step 4: Implement.** `@font-face` in `base.css` with a fallback face `'Instrument Serif Fallback'`
  (`src: local('Georgia'); size-adjust` chosen so the x-height matches; start at `size-adjust: 90%`) and
  `--font-display: 'Instrument Serif', 'Instrument Serif Fallback', Georgia, serif;`. In `vite.config.ts` add
  `globPatterns: ['**/*.{js,css,html,png,svg,webp,woff2}']` to `workbox`. Titles: Cellar `h1`, Wine `h1`,
  Pairing `h1` → `font-family: var(--font-display); font-weight: 400; letter-spacing: 0;` sizes per spec
  (large titles 2.625rem, Wine h1 2.125rem, chat h1 2.125rem) and `line-height: 1.15`.
- [ ] **Step 5: Run** `npx vitest run src/styles/fonts.test.ts && npm run check` → PASS, 0 errors.
- [ ] **Step 6: Commit** `feat(app): Instrument Serif for titles, self-hosted and precached`.

### Task 2: `lib/shelf.ts` — pick, order, layout

**Files:**
- Create: `app/src/lib/shelf.ts`, `app/src/lib/shelf.test.ts`
- Modify: `app/src/lib/today.ts` (`recentlyAdded(wines, limit = 8)`), `app/src/lib/today.test.ts`

**Interfaces:**
- Produces:
  - `export const FOOT = 998 / 1100;`
  - `export const SLOT = 52;` (px between bottle centres)
  - `export function pickShelf(wines: WineListItem[], day: string, max = 7): WineListItem[]` — `day` is
    `YYYY-MM-DD` (local). Candidates: `inStock > 0 && photoKind === 'web' && photoUrl`; if none, all
    `inStock > 0`. Order: one per wine type first (types in seeded order), then the rest by `inStock` desc;
    ties and type order by `hash(day + id)`.
  - `export function centreOut<T>(items: T[]): T[]` — returns the items in slot order (left to right): item 0
    in slot `floor((n-1)/2)`, then alternately one right, one left, moving outwards
    (7 items: item0→slot3, item1→4, item2→2, item3→5, item4→1, item5→6, item6→0).
  - `export function slotLefts(n: number, width: number): number[]` — left edge of each 52 px slot, row centred.
  - `export function footTop(floorY: number, imageHeight: number): number` → `floorY - imageHeight * FOOT`.
  - `export function localDay(d: Date): string`.
  - `hash` is a private FNV-1a 32-bit.

- [ ] **Step 1: Write the failing tests** in `shelf.test.ts`:
  - `pickShelf` is the same for the same day and changes for another day (fixture of 12 web wines: arrays differ
    for `'2026-11-30'` vs `'2026-12-01'`).
  - takes at most 7; every type present in the candidates appears before any type repeats.
  - skips out-of-stock wines and wines whose `photoKind !== 'web'` while any web wine exists.
  - with no web wines returns up to 7 stocked wines (placeholders case); with an empty list returns `[]`.
  - `centreOut(['a','b','c','d','e','f','g'])` equals `['g','e','c','a','b','d','f']`;
    `centreOut(['a'])` equals `['a']`; `centreOut(['a','b'])` equals `['a','b']`.
  - `slotLefts(7, 390)` equals `[13, 65, 117, 169, 221, 273, 325]`; `slotLefts(1, 390)` equals `[169]`.
  - `footTop(360, 220)` equals `360 - 220 * 998 / 1100` (≈ 160.4).
  - `today.test.ts`: `recentlyAdded(demo)` returns up to 8 (update the "three" test); `recentlyAdded(demo, 3)`
    still returns 3.
- [ ] **Step 2: Run** `npx vitest run src/lib/shelf.test.ts src/lib/today.test.ts` → FAIL.
- [ ] **Step 3: Implement** the functions above (pure, no DOM).
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `feat(app): shelf pick, centre-out order and foot offset`.

### Task 3: `PlaceholderBottle.svelte`

**Files:**
- Create: `app/src/components/PlaceholderBottle.svelte`, `app/src/components/PlaceholderBottle.test.ts`

**Interfaces:**
- Produces: `<PlaceholderBottle type={WineType} photo={string | null} vintage={string} />` renders one
  `<svg viewBox="0 0 60 200" class="ph ph-{type}" aria-hidden="true">`: the type's bottle (paths, gradients,
  clip-paths copied from `Placeholders.dc.html` symbols `ph-red` … `ph-sweet`, inlined per instance with ids made
  unique by a per-instance suffix), cream label rect at `LABEL[type]`, a 3 px stripe in `TYPES[type].color`,
  the vintage text, and when `photo` is set an `<image preserveAspectRatio="xMidYMid slice">` over the label.
  `LABEL = { red:[11,116,38,50], white:[14,120,32,46], spark:[9,118,42,46], rose:[12,120,36,40],
  orange:[10,118,40,48], sweet:[16,136,28,36] }`. The bottle's foot is at y 198 of 200.

- [ ] **Step 1: Write the failing tests:** each of the six types renders `svg.ph-{type}`; with `photo` an
  `<image>` with that `href` exists; without, the text is the vintage ("NV" passed through); two instances on one
  page have no duplicate `id` attributes.
- [ ] **Step 2: Run** `npx vitest run src/components/PlaceholderBottle.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Vintage text: Georgia 700 9 px `#3a2a1a` centred at `ly + lh/2 + 6`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(app): a drawn placeholder bottle for each wine type`.

### Task 4: Zoom from the tapped element

**Files:**
- Modify: `app/src/lib/zoom.ts` (`sourceFor`, ~line 99), `app/src/lib/zoom.test.ts`

**Interfaces:**
- Produces: `export function preferSource(el: HTMLElement): void` — the next `sourceFor(id)` returns `el` when
  it carries `data-zoom-id === id` and is fully on screen; otherwise today's rule. The preference is kept for
  the close of that same page (so it lands back in the element it came from) and replaced by the next call.

- [ ] **Step 1: Write the failing test** in `zoom.test.ts`: two elements with the same `data-zoom-id` in `.base`,
  both on screen; after `preferSource(first)`, `zoomIn` hides `first` (its `visibility` is `hidden`) and not the
  second; after the close, `first` is visible again.
- [ ] **Step 2: Run** `npx vitest run src/lib/zoom.test.ts` → FAIL.
- [ ] **Step 3: Implement** with a module `let preferred: WeakRef<HTMLElement> | null`.
- [ ] **Step 4: Run** → PASS (all existing zoom tests still pass).
- [ ] **Step 5: Commit** `feat(app): the zoom opens from the element that was tapped`.

### Task 5: `HeroShelf.svelte` — the shelf, arrival and lift

**Files:**
- Create: `app/src/components/HeroShelf.svelte`, `app/src/components/HeroShelf.test.ts`

**Interfaces:**
- Consumes: `pickShelf`, `centreOut`, `slotLefts`, `footTop`, `localDay` (Task 2); `PlaceholderBottle`
  (Task 3); `preferSource` (Task 4); `openWine` from `stores/nav`; `title()` from `lib/names`.
- Produces: `<HeroShelf wines={WineListItem[]} arrive={boolean} />`. Renders `.hero-shelf` (410 px tall,
  full bleed behind the title, `aria-label` none), glow and floor (`.a-glow`, `.a-floor` values from the
  canvas), and one `<button class="bottle" aria-label={title(w)} data-shelf-bottle>` per wine at
  `left = slotLefts(n, width)[i]`, image 160×220 positioned with `top = footTop(360, 220)`, `data-zoom-id={w.id}`
  on the image wrapper. Placeholder wines use `PlaceholderBottle` scaled to the same foot line.

- [ ] **Step 1: Write the failing tests** (Testing Library, `vi.mock('../stores/nav')`):
  - renders at most 7 bottle buttons, named by wine title, for a 10-wine web fixture.
  - tapping a bottle adds `.lifted` to it and `.dim` to the others; its tag button (`name: title + ' – avaa'`
    is not needed: use the visible name) becomes visible; tapping it again removes `.lifted`.
  - tapping a second bottle moves `.lifted` (exactly one `.lifted`).
  - tapping the tag calls `openWine(id)` and `preferSource` with that bottle's art element.
  - with `arrive` the root has class `arrive` only after all images fired `load` **or** 600 ms passed
    (`vi.useFakeTimers()`; advance 600 → class present with no load events).
  - with no web wines renders placeholder `svg.ph` bottles.
- [ ] **Step 2: Run** `npx vitest run src/components/HeroShelf.test.ts` → FAIL.
- [ ] **Step 3: Implement.** CSS from the canvas: `.ab` slot (52×200), image box, `.p0/.p6` brightness .78,
  `.p1/.p5` .9, `.lifted` translateY(−18px) with `.45s cubic-bezier(.23,1,.32,1)`, `.dim` opacity .45, `.tag`
  smoke glass (left/centre/right alignment by slot), `.lift-pool`. Arrival keyframes `stand`, `light` and delays
  `dl1…dl4` centre-out. Width from `ResizeObserver` on the root. Clicking outside a bottle (a `pointerdown` on
  `document` not inside `.bottle`) clears the lift. Reduced motion: `fade` keyframes, no lift transform.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(app): the Tänään shelf of the cellar's own bottles`.

### Task 6: `AskBar.svelte` and the opening sequence

**Files:**
- Create: `app/src/components/AskBar.svelte`, `app/src/components/AskBar.test.ts`, `app/src/lib/askOpen.ts`,
  `app/src/lib/askOpen.test.ts`
- Modify: `app/src/stores/pairing.ts` (export `QUESTIONS`), `app/src/screens/Pairing.svelte` (import
  `QUESTIONS`; focus hand-over; `data-ask-rise` on heading, help and idea buttons; `data-ask-composer` on the
  composer), `app/src/screens/Pairing.test.ts` (import `QUESTIONS`), `app/src/App.svelte` (chat layer intro)

**Interfaces:**
- Produces:
  - `stores/pairing.ts`: `export const QUESTIONS = ['Mitä grilliruoalle?', 'Mikä pitäisi juoda pian?', 'Kevyt viini alkuillaksi', 'Jotain juhlavaa lauantaille'];`
  - `lib/askOpen.ts`:
    - `export function startAsk(field: HTMLElement, opts: { focus: boolean }): void` — records the field's
      rect, and when `focus` focuses the hidden proxy textarea `#ask-proxy` synchronously (keyboard up on iOS).
    - `export function takeAskOrigin(): DOMRect | null` — read once by the transition.
    - `export function wantsFocus(): boolean` — read once by `Pairing` on mount; it then focuses its composer
      textarea (focus moves from proxy to composer, the keyboard stays up).
    - `export function flood(node: HTMLElement): TransitionConfig` — Svelte `in:` transition. With no origin or
      reduced motion: today's `push` (no origin) or `calm()` (reduced). With an origin, all WAAPI, total ~1 s:
      shelf hop on `.base [data-shelf-bottle] img` (−26px −4° → +2px → 0, 550 ms, 40 ms apart left→right);
      ring element appended to `document.body` at the field centre (scale 1→15, opacity .9→0, 700 ms from
      50 ms, removed on finish); `node` clip-path `circle(28px at cx cy)` → `circle(150vmax at cx cy)` 700 ms
      `cubic-bezier(.77,0,.175,1)` from 160 ms; `[data-ask-composer]` translateY(fieldTop − composerTop) → 0,
      held until 18 % of 750 ms, `--ease-drawer`; `[data-ask-rise]` children rise 10 px, 400 ms ease-out from
      600 ms, 60 ms apart (on the start screen: heading, help, ideas; with a conversation open: the last turn).
      Returns `{ duration: 1100 }`.
  - `<AskBar />`: badge, "Mitä avataan tänään?" (display font 24 px), glass field `<button aria-label="Kysy
    Viiniapurilta">` with placeholder text "Mitä on ruokana?" and send icon, chip row of `QUESTIONS.slice(0, 3)`.
    Field tap: `startAsk(fieldEl, { focus: true }); openChat()`. Chip tap: `startAsk(fieldEl, { focus: false });
    pairing.reset(); openChat(); void pairing.send(q)`. Renders `<textarea id="ask-proxy" class="sr" tabindex="-1"
    aria-hidden="true">` (visually hidden but focusable: 1 px, opacity 0, not `display:none`).
  - `App.svelte`: chat layer `in:flood` instead of `in:push` (out stays `push`).

- [ ] **Step 1: Write the failing tests:**
  - `AskBar.test.ts`: field tap calls `openChat` and focuses `#ask-proxy`; chip "Mitä grilliruoalle?" calls
    `pairing.reset` then `openChat` then `pairing.send('Mitä grilliruoalle?')` (order checked with
    `mock.invocationCallOrder`); only the first three questions are chips.
  - `askOpen.test.ts`: `takeAskOrigin()` returns the recorded rect once, then `null`; `flood` with an origin runs
    a clip-path animation on the node whose first keyframe is `circle(28px at <cx>px <cy>px)` and removes the
    ring element after `onfinish`; two `startAsk` calls in a row leave one ring at most; with reduced motion
    (`matchMedia` stub) no transform/clip-path keyframes run; without an origin it behaves as `push`.
  - `Pairing.test.ts`: when `wantsFocus()` is true at mount, the composer textarea is `document.activeElement`.
- [ ] **Step 2: Run** `npx vitest run src/components/AskBar.test.ts src/lib/askOpen.test.ts src/screens/Pairing.test.ts` → FAIL.
- [ ] **Step 3: Implement** as specified. Ring styles from the canvas `.cl-ring`; chat background wine glow
  from `.cl-bg` goes on `.layer.chat` while it floods (class `flooding`, removed on finish).
- [ ] **Step 4: Run** the same → PASS; `npx vitest run` whole suite → PASS.
- [ ] **Step 5: Commit** `feat(app): Viiniapuri on Tänään, and the chat floods out of its field`.

### Task 7: `RecentShelf.svelte`

**Files:**
- Create: `app/src/components/RecentShelf.svelte`, `app/src/components/RecentShelf.test.ts`

**Interfaces:**
- Consumes: `recentlyAdded` (8), `PlaceholderBottle`, `preferSource`, `openWine`, `TYPES`, `title()`.
- Produces: `<RecentShelf wines={WineListItem[]} />` — heading `<h2>Viimeksi lisätyt</h2>` (display font 24 px),
  a sideways scroller (`overflow-x: auto`, `scroll-snap-type: x proximity`, right-edge fade mask) of 104 px
  items on a plank (canvas `.plank`, `.shelf-glow`). Item: `<button>` with the art (studio image 150 px tall,
  crop box 136 px so the foot lands on the plank at `150 * FOOT`; or `PlaceholderBottle` 124.5 px tall with the
  own label photo when `photoKind !== 'web' && photoUrl`), name (2 lines, display font 16 px, line-height 1.25,
  clamp), label line `${TYPES[type].short} · ${inStock}` (uppercase 10 px, `letter-spacing .09em`, 600).
  `data-zoom-id` on the art. Renders nothing when `wines` is empty.

- [ ] **Step 1: Write the failing tests:** web wine → `img` with its `photoUrl`; `own` photo wine →
  `svg.ph` with `<image href=photoUrl>`; no-photo wine → `svg.ph` with vintage text ("NV" for `vintage: null`);
  label line reads "Kuohuva · 2" for a sparkling wine with 2 bottles; a 60-character name with "Ä" renders in a
  2-line clamp (`-webkit-line-clamp: 2` present in computed style); tap calls `preferSource` + `openWine(id)`.
- [ ] **Step 2: Run** `npx vitest run src/components/RecentShelf.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(app): Viimeksi lisätyt as a shelf, with a placeholder for each type`.

### Task 8: `Today.svelte` composition, greeting title, title bar, arrival once

**Files:**
- Modify: `app/src/screens/Today.svelte`, `app/src/screens/Today.test.ts`, `app/src/lib/today.ts`
  (`mainCard` keeps only the empty-cellar card: `emptyCard(wines): { title; body } | null`)

**Interfaces:**
- Consumes: `HeroShelf`, `AskBar`, `RecentShelf`, `pickShelf`, `localDay`, `recentlyAdded`, `greeting`.
- Produces: Tänään as in the spec: `<h1 class="sr">Tänään</h1>`; visible greeting `<p class="hello">` with
  `greeting(hour) + ','` on line one and the member name on line two (display font 38 px, line-height 1.1;
  no name → one line without the comma); profile button; `HeroShelf` (behind, top 0); `AskBar` at 380 px;
  quick cards; `RecentShelf`. Title bar: sticky as today; its background (`.bar::before`) has `opacity: 0` at the
  top and `1` once `window.scrollY > 40` (passive scroll listener toggles a class; 200 ms opacity transition).
  Arrival: a module-level `let arrived = false` in `<script module>`; the first time the list is ready Today
  passes `arrive={true}` to the shelves and adds `.arrive` to the content (rise delays `dl5…dl9` from the
  canvas), then sets `arrived = true`; later mounts pass `false`.
  Empty cellar: today's "Kellari on tyhjä" card (target add) instead of the shelf, AskBar and RecentShelf.

- [ ] **Step 1: Update/write the failing tests** in `Today.test.ts`:
  - greeting: "Hyvää iltaa," and "Momo" are in `.hello`, the name after a `<br>`; a hidden `h1` named "Tänään".
  - no `button.cta` for a stocked cellar; the field "Kysy Viiniapurilta" and three chips are present.
  - empty cellar shows "Kellari on tyhjä" and no field.
  - first render has `.arrive`; unmount and render again → no `.arrive`.
  - scroll: dispatching `scroll` with `window.scrollY = 41` adds the bar's `scrolled` class.
- [ ] **Step 2: Run** `npx vitest run src/screens/Today.test.ts src/lib/today.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the whole suite `npx vitest run` and `npm run check` → PASS, 0 errors.
- [ ] **Step 5: Commit** `feat(app): Tänään greets with the shelf, Viiniapuri and the recent shelf`.

### Task 9: Sign-in screen

**Files:**
- Modify: `app/src/screens/Login.svelte`, `app/src/screens/Login.test.ts`

**Interfaces:**
- Consumes: `PlaceholderBottle` (types red, rose, spark, white, sweet, no photo, empty vintage text → pass `''`).
- Produces: glow + floor (canvas `.a-hero` login variant), five bottles centre-out (red in the middle, 210 px
  tall; neighbours 190 px, outer 172 px at 85 % opacity, canvas `.sb0/.sb1*/.sb2*`), "Viinikellari" in the
  display font 42 px, then the existing form unchanged. Arrival on mount (bottles `stand`, title and form
  `rise` from 450/520 ms); reduced motion fades.

- [ ] **Step 1: Write the failing test:** five `svg.ph` bottles render; heading "Viinikellari" is level 1;
  existing login tests still pass (no change to the form).
- [ ] **Step 2: Run** `npx vitest run src/screens/Login.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Remove the old `.mark` icon box.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(app): the sign-in screen stands five bottles in warm light`.

### Task 10: e2e, docs, full check

**Files:**
- Modify: `app/e2e/app.spec.ts`, `docs/superpowers/specs/2026-11-30-wine-pwa-design.md` (Motion table)

- [ ] **Step 1: Update e2e:** helper `openChat` clicks `getByRole('button', { name: 'Kysy Viiniapurilta' })`;
  test (b) expects that field instead of `button.cta`. New tests:
  - `(u) Tänään shows the shelf and the field; tapping a bottle lifts it and its tag opens the wine` — route
    `list_wines` to give two wines `label_photo_kind: 'web'` and route their signed URLs to
    `scratchpad`-free inline 1×1 PNGs as test (o) does; click a bottle, expect `.lifted`, click the tag, expect
    the wine page heading.
  - `(v) the field opens Viiniapuri with the cursor in its composer` — after click,
    `expect(page.locator('textarea[aria-label="Viesti"]')).toBeFocused()`; with `reducedMotion: 'reduce'` the chat
    layer has no `clip-path` keyframes (`getAnimations()` check as in test (p)).
  - `(w) no horizontal scroll on Tänään with eight recent wines` (extend test (k) fixture).
- [ ] **Step 2: Run** `npx playwright test` (local Supabase stack up, `supabase functions serve wine-mcp
  --env-file supabase/.env.local` running) → all pass in both projects.
- [ ] **Step 3: Docs.** Motion table rows: arrival (once per launch), lift, Viiniapuri flood; reduced-motion line.
- [ ] **Step 4: Run** `npm test && npm run check && npx playwright test` → all green.
- [ ] **Step 5: Commit** `test(e2e): Tänään shelf and Viiniapuri; docs: motion table`.
