# Viinikellari: studio photos for new wines, automatically: Design

Date: 2026-12-23
Status: approved by the user 2026-12-23
Builds on: [wine photos](2026-11-30-wine-photos-design.md), which left cutting out the bottle as a non-goal.

## Why
All 59 wines now have a studio photo, but each was made by hand on a Mac. A wine added from now on gets the member's
cropped label instead: of the 20 label reads so far, one led to a web photo. The label reader looks for the photo as a
side task and almost never reports a page.

## Goals
- A new wine gets a studio photo by itself, within about two minutes, whether it was added in the app or in a chat.
- It looks like the other 59: bottle cut out, 900 px tall on an 800 × 1100 canvas, floor line at y = 1000, soft shadows
  and a faint reflection, WebP with transparency, kind `web`.
- Saving a wine is as fast as today. Until the studio photo arrives (or if none is found) the cropped label shows.

## Non-goals
- Redoing photos of wines that already have one. Making a studio photo from a member's own snapshot.
- A progress indicator. Backgrounds that are not plain (those pictures are skipped).

## Anti-goals
- Replacing a photo a member chose. Showing the wrong wine. Working around a shop's refusal: one ordinary request.

## Approaches considered
1. **On the server, after saving. Chosen.** Covers the app and the chat. Risk: 2 s of computing per request.
2. On the phone (canvas). No computing limit, but misses wines added in a chat and stops when the app is closed.
3. On the Mac (Apple Vision). Best cut-outs, but only while the Mac is on.

Measured: the studio step takes about 0.4 s per photo in Supabase's runtime on a Mac, and cut out all 15 test photos
cleanly, including the four that had needed Apple Vision. Not yet measured on the hosted service.

## Design
**One job per wine**, `runStudioJob`:
1. Stop if the wine has a photo other than the label the app just stored. Count the search against the member's 30
   photo fetches a day. Remember the wine's version: its photo, every change of it, producer, name and colour.
2. Try the page the label reader found, if any. Otherwise (or if that fails) Claude searches the web and reports up to
   5 pages. If none works, Claude is told why for each and may report once more. At most 8 pages in all.
3. For each page, up to 4 picture addresses: JSON-LD product image, `og:image`, `twitter:image`; the full-size original is tried
   before a shrunken version of the same address.
4. For each picture: cut out the bottle. Skipped when the background is not plain, the bottle is under 500 px tall in
   the source, or the shape is not one bottle (height/width outside 2.2 to 5.5). At most 3 pictures go further.
5. Claude sees the original and a small preview of the result, and answers whether it is this wine (another vintage is
   fine), one whole standard bottle, and cleanly cut.
6. Store it only if the wine is still at the version from step 1, so a photo chosen, removed or put back stays.
- The job stops after 110 s. Any failure leaves the photo as it was.

**App:** after saving, upload the cropped label first (as today, only if the wine has none), then ask
`POST /studio-photo { wine_id, page_url?, replaces }`, where `replaces` is that label. The server finishes the job even if the app is closed. The open app
refreshes when the answer says a photo was stored.

**Chat:** `add_bottles`, `add_to_wishlist` and `log_tasting` start the job when they created a new wine. The server instructions no
longer tell the assistant to search for a photo. `set_photo_from_url` also gives the studio look; when the picture
cannot be cut out it is stored as it is and the answer says so.

**`/photo-from-url`** stays for app versions still open on a phone, and now stores a studio photo or fails (then the old
app uses its cropped label).

**Computing time:** the 2 s belong to a worker, not to a request, and a worker handles many requests. So there are three
functions. `wine-mcp` counts the search and hands it over; `studio-search` searches, checks and stores; `studio` cuts out
one picture. The last two accept only the service key. Whoever called asks once more when a worker was stopped, and gets
a fresh one. Pages are read in one pass, and at most 500 tags and 20 product pictures of each are looked at.

**Without an `ANTHROPIC_API_KEY`** the job does nothing: no photo is stored that nobody has looked at.

**Cut-out:** transparent pictures use their own transparency. Otherwise the plain background is filled from the edges;
in the lowest tenth the fill also follows soft grey floor shadows; the largest remaining piece is the bottle.

## My calls
- Model `claude-sonnet-5-5`, the one the rest of the function uses. About $0.15 per new wine (15 trial searches: $0.06 to $0.28).
- The image codecs (jSquash, WebAssembly) are stored in the repo as text, because files next to the code are not
  deployed with `--use-api`.
- Pictures over 12 megapixels or 3 MB are skipped (256 MB of memory).

## Changed while building
- The cut-out and the search moved to functions of their own, and pages are read without patterns that slow down on odd pages: both after
  runs with the 2 s limit on.
- "Only if unchanged" was not enough: a photo chosen before the search began would have been replaced. Now the app says
  which photo may be replaced, and the database compares a version instead of a path (independent review).
- Claude's web search does not allow `disable_parallel_tool_use`, so several reports in one answer are handled.

## Testing
Deno unit tests for each part with fakes; pgTAP for the new database function; Vitest for the app order; Playwright for
both outcomes; then a live run on real wines, shown to the user before anything is deployed.
