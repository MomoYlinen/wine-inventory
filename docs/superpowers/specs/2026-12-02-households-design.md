# Households: one app, several cellars, one shared wine catalog

## Intent

Momo's sister and her husband want to use the wine inventory for their own home. The app was built for one household:
every signed-in member sees and changes everything. This change makes the app hold several households in the same
Supabase project, with one shared catalog of wines (product facts and photos) and everything about a household's own
bottles kept private to that household.

The current household's data (wines, stock history, reviews, edits, wishes, tastings, photos, chats, counters) must come
through the change intact. Losing or mixing it up is the one outcome that would make this a failure even if the new
household works.

## Goals

- A second household (two members) can sign in and use the app, the MCP connector, the label reader and Viiniapuri
  exactly as Momo's household does today.
- When a member of either household scans or searches a wine that already exists in the catalog, it is found and reused
  with its facts and photo, and no second photo is fetched. The label reader still runs on every scan (it is how the
  wine is identified from the photo); skipping it for known wines is out of scope.
- A household sees only its own stock, purchases (price, store), reviews and notes, tastings, wishlist, Viiniapuri
  chats, member names and counters.
- All existing data becomes "household 1" without any row being lost or changed in meaning. Every wine's stock for
  household 1 is the same after the migration as before.

## Non-goals

- Inviting, joining or leaving households from the app. Households and members are created by the owner with a script.
- A member belonging to two households, or moving between households.
- Showing a household anything about another household (how many bottles, what they paid, what they thought of it,
  who they are). The catalog itself is shared, so a household can find a wine the other household added; that is the
  point of sharing and is accepted.
- Per-household copies of product facts. Facts are shared; there is one truth per wine.
- Any change to photo storage. Existing files stay where they are.

## Anti-goals

- Any household row (event, review, wish, tasting, chat, counter) being readable by a member of another household
  through any table, view, function, MCP tool or Edge Function route, or writable by one except through the two
  catalog-wide operations named under Functions (`merge_wines` moving rows to the target wine, and closing a wish that
  a merge makes a duplicate).
- Running the migration on production before it has run cleanly on a copy of production data.

## Approaches considered

1. **Shared catalog, household-scoped data (chosen).** `wines` and the `labels` bucket stay global. Every table that
   records what a household did gets a `household_id`. Less work than separating everything, and fixes to a wine's facts
   or photo reach everyone.
2. **Copy on first use.** Each household has its own wine rows; a wine found in another household is copied in, photo
   included. Edits never cross over, but neither do fixes, and it needs per-household wines plus a copy step.
3. **Fully separate cellars.** Rejected by Momo: the households should use the same products.

Within approach 1, the household is stamped on every household table (not derived through `wine_id` or `member_id` at
read time), and the database refuses a row whose household doesn't match its member. Deriving it with joins was
rejected: one missed join leaks data and nothing in the database would catch it.

## What is shared and what is private

| Data | Scope |
| --- | --- |
| `wines` (facts, ref price, photo path and kind, `merged_into`, `identity_key`) | Shared catalog |
| `labels` storage bucket | Shared (any member reads any photo) |
| `wine_edits` (history of fact edits) | Shared through `get_wine` only; another household's member shows as "Toinen talous" instead of a name, and `member_id` is never returned for them |
| `members` | Household |
| `events` (purchase, consume, adjust) and therefore stock | Household |
| `reviews`, `wishes`, `tastings` | Household |
| `photo_upload_tokens`, `label_reads` (daily counters), `pairing_chats` | Household (they already belong to a member) |

## Data model

- New table `households (id uuid pk, name text not null, created_at)`. RLS on; a member can read only their own row.
- `members.household_id uuid not null references households`. A member's household never changes (a trigger refuses
  an update of `household_id`).
- Unique `(id, household_id)` on `members` so other tables can reference the pair.
- `household_id uuid not null` on `events`, `reviews`, `wishes`, `tastings`, `photo_upload_tokens`, `label_reads`,
  `pairing_chats`, with a composite foreign key `(member_id, household_id) → members (id, household_id)`. On `wishes`,
  `closed_by` gets the same pairing with the row's household.
- A `before insert` trigger on each of those tables fills `household_id` from the member's row, so every existing
  `insert` keeps working and cannot pick the wrong household. The composite key is the backstop.
- `reviews.event_id`, `wishes.closed_by_event`: the referenced event must be in the same household (composite key
  `(event_id, household_id) → events (id, household_id)` with a unique `(id, household_id)` on `events`).
- `wishes_open_uniq` becomes unique on `(household_id, wine_id) where closed_at is null`: each household can have its
  own open wish for a wine.
