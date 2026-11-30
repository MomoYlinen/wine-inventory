# Wine page: zoom from the tile, bottle dive, page parts

Status: approved and built, 2026-11-30 (checked by a reviewer; "my call" marks choices made without the user). Builds on `2026-11-30-wine-pwa-design.md` (Motion table) and
`2026-11-30-wine-photos-design.md` (look B, the scroll motion of the bottle).

## Intent

Opening a wine should feel like picking that bottle up, not like turning to another page. The user asked for a
"zoom in" open that looks good, a bottle that makes a "zoom in to out" entrance, and motion for the parts of
the page. They tried three prototypes in chat and chose:

- the page grows out of the tile that was tapped and shrinks back into it ("Zoom from the tile");
- the bottle dives toward its label and pulls back to the whole bottle (option A), at **1.35 s**;
- the page parts rise in one after another once the pull-back is under way.

Success: on the phone (installed PWA, iOS 26) opening a wine reads as one continuous move from tile to page,
going back lands in the same tile, and nothing jumps, flashes or blocks a tap.

### Goals
- Shared-element zoom: Kellari tile art → wine page hero, and back. Tänään "Viimeksi lisätyt" rows zoom from
  their thumbnail the same way.
- Bottle dive and pull-back on `web` photos.
- Staggered entrance of the page parts.
- Drag to go back that shrinks the page toward its tile (replaces the sideways swipe).
- Reduced motion: fades only, nothing moves.

### Non-goals
- No change to the Add modal (`rise`), the review sheet, the profile menu, tabs or the toast.
- No change to the scroll motion of the bottle (it stays as shipped in PR #5).
- No new look for the page itself; only motion.

### Anti-goals (a failure even if it works)
- The page is unusable while it animates: taps on back or the buttons must work during the open.
- A visible jump at the start (bottle size or position not matching the tile) or at the end (snap when the
  animation hands over to the normal layout).
- Dropped frames on the phone: everything must be `transform`, `opacity` or `clip-path`, run by WAAPI
  (compositor), never per-frame layout or Svelte state updates.
- Going back takes as long as opening. Closing stays quick.

## Approaches considered

1. **FLIP with Web Animations (chosen).** Measure the tile, start the page layer scaled and clipped to the tile
   (`transform` + `clip-path: inset(... round r)`), animate to full size with `element.animate()`. The bottle gets
   a counter-transform so it matches the tile's bottle, then its own dive. Runs on the compositor, can be
   interrupted (read the current value, reverse from there) and scrubbed by a finger, and needs no new library:
   the app already has `motion` for its gesture springs.
2. **View Transitions API** (`document.startViewTransition`, Safari 18+). The browser morphs snapshots by
   `view-transition-name`. Less code for the open, but it cannot follow a finger (no drag-to-close), blocks touches
   while it runs, and fights Svelte's own `in:`/`out:` transitions on the layer. Rejected for the gesture.
3. **Whole-page zoom** (grow from 94 % and fade). Simplest, but the user picked the tile zoom.

Builder's call within approach 1: the user handed over the how; this is my pick.

## Design

### Open (tile → page)
- On tap, the tile (or Tänään row thumbnail) records its art element as the zoom source before navigating.
- The wine layer mounts at full size, invisible for one frame, then:
  - **Page layer:** from the tile rect to full screen. Scale `s = max(tileW / viewportW, tileH / heroH)`;
    the clip is the tile rect in page coordinates, centred on the hero, with the tile's corner radius
    (`var(--r-tile)` / s). Duration **720 ms** (the 1.35 s dive scaled the way the prototype scaled it:
    480 × 1350 / 900), `--ease-drawer` `cubic-bezier(0.32, 0.72, 0, 1)`.
  - **Bottle position:** a wrapper around the hero photo gets a counter-transform (translate + scale, origin
    0 0) so at t = 0 the photo sits exactly where the tile's photo is, animating to identity on the same timing
    as the page.
  - **Bottle dive (`web` only):** a second wrapper scales 1 → 1.9 → 1 around the label (origin 50 % 65 %), over
    **1350 ms**: 0–42 % on `cubic-bezier(0.77, 0, 0.175, 1)`, 42–100 % on `--ease-out`
    `cubic-bezier(0.23, 1, 0.32, 1)`. Separate wrappers keep it clear of the img's scroll-driven animation.
  - **`own` photos and wines without a photo** (my call): their tile art cannot be matched by a uniform scale
    (cover crop vs. card; numerals vs. outlined bottle). A clone of the tile art sits on top of the hero inside
    the page layer, at the tile rect in page coordinates, so it grows with the zoom, and fades out over the
    first 240 ms (`ease`). `web` photos need no clone.
  - **Tab bar** (my call): stays mounted while the page opens and fades out over the first 200 ms; at the start
    of a close it fades back in over the 400 ms. It is still not focusable while the page is open.
  - **Source tile:** its art is hidden (`visibility: hidden`) while the page is open, so the photo looks lifted
    out of the grid; shown again when the page has fully closed.
  - **Screen below:** stays still (no −25 % drift any more), still `inert` while covered.
- The hero must show the photo at once: until `getWine` returns, the page draws the hero from the list item
  already in `$wines` (photo URL, kind, type colour, stock). The rest of the page waits for the detail as today.

### Page parts
- Back button, stock pill, photo button, title, origin, facts strip, drinking window, description, Tiedot,
  Arviot, Historia and the drink bar each rise 10 px and fade in: 320 ms `--ease-out`, 40 ms apart, starting at
  42 % of the dive (567 ms). For `own` photos and wines without a photo (no dive) they start at 160 ms.
- If the detail arrives after its slot has passed, those parts play the same rise when they appear (no stagger
  wait). They never animate again on a refresh of the same page.

### Close (page → tile)
- Back button, browser/system back, or a committed drag: the page parts fade out in 120 ms while the page layer
  and bottle wrapper animate from their **current** values to the tile rect, **400 ms** `--ease-drawer`.
  The dive is dropped at once (bottle at scale 1).
- **Closing from further down the page** (my call): the shrink always lands the hero in the tile. At the start
  of the close the scroll container jumps to the top and its content gets `translateY(-oldScrollTop)`, so
  nothing moves on that frame; that offset then animates to 0 together with the shrink (same 400 ms, same
  curve), so the page scrolls back up while it shrinks, as the App Store cards do. At scroll top the bottle's
  scroll drift is back at rest, so the counter-transform does not need to cancel it.
- The tile is looked up again at close time (by wine id, `data-wine-id`), because the list may have
  re-rendered. When it is not on screen or not found (cold link, wine filtered out, finished wine hidden),
  the page shrinks to 94 % and fades out in 250 ms instead. The open has the same fallback when there is no
  source (cold link or hash change).
- An open that is still running can be closed: every running animation is committed and reversed from where
  it is.

### Drag to go back
- Replaces `swipeBack`. Starts on a horizontal drag from the left 24 px edge (as now) or a downward drag that
  begins on the hero while the page is scrolled to the top. Not while the review or photo sheet is open.
- While dragging (my calls on the numbers): `d` is the distance along the gesture's own direction (x for the
  edge drag, y for the hero drag), `p = min(d / 260 px, 1)`; page scale `1 − 0.2·p`; the page follows the finger
  at 35 % of its offset on both axes (it drifts freely, like the iOS zoom dismiss); corner radius grows to
  32 px. Written straight to `style.transform` / `clip-path` (no state).
