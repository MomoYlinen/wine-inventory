# Viinikellari: bottle photos (follow-up to the PWA): Design

Date: 2026-11-30
Status: approved by the user 2026-11-30
Builds on: [PWA design](2026-11-30-wine-pwa-design.md). Visual source: canvas "Viinikellari PWA", bottom row
"Kuvan tyyli viinin sivulla" (boards PB1–PB4 = the chosen look; component `PhotoLooks.dc.html`).

## Why
First real use on the phone (2026-11-30): adding a wine works, but the app stores the user's raw snapshot,
surroundings included, and the wine page shows any photo as a box on the wine-type colour. The user wants a
clean bottle picture, found on the internet when possible, and a page design that suits photos.

## Goals
- A new wine gets a clean picture without extra work: a product photo from the web when one can be fetched,
  otherwise the user's own photo cropped to the label. **Never the raw snapshot.**
- The wine page and the Kellari tiles look right with a photo (look B, "studio", chosen by the user).
- The user can replace or remove a wine's photo from the wine page.
- The seven small issues left open by the PWA review are fixed in the same round (list at the end).

## Non-goals
- Cutting the bottle out of its background. Brand logos as a fallback (as hard to find as a bottle photo,
  usually the wrong shape; my call, the user did not object).
- A manual crop tool. Searching the web again for an existing wine from inside the app.

## Anti-goals
- A photo of someone's kitchen on the wine page.
- Working around a shop's bot protection to get an image. One ordinary request; if it is refused, fall back.
- A photo that makes the page harder to read in dark mode than no photo.

## Approaches considered
1. **Web photo → cropped own photo → no photo. Chosen** (the user asked for web first and accepted the
   cropped-label fallback when choosing mock-ups). Reuses the server's existing page-to-image fetch.
2. Always the cropped own photo. Simplest and consistent, but the user asked for web photos.
3. Web photo, otherwise force a retake. Blocks adding on a step that often fails (Alko refuses automated visits).

