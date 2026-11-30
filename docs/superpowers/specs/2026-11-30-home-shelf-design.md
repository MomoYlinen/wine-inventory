# Tänään: the shelf, Viiniapuri on the home screen, Instrument Serif

Status: approved by the user 2026-11-30 (checked by a reviewer). "My call" marks choices the user did not make.
Visual source: canvas "Viinikellari PWA" (claude.ai artifact `C2wuHNWxp5R84scDKFtVBn`), row
"Tänään – kotiin tullessa", boards HA1–HA7. The boards are one component, `Welcome.dc.html` (look `a`, font
`instrument`); its CSS holds every size, colour, delay and curve below, and the six placeholder bottles are in
`Placeholders.dc.html`. **Copies of both are in the repo** at `docs/design/viinikellari-canvas/`: copy values
from them, they are the visual source of truth. HB/HC boards are rejected alternatives.
Builds on: `2026-11-30-wine-pwa-design.md` (Tänään, Motion table), `2026-11-30-wine-photos-design.md`
(studio photos, `web` vs `own`), `2026-11-30-wine-page-zoom-design.md` (zoom from a source element),
`2026-11-30-wine-pairing-chat-design.md` (Viiniapuri).

## Intent

Opening the app should feel like coming home to the household's own cellar, and it should be obvious at a glance
that this is a wine app. Today both the sign-in screen and Tänään are grey iOS system screens with one small
bottle icon. The user's rules: **no new generated text** ("we just want to feel more welcomed"), and **text is not
the answer**: the identity comes from pictures, light, motion and type. Now that Viiniapuri exists, Tänään should
also look like the place where you talk to it.

The user chose, on the canvas:
- **A "Hylly"**: the household's own bottles standing in a row in warm wine-coloured light at the top of Tänään.
- The Viiniapuri entry drawn **like the chat itself** (its composer field and question chips), not a card.
- Bottles **aligned** (same scale, feet on one line) and **tappable** ("something happens if we click").
- A **"crazy" animation** when Viiniapuri opens.
- "Viimeksi lisätyt" as a **shelf of our own bottles**, with a **placeholder per wine type** when a bottle has
  no studio photo yet.
- **Instrument Serif** for titles.

Success: on the phone (installed PWA, iOS 26, dark and light) opening the app shows the shelf settle in under a
second, every bottle stands on the same line, Viiniapuri is one tap away and opens with a moment of delight, and
nothing blocks a tap or drops frames.

### Goals
1. Hero shelf of up to 7 studio bottles from the cellar, with an arrival animation and tap-to-lift.
2. Viiniapuri field + question chips on Tänään; opening animation into the chat.
3. "Viimeksi lisätyt" becomes a sideways shelf with per-type placeholder bottles.
4. Instrument Serif for display titles across the app.
5. Sign-in screen with drawn bottles and the serif title.