- `reviews_general_uniq` and `reviews_event_member_uniq` stay as they are (they are already per member).
- `wine_stock` view: per household, `(household_id, wine_id, in_stock)`. Functions read the caller's row of it; a wine
  with no row has stock 0.
- New `private.current_household_id()`: the caller's household, raising `not_a_member` like `current_member_id()`.

## Row-level security

The app reads everything through RPCs except its own `members` row (`app/src/lib/api.ts`). Policies still matter as the
second wall.

- `wines`: a member may select a wine only if their household has a row on it (event, review, wish or tasting).
  `wine_edits`: a member may select only rows written by their own
  household's members. This keeps the full catalog list and other households' `member_id`s and timestamps out of
  direct reach; the rest of the catalog is reachable only by searching it (`find_wines`, `scan_match`) or by a wine id
  through `get_wine`. (The app and the function read neither table directly; existing pgTAP tests do, and stay
  valid with a single household.)
- `members`, `households`, `events`, `reviews`, `wishes`, `tastings`: select only where `household_id` is the caller's.
- `photo_upload_tokens`, `label_reads`, `pairing_chats`: no access, as today.
- Storage `labels` read policy: unchanged (any member).

## Functions

Every function that reads or writes household tables is rewritten to filter by `private.current_household_id()` (or,
for the service-role functions that take `p_member_id`, by that member's household). The rules:

- **Catalog searches see the whole catalog:** `find_wines`, `scan_match`, the duplicate check in `add_bottles` and
  `save_scan`. Their `in_stock` is the caller's household stock (0 for a wine only the other household has). This is
  how the sister's scan finds Momo's wine and reuses its facts and photo.
- **Listings show only the caller's household:** `list_inventory`, `list_wines`, `list_wishes`, `list_drunk`,
  `pairing_cellar`. Each keeps today's rules, with "has events" and "stock" meaning the caller's household. In
  particular `list_wines` still leaves out wines the household has only wished for or tasted (as
  `15_scan_wishlist.test.sql` expects).
- **`get_wine` on any catalog wine:** facts and the shared edit history for everyone; events, reviews, wishes,
  tastings and stock only from the caller's household. In the edit history, a member of another household is named
  "Toinen talous".
- **`pairing_wine_details`:** same split as `get_wine`.
- **Writes:** `add_bottles`, `drink_bottle`, `adjust_stock`, `review_wine`, `save_scan`, `remove_wish`, `reopen_wish`,
  `set_wish_note`, `undo_tasting`, `restore_tasting` act only on the caller's household rows. An id belonging to another
  household behaves exactly like an id that doesn't exist (same error), so ids leak nothing.
- **`undo_last`:** the caller's own last action, as today. Its stock check uses the caller's household stock, and its
  "reopen the wish unless another wish of the wine is open" rule looks only at the caller's household.
- **`create_photo_upload_token`:** per member, as today; the wine is a catalog wine.
- **Stock checks** (`drink_bottle` refusing at 0, `adjust_stock` not going below 0, `merge_wines` stock sums) use the
  caller's household stock.
- **Shared fact writes:** `update_wine`, `set_label_photo`, `clear_label_photo`, `restore_label_photo` change the
  shared wine for any member. These touch only `wines` and `wine_edits`, which have no household, so they need no
  scoping. The exception is an identity edit (below).
- **`update_wine` changing identity (producer, name or vintage), this release:** if no other household has any row
  (event, review, wish, tasting) on the wine, it is edited in place, as today. Otherwise the edit is refused with a new
  error `shared_identity` ("Viiniä käyttää myös toinen talous; tuottajaa, nimeä tai vuosikertaa ei voi muuttaa."), and
  nothing changes. Momo chose this because the households' first wines are not expected to overlap.
- **Later phase, not in this release — decided by Momo: an identity edit on a shared wine becomes a new entry.**
  Build it when overlap actually happens:
  - The shared wine is left as it is. The edit creates a new catalog wine: a copy of the facts and photo path
    with the changed fields applied. All of the caller's household's rows on the old wine move to the new one. The
    other household keeps the old wine untouched. Both wines get a `wine_edits` row noting the split.
  - If the new identity already exists in the catalog, no new wine is made: the caller's household's rows move to that
    existing wine instead (a merge for this household only), and its facts are kept.
  - The response returns the wine id the caller should use from now on. Today only the MCP `update_wine` tool edits
    identity (the app calls `update_wine` only for `specs_verified`), so the tool's reply must name the new id.
  - Non-identity facts (region, grapes, description, drinking window, pairings, price, photo) are edited in place and
    seen by both households.
  - Both wines may share one photo file; `clear_label_photo` and photo replacement change only the path on the wine
    being edited and never delete a file another wine still points at.
- **`add_bottles` / `save_scan` reusing a catalog wine:** when a "new" wine's identity matches an existing catalog wine,
  the existing wine is reused and its facts are kept as they are. Today's path that overwrites the facts of a wine with
  no stock events (and sets `specs_verified = false`) applies only when no household other than the caller's has any
  row on that wine; otherwise the facts stay and the bottles are added to the caller's household. `exact_duplicate`
  ("Tämä viini on jo kellarissa") is returned only when the caller's own household has stock events on it.
- **`merge_wines`:** merges the shared wine. All households' rows on the duplicate move to the target, each staying in
  its own household. Two open wishes of the same household after the move are resolved as today, except that a wish
  of another household is closed with `closed_by` null (the caller is not a member of that household, and the
  composite key would refuse them). The response reports only the caller's household numbers. A merge where the
  caller's household has no row on either wine is refused with `invalid_merge`.
- **`private.is_withdrawn` / `has_stock_events`:** stay global for catalog decisions. A wine counts as withdrawn only
  when no household has a live event for it, because withdrawal is about the catalog entry having been created by
  mistake. Where today's code uses them to decide what a household sees (listings), the household-scoped variant is
  used instead.
- **Daily limits** (`count_label_read`, `count_photo_fetch`, `pairing_chat_open`): per member, as today.
- **`pairing_chat_open`:** the `others` list (members Viiniapuri may name) is the caller's household only. The 24-hour
  cleanup of idle chats stays global.
- **`health_ping`:** unchanged.

## Migration of existing data

One new migration file. In order, inside the migration's transaction:

1. Create `households`; insert household 1 named "Koti" (renameable later with SQL).
2. Add `household_id` columns as nullable; set them all to household 1; then `not null`, keys, triggers, indexes.
3. Replace policies, the view and the functions.

Checks before production, against a copy of production data in the local stack:

- `pg_dump` production data (`supabase db dump --data-only` plus schema), load it into the local stack at the current
  `main` schema, run the migration.
- Compare row counts of every table, and every wine's stock, before and after. They must be identical.
- Sign in as Momo's member locally and click through Tänään, a wine page, the wishlist and Viiniapuri; output must match
  production.

Release order stays as in the README (database, then function, then app). Right before `supabase db push`, take a fresh
full dump of production (schema and data) and keep it outside the repo. Storage is untouched by this change.

## Creating a household and its members

`scripts/create-member.ts` gets a required household choice:

- `--household-name "<name>"` creates a new household and adds the member to it.
- `--household <id>` adds the member to an existing household.

It prints the household id so the second member can be added to it. Momo runs it for the sister's household; each person
types their own password, as today.

## App and Edge Function

- The app needs no new screens. The app's wine page shows no edit history; only the MCP `get_wine` tool does, and there
  another household's edits read "Toinen talous".
- Edge Function routes call the same RPCs; they pick up the scoping from the database. Of the service-role functions,
  only `pairing_chat_save` writes a household row; it gets the household from `p_member_id` (the insert trigger does
  this). `set_label_photo` and `consume_photo_upload_token` need no change.
- Everything that inserts `members` directly needs the household: `scripts/create-member.ts`,
  `tests.create_member` in `supabase/tests/database/_helpers.psql`, and `app/e2e/global-setup.ts`.
- The MCP server text "Home wine inventory for one household" stays true from each member's point of view.

## Tests

- Existing pgTAP and Deno tests keep passing, run with a single household as today.
- A new pgTAP file sets up two households (two members each) and a wine both own, then, signed in as a member of
  household B: every public function, every table select and the stock view return nothing of household A's rows, and
  every write function given A's household-row ids (events, wishes, tastings) fails like a missing id. The shared
  catalog writes (`update_wine`, the photo functions, `merge_wines`) are listed as explicit exceptions with their own
  tests. One test enumerates `pg_proc` in `public` so a function added later without being listed in the isolation
  test fails the suite.
- Shared catalog: B's `find_wines` and `scan_match` find A's wine; B's `add_bottles` on it creates no new wine and no
  photo fetch; an `update_wine` by B is visible to A, with B shown as "Toinen talous" in A's history.
- Merge across households: both households' rows move, stay in their households, and stock is preserved per household.
- Migration test: a fixture shaped like today's data loaded at the pre-migration schema keeps every count and stock.
- One Playwright e2e run with a second household member confirms the app shows an empty cellar and finds an existing wine
  by scan.

## Left to the builder

- Exact SQL for each rewritten function, and whether to rewrite in place or add a helper such as
  `private.household_stock(wine, household)`.
- How the isolation test calls each function (argument fixtures).
- Error code names, as long as a foreign id and a missing id are indistinguishable.