- Release: commit when `d + project(velocity)` passes 65 px (25 % of 260) — then the close above runs from the
  current values. Otherwise spring back to rest with the existing settle spring (bounce 0, 0.35 s).

### Reduced motion
- Open and close are the existing 200 ms opacity fade (`calm()`); no zoom, no dive, no rise (parts appear at
  once), drag-to-close is not attached (as today).

### Where things live (proposal)
- `lib/zoom.ts`: source recording, geometry (pure functions, unit-tested), open/close/drag animations.
- `App.svelte`: the wine layer uses the zoom instead of `in:push out:push`; `.base.under` drift removed.
- `Wine.svelte`: the two bottle wrappers, the preview hero from `$wines`, `data-rise` markers for the parts.
- `WineTile.svelte`, `Today.svelte`: `data-wine-id` on the art/thumb and source recording on tap.
- `gestures.ts`: a third gesture (shrink) next to `swipeBack`/`swipeDown`, reusing velocity and `shouldCommit`.
- Spec updates: the Motion table in the PWA design and this doc.

## Testing
- Unit: geometry (tile rect → start transform and clip, bottle counter-transform), reduced-motion path, the
  fallback when no source, close-from-current, gesture thresholds.
- e2e (390 × 844, light + dark): opening from a Kellari tile and from Tänään shows the page; the tile art is
  hidden while open and visible after back; reduced motion opens without transforms; the existing suite passes.
- Manual on the phone: feel of 1.35 s, drag back from the edge and from the hero, interrupting the open.

## Left to the builder
- Exact wrapper markup, names of helpers, how sources are stored (module variable is fine).
- Whether the drag uses Motion's `animateValue` or WAAPI for the spring back, as long as it is compositor-only
  at rest and keeps the finger's velocity.
- Rounding and `will-change` only if a 1 px shift shows up on the device.