Look: **B "studio"** (user's choice over A "framed on the colour"): a light panel like a shop's product page.

## Design

### Where the photo comes from (new wine, and "add to existing" when that wine has no photo)
1. **While reading the label**, Claude also returns `photo_page_url`: a page (producer or shop) that shows a
   clean bottle photo of exactly this wine, and `label_box`: where the label is in the user's photo
   (x, y, w, h as fractions 0–1). The web search is no longer limited to the two shops, because any site may
   hold the photo; the price is still accepted only from alko.fi / Tallink Silja (checked by the server from
   the URL host, as today). At most 3 searches. Same 45 s budget.
2. **After the wine is saved**, in the background (the toast does not wait):
   - if `photo_page_url` came back → new route `POST /wine-mcp/photo-from-url` `{ wine_id, url }` (member
     session). The server fetches it with the existing `fetchPhoto` (SSRF rules, real-image check, 10 MB) and
     stores it as kind `web`.
   - if that fails or there was no URL → the app uploads the user's photo **cropped**: to `label_box` plus a
     small margin when Claude gave one; otherwise to the camera's frame guide when the photo was taken with
     the in-app viewfinder; stored as kind `own`.
   - if no crop is possible (gallery photo and no `label_box`) → no photo is stored.
3. Manual entry after a failed read: only the frame-guide crop applies; otherwise no photo.

### Data
- New column `wines.label_photo_kind text` (`web` | `own`, nullable; existing photos stay null and are shown
  as `own`). `set_label_photo` gets the kind; the chat tool `set_photo_from_url` stores `web`, the upload
  page and the app's own uploads store `own`. `list_wines` and `get_wine` return it.
- New RPCs `clear_label_photo(p_wine_id)` and `restore_label_photo(p_wine_id, p_path, p_kind)` (member only,
  logged in `wine_edits`; restore accepts only a photo that wine has had before, by its edit history). Every upload gets its own
  file name, so a replaced or removed photo stays in storage and nothing is hard-deleted.
- `photo-from-url` has its own limit: 30 calls per member per day (a second counter column in the same
  table as the label reads). It only accepts a wine that exists and fetches one URL per call. My call.

### Look B on the wine page (only when the wine has a photo; without one the colour hero stays as it is)
- The hero becomes a light panel (light: `#FFFFFF → #E6E6EC`; dark: `#EDEDF0 → #CDCDD4`) with a 6 px stripe
  in the wine-type colour along its bottom edge. Back button and stock pill use light glass with dark text.
- `web` photo: shown whole (contain), about 300 px tall, blended into the panel (`mix-blend-mode: multiply`,
  so a white background disappears), no drop shadow (it would outline the photo's rectangle).
  As the page scrolls, the `web` photo sinks a little behind the page (2rem by the time half the hero is
  gone), grows to 1.04 and tips 2° around its floor line: a CSS scroll-driven animation (`view-timeline` on the
  hero), transform only. Without support (iOS < 26) or with reduced motion it stays still. `own` photos and
  the colour hero do not move.
- `own` photo: a 204 × 252 card (radius 14, cover) with a shadow.
- A round **"Vaihda kuva"** button (camera icon, 44 px) bottom right of the hero, also on wines without a
  photo (there labelled "Lisää kuva"). It opens a small sheet: "Ota uusi kuva" (viewfinder with the frame
  guide, cropped to it, kind `own`), "Valitse kuvista" (stored as is, kind `own`, shown cover-cropped),
  "Poista kuva" (only when a photo exists). No reader call, so it is free and works without the API key.

### Look B in lists
- Kellari tile with a photo: the art block is the light panel; `web` contained, `own` covering the block;
  the stock pill stays; the vintage moves from the large numerals into the line under the name
  ("2019 · Saint-Émilion Grand Cru"). Tiles without a photo are unchanged (colour + numerals).
- Tänään "Viimeksi lisätyt": the small thumbnail shows the photo on the light panel when there is one.
- In both, a `web` photo takes the full height of its panel (contained, never cropped): the studio cut-outs
  carry their own margin (bottle 900 of 1100 px), so the bottle fills the tile without touching its edges.

### Copy (Finnish)
"Vaihda kuva", "Lisää kuva", "Ota uusi kuva", "Valitse kuvista", "Poista kuva"; toast "Kuva vaihdettu"
(no Kumoa); toast "Kuva poistettu" with Kumoa, which puts the removed photo back; error "Kuvaa ei voitu
tallentaa. Yritä uudelleen."

### Testing
- Deno: reader parses `photo_page_url` (https only, no credentials) and `label_box` (four numbers 0–1, w and
  h > 0.05, inside the image; otherwise dropped); route `photo-from-url` (auth, member, limit, fetch failure
  → 502 with Finnish text, never a second attempt).
- pgTAP: kind column and constraint, `set_label_photo` with kind, `clear_label_photo`, counter.
- Vitest: crop maths (label box + margin clamped to the image; frame guide mapped from the viewfinder's
  cover-fit to video pixels), the photo-choice order in the add flow, view models (tile and hero variants by
  kind), the Vaihda kuva sheet.
- Playwright: add with a mocked `photo_page_url` → wine page shows the studio hero; fetch failure → cropped
  own photo; remove photo → colour hero.

### Also fixed in this round (left open by the PWA review)
1. A failed background refresh no longer sets "Ei yhteyttä" unless it was a network failure, and retries once.
2. Fallback for browsers without `AbortSignal.timeout` / `AbortSignal.any` (iOS older than 17.4).
3. A sign-out that the server triggers resets the list, cache, toast and route like "Kirjaudu ulos" does.
4. A refresh requested while a list request is running queues one more.
5. The list refreshes after the member is confirmed on reconnect.
6. `check_wine_values` requires whole years for the drinking window.
7. The `resetApp` test fills the list first.

## Left to the builder
Exact prompt wording for `photo_page_url` / `label_box`; margin size for the crop (about 6 %); sheet layout.