### Non-goals
- No new server calls, no generated or rotating copy, no database changes.
- Kellari, the wine page layout, the Add flow and the chat itself are unchanged, apart from the title font
  (and the chat's entrance, see "Opening Viiniapuri").
- Placeholder bottles are not used outside the "Viimeksi lisätyt" shelf in this change (Kellari tiles keep their
  current numerals/colour art).

### Anti-goals (a failure even if it works)
- Bottles at different scales or with feet off the line; a bottle photo popping in late after the animation
  finished on empty space.
- The arrival replaying on every tab switch, or making Tänään slower to use (taps must work during it).
- Anything but `transform`, `opacity` (and `clip-path` for the one flood) animated; per-frame Svelte state.
- English in the UI; the font file making the offline app fail or flash a fallback on every launch.

## Approaches considered (look)
Three directions were drawn on the canvas, each with dark, light and sign-in boards:
| | What | Trade-off |
|---|---|---|
| **A Hylly (chosen)** | Own studio bottles in a row in warm light | Most welcoming, reads as wine instantly; depends on photos loading |
| B Valokeila | One "bottle of the day" in a spotlight stage | Strong but only one bottle; needs a pick rule |
| C Viinihylly | The whole cellar as a rack of coloured capsules | Instant, data-true, but abstract |

How it is built (my call, the user handed over the how): plain Svelte markup + CSS keyframes for the arrival
(runs once, compositor-only), WAAPI for the Viiniapuri opening (needs to start from measured positions, like the
zoom), no new libraries. View Transitions were not chosen for the same reasons as in the zoom design.

## Design

### Type: Instrument Serif (user's choice)
- Google Font "Instrument Serif", regular 400 only (it has one weight). **Self-hosted** as a latin-subset `woff2`
  in `app/public/fonts/` (my call: works offline, no third-party request; the PWA's service worker precaches it).
  `@font-face` with `font-display: swap` and a metric-matched fallback (`Georgia`, `size-adjust` tuned so the
  swap does not jump) (my call).
- A `--font-display` token. Used for (my call on the list, from the canvas):
  - screen titles: the Tänään greeting, "Kellari", "Viinikellari" (sign-in), the chat's "Mitä avataan tänään?";
  - the Tänään "Mitä avataan tänään?" line and section heading "Viimeksi lisätyt";
  - wine names in the shelf name tag and under the recent shelf, and the wine page `h1`.
- Because Instrument Serif is narrow and light, titles are set larger than today (canvas `.f-is` rules: 34→42 px
  large titles, 20→24 px section titles, 28→34 px chat heading, 15→16 px shelf names), weight 400, no negative
  tracking. Body, buttons, numbers and the tab bar stay SF.
- **Line height** (user asked; checked in WebKit at these sizes with ä/å/ö, image in the session): Instrument
  Serif's content area is 1.30 em (ascent .99, descent .31), taller than SF. Multi-line titles use
  `line-height: 1.15` (the chat heading goes from 1.1 to 1.15 so an Å ring cannot touch a descender above it);
  the two-line greeting keeps 1.1; clamped two-line names keep 1.25 (the clamp box clips under 0.5 px, invisible);
  single-line section titles 1.25.
- Small "label lines" under wine names on the recent shelf: uppercase, `letter-spacing .09em`, 10 px, weight 600
  (e.g. "KUOHUVA · 1").

### Tänään layout (top to bottom; canvas HA1/HA2, scrolled HA4)
1. **The greeting is the title** (user: "the Tänään text doesn't bring anything"; "put the name on its own row"):
   "Hyvää iltaa," / "Momo" on two lines in Instrument Serif 38 px, line-height 1.1, profile button on the right.
   The visible "Tänään" heading is removed; an `h1` "Tänään" stays for screen readers (the tab bar already shows
   it). Without a member name: the greeting alone on one line.
2. **Hero shelf** behind the title (full width, 410 px tall area; it scrolls with the page).
   - **Title bar** (my call, canvas HA1 vs HA4): it stays pinned as today, but at the top of the page it has no
     background, so the glow and bottles show through; once the page has scrolled ~40 px its existing gradient +
     blur background fades in (200 ms), as on HA4.
3. **Viiniapuri**: a 30 px round wine badge (wine-glass glyph on a `#8E1D3A` radial gradient) + "Mitä avataan
   tänään?"; below it the glass field "Mitä on ruokana?" with the black send button, identical in size and
   look to the chat composer; below that a sideways row of glass chips with the first three of the chat's
   ready-made questions, bleeding to the screen edges with a fade on the right.
4. Quick cards "Lisää viini" / "Onko meillä?" as today.
5. **"Viimeksi lisätyt" shelf**.
6. Tab bar as today.
- Empty cellar: today's "Kellari on tyhjä" card stays (no shelf, no Viiniapuri field), unchanged.
- Light mode: same layout; the warm glow and floor use the light tokens from the canvas (`.vk.light`).

### Hero shelf
- **Which bottles** (my call): in-stock wines with a `web` (studio) photo, up to 7. The pick changes once a day
  (seeded by the local date) so the shelf feels alive without new text, and prefers variety: one per wine type
  first, then the most bottles in stock. Order on the shelf is the pick order arranged centre-out (first pick in
  the middle).
- Fewer than 7: the row is centred with the same spacing. **None** with a studio photo: the shelf shows
  placeholder bottles (below) for up to 7 stocked wines instead.
- **One scale, one floor** (user: "aligned well"): every photo is drawn at the same size (220 px tall image,
  160 px wide box, 52 px slot pitch) and placed so its foot sits exactly on the floor line.
- **The photos are already normalised** (measured on all 39 `web` photos in production): each is an 800×1100
  transparent cut-out (alpha channel; no white background) with the bottle's top at y 100–107 and its foot,
  where the bottle meets its mirrored reflection, at y 998–1000. So the foot is a constant, `FOOT = 998 / 1100`
  of the image height; no per-image measurement (my call; the first canvas draft guessed 1021 for two photos,
  which is what made Perrier-Jouët and Minuty stand 4 px high). The photos pipeline that makes `web` photos
  must keep producing this frame; if it ever changes, this constant moves with it.
- Outer slots are dimmed (`brightness .78` / `.9`) for depth.
- Warm light: radial wine glow behind and a soft floor highlight (canvas `.a-glow`, `.a-floor`).
- **Tap a bottle** (user asked "something happens"): the bottle lifts 18 px (`.45s` ease-out), a light pool
  appears under it, the others fade to 45 %, and a smoke-glass name tag rises above it with the wine name and a
  chevron (left/right aligned for edge bottles). Tapping the **tag** opens the wine page with the existing zoom,
  the lifted bottle image being the zoom source. Tapping the same bottle again, another bottle, or anywhere else
  on the page puts it back. Only one lifted at a time.
- Each bottle is a button labelled with the wine name; the tag is reachable by keyboard.

### Arrival (once per app launch)
- Runs the first time Tänään is shown after the app starts (cold start or unlock with a reload), not on tab
  switches or when coming back from a pushed screen (my call).
- Sequence (canvas delays): glow fades in over 1.1 s; bottles rise 40 px with a 0.96 scale, 0.8 s ease-out
  `cubic-bezier(.23,1,.32,1)`, centre first then outwards 80 ms apart; Viiniapuri row, chips, quick cards and
  the recent shelf rise 10 px and fade in from 450 ms, ~70 ms apart.
- **Waits for the pictures**: the bottles start when all hero images have decoded or after 600 ms, whichever is
  first; an image that arrives later fades in in place (no rise) (my call).
- Taps work during the arrival.

### Opening Viiniapuri (user: "crazy animation")
- Tapping the field opens the chat with the cursor in its composer (keyboard up); tapping a chip opens the chat
  and sends that question at once (my calls).
- **When a conversation is already open** (it lives in memory until the app restarts) (my calls): the field
  opens it as it is (continue where you left off; step 5 below then shows the existing turns rising in instead
  of the start screen); a chip always starts a new conversation (`pairing.reset()`, then send), because a
  ready-made question is a fresh start. The Tänään field and chips look the same in both cases.
- Sequence, ~1 s, canvas HA5:
  1. the shelf bottles hop in a wave, left to right (−26 px and −4° then back, 0.55 s, 40 ms apart) and the glow
     flares;
  2. a wine-coloured ring bursts from the field (scale ×15 and fade, 0.7 s);
  3. the chat screen floods out of the field as a growing circle (`clip-path: circle()` from the field's centre,
     0.7 s, `cubic-bezier(.77,0,.175,1)`, starting at 160 ms); its background carries a wine glow at the bottom;
  4. the field itself travels down into the chat's composer place (measured start, ease-drawer, ~0.75 s), so
     the composer the user tapped is the one they type in;
  5. the chat heading, help line and questions rise in from 600 ms.
- This replaces the chat's current sideways `push` when it is opened from Tänään's field or chips. Back from the
  chat (button or swipe) keeps today's behaviour (my call: closing should be quick and familiar).
- iOS only raises the keyboard for a focus inside the tap; the builder must focus a field synchronously in the
  tap handler (for example a hidden input moved into the composer, or mounting the composer first) — see
  "Left to the builder".

### "Viimeksi lisätyt" shelf (canvas HA4)
- Heading in Instrument Serif; no "Kaikki" link (my call: Kellari has no matching sort to land on).
- The newest in-stock wines (up to 8, today's rule from `recentlyAdded`, raised from 3), standing on a lit plank,
  scrolling sideways with a fade on the right. Each item: bottle (150 px image, foot on the plank), name (2 lines,
  Instrument Serif 16 px, centred), label line "TYPE · COUNT". Tap opens the wine page with the zoom from that
  bottle.
- **Studio photo**: the photo, foot-aligned as in the hero.
- **No studio photo** (user: "each wine type should have their own placeholder"): a drawn bottle of the wine's
  type, same height on the same plank:
  | Type | Bottle |
  |---|---|
  | Punainen | Bordeaux, high shoulders, dark glass, red capsule |
  | Valkoinen | slim Alsace bottle, green glass, pale capsule |
  | Kuohuva | Champagne bottle, gold foil down the neck |
  | Rosé | clear glass, pink wine |
  | Oranssi | clear glass, amber wine |
  | Jälkiruoka | half bottle, clear glass, golden wine |
  On its label: the household's own label photo (`own` kind), cover-cropped, when there is one; otherwise the
  vintage ("NV" when none) on cream paper with a stripe in the type colour. The six SVG symbols and label
  rectangles are in the canvas file (`ph-red` … `ph-sweet`, `LABEL`).

### Sign-in (canvas HA3)
- Warm glow and floor as on Tänään, five drawn bottles (red, rosé, sparkling, white, dessert capsules) standing on
  the line, "Viinikellari" in Instrument Serif, then today's fields and button. The household's photos cannot be
  shown before sign-in (signed URLs), hence drawn bottles. Same arrival (bottles rise, title and form fade in).

### Reduced motion
- Arrival, hop, ring and lift become 200 ms opacity fades (nothing moves); the chat opens with the existing calm
  fade; the badge's breathing glow is off. Reduced transparency: glass falls back to solid cards as elsewhere.

## Constraints
- 390×844 first; iOS Safari standalone PWA; light and dark; prefers-reduced-motion.
- Photos are signed URLs from `labels` (already loaded for the list); no new fetches except the font file.
- Finnish UI copy only; existing strings reused ("Mitä avataan tänään?", "Mitä on ruokana?", the chat's
  ready-made questions).

## Where things live (proposal)
- `screens/Today.svelte`: layout; new `components/HeroShelf.svelte`, `components/RecentShelf.svelte`,
  `components/AskBar.svelte` (field + chips), `components/PlaceholderBottle.svelte`.
- `lib/shelf.ts`: daily pick, centre-out order, foot offset from `FOOT` (pure, unit-tested).
- `lib/today.ts`: `recentlyAdded` limit 8.
- `App.svelte` / a new `lib/askOpen.ts`: the opening sequence for the chat layer when opened from the field.
- `screens/Login.svelte`: drawn bottles and title.
- `styles/tokens.css`: `--font-display`, glow/floor tokens; `public/fonts/instrument-serif-latin.woff2`, added to
  the service worker's precache (`globPatterns` in `vite.config.ts` does not include `woff2` today). Licence:
  SIL Open Font License, the licence file goes next to the font.
- Specs: this doc; Motion table in the PWA design gets the arrival, lift and Viiniapuri opening rows.

## Testing
- Unit: daily pick (deterministic per date, variety, fewer than 7, none), centre-out order, foot offset, placeholder
  choice per type and photo kind, `recentlyAdded` limit.
- Component: tap lifts one bottle and shows its tag; tag opens the wine; chip opens chat with that question.
- e2e (390×844, light + dark): Tänään shows the shelf and the field; field opens the chat with focus in the
  composer; reduced motion has no transform keyframes; the existing suite passes.
- Manual on the phone: arrival feel, keyboard raised on field tap, the font with ä/ö, no layout jump on font swap.

## Left to the builder
- Component split and names; whether the arrival uses CSS classes or WAAPI, as long as it is compositor-only.
- The technique for raising the iOS keyboard inside the tap.
- Which element is the zoom source when the same wine stands on both shelves (the one that was tapped).
- Whether the base screen still drifts under the chat during the flood (it is covered by it).
