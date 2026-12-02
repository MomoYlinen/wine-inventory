# Households Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Several households in one Supabase project, sharing one wine catalog, with each household's stock, history,
reviews, wishes, tastings, chats and members private to it, and Momo's existing data moved intact into household 1.

**Architecture:** `wines` and the `labels` bucket stay global. Every table that records what a household did gets a
`household_id` filled by an insert trigger from the member and enforced by a composite foreign key to
`members (id, household_id)`. Every RPC filters by `private.current_household_id()`. All of it is one migration,
rehearsed on a copy of production data before it is pushed.

**Tech Stack:** Supabase (Postgres 17, RLS, pgTAP via `supabase test db`), Deno 2 Edge Function `wine-mcp`, Svelte 5 app
with Vitest and Playwright.

**Spec:** `docs/superpowers/specs/2026-12-02-households-design.md`

## Global Constraints

- One new migration file: `supabase/migrations/20261206000001_households.sql`. Every task that changes the database
  appends a section to it; never edit older migrations.
- Existing household: one row in `households` named `Koti`; every existing row gets its id.
- Household tables: `members`, `events`, `reviews`, `wishes`, `tastings`, `photo_upload_tokens`, `label_reads`,
  `pairing_chats`. Shared: `wines`, `wine_edits`, storage bucket `labels`.
- Identity edits (producer, name, vintage) on a wine another household has rows on raise `shared_identity`; nothing
  changes. The "becomes a new wine" split is not built.
- Another household's member in `get_wine` edits: name `Toinen talous`, no `member_id`.
- A foreign household's event, wish or tasting id gives the same error as a missing id.
- Every function keeps `security definer set search_path = ''` and the existing grants.
- Daily limits unchanged: 60 label reads, 60 chat messages, 30 photo fetches per member per day.
- Storage untouched. No production command runs until Task 9, and then only `supabase db dump` (read-only) until Momo
  says go.

## Review Focus

1. **Momo's existing data after the migration**: every row count and every wine's stock identical. Pinned by Task 9's
   rehearsal diff and Task 1's backfill test.
2. **A member of household B passing A's event/wish/tasting id** to `review_wine`, `remove_wish`, `reopen_wish`,
   `set_wish_note`, `undo_tasting`, `restore_tasting`: must fail like a missing id and change nothing. Pinned in Task 6.
3. **B scanning a wine A owns**: found, `in_stock` 0 for B, bottles added to the same wine id, A's facts untouched.
   Pinned in Task 3.
4. **A new public function added later without household scoping**: the `pg_proc` enumeration test fails. Task 6.
5. **Merge where both households hold rows and each has an open wish**: no household gets two open wishes, rows stay
   in their households, each household's stock is the sum. Task 5.

---

### Task 1: Households table, household columns, backfill, keys and triggers

**Files:**
- Create: `supabase/migrations/20261206000001_households.sql` (section "tables and keys")
- Modify: `supabase/tests/database/_helpers.psql` (`tests.create_member`)
- Test: `supabase/tests/database/16_households_schema.test.sql`

**Interfaces:**
- Produces: `public.households (id uuid pk default gen_random_uuid(), name text not null check (length(trim(name)) > 0), created_at timestamptz not null default now())`;
  `household_id uuid not null` on the eight household tables; `private.current_household_id() returns uuid` (raises
  `not_a_member` like `current_member_id()`; granted to authenticated); `private.member_household(p_member_id uuid) returns uuid`;
  `tests.create_household(p_name text) returns uuid`; `tests.create_member(p_name text, p_household uuid default null) returns uuid`
  (null → the household named `Test` in this transaction, created on first use, so existing tests keep their two-member
  single household).

- [ ] **Step 1: Write the failing test** `16_households_schema.test.sql`, using the existing `begin; \ir _helpers.psql; select plan(n);` frame:
  - `has_table('public','households')`; `col_not_null` for `household_id` on each of the eight tables.
  - Two members created with no household are in the same household; a member created with `tests.create_household('B')` is not.
  - As postgres: inserting an `events` row with A's member and B's `household_id` → `throws_ok` `23503`.
  - Inserting an `events` row with no `household_id` gets the member's household (trigger).
  - `update public.members set household_id = <other>` → `throws_ok` with message `household_fixed`.
  - A review whose `event_id` is in another household → `throws_ok` `23503`.
  - Two open wishes for the same wine in two households are allowed; two in one household → `23505`.
  - As a member, `private.current_household_id()` returns their household; as a non-member it raises `not_a_member`.
- [ ] **Step 2:** `supabase db reset && supabase test db` → the new file fails (no table `households`); the others pass.
- [ ] **Step 3: Write the migration section.** In order:
  1. Create `households`; insert `Koti` and keep its id in a temp variable (`do` block).
  2. Add `members.household_id` nullable, set to Koti, `not null`, FK to households, `unique (id, household_id)`; trigger
     `members_household_fixed` (before update of `household_id`, raise `household_fixed` when it changes).
  3. For each other household table: add nullable column, `update … set household_id = m.household_id from members m where m.id = member_id`,
     `not null`, FK `(member_id, household_id) → members (id, household_id)`, index on `(household_id)`, and a
     `before insert` trigger `set_household` calling one shared `private.set_household_from_member()` that sets
     `new.household_id := private.member_household(new.member_id)` (overwriting any value given).
  4. `events`: `unique (id, household_id)`; `reviews (event_id, household_id) → events (id, household_id)`
     (match simple, so null `event_id` passes); same for `wishes (closed_by_event, household_id)`. `wishes (closed_by, household_id) → members (id, household_id)`.
  5. Replace `wishes_open_uniq` with unique `(household_id, wine_id) where closed_at is null`.
  6. `private.current_household_id()` and `private.member_household()`.
  7. RLS on `households`; revoke writes from anon and authenticated.
- [ ] **Step 4: Update `_helpers.psql`** with `tests.create_household` and the new `tests.create_member` signature.
- [ ] **Step 5:** `supabase db reset && supabase test db` → all files pass, including 01–15 unchanged.
- [ ] **Step 6: Commit** `feat(db): households and household columns, existing rows into Koti`.

### Task 2: Stock view and row-level security

**Files:**
- Modify: `supabase/migrations/20261206000001_households.sql` (section "stock and RLS")
- Test: `supabase/tests/database/17_households_rls.test.sql`

**Interfaces:**
- Consumes: Task 1 columns, `private.current_household_id()`.
- Produces: `public.wine_stock (household_id uuid, wine_id uuid, in_stock int)` (one row per household and wine that
  has events); `private.household_stock(p_wine_id uuid, p_household uuid) returns int` (0 when no row);
  `private.household_uses_wine(p_wine_id uuid, p_household uuid) returns boolean` (any event, review, wish or tasting);
  `private.my_household() returns uuid` (null for a non-member; for policies); `private.stock_of(uuid)` now means the
  caller's household stock.

- [ ] **Step 1: Write the failing test.** Households A (Alice, Aaro) and B (Bea). As postgres, give A a wine with a
  purchase of 3, a review, a wish, a tasting, a wine_edit by Alice. Then as Bea, each is 0:
  `select count(*) from public.events|reviews|wishes|tastings|members|households|wine_edits|wines` restricted to A's
  rows, and `public.wine_stock` has no row for A's household. As Aaro: sees them all, sees Bea in neither `members`
  nor `households`. `private.household_stock(w, A) = 3`, `(w, B) = 0`.
- [ ] **Step 2:** `supabase test db` → 17 fails.
- [ ] **Step 3: Implement.** Drop and recreate `wine_stock` grouped by `(e.household_id, e.wine_id)` with
  `security_invoker = true`. Replace each `members can read …` policy: household tables use
  `household_id = (select private.current_household_id())` (use a non-raising variant for policies so non-members get
  0 rows, not an error: `private.my_household()` returning null); `households` uses `id = …`; `wines` uses
  `private.household_uses_wine(id, (select private.my_household()))`; `wine_edits` uses
  `private.member_household(member_id) = (select private.my_household())`. `private.stock_of(uuid)` becomes the caller's
  household stock (`household_stock(p_wine_id, current_household_id())`) so its existing callers scope automatically.
- [ ] **Step 4:** `supabase test db` → all pass. An existing test that read a table directly as a member and now sees 0
  rows because its wine has no household rows (for example a merged duplicate): read that one assertion as
  `tests.act_as_postgres()`; never change an expected value.
- [ ] **Step 5: Commit** `feat(db): per-household stock view and RLS`.

### Task 3: Write and lookup RPCs scoped to the household

**Files:**
- Modify: `supabase/migrations/20261206000001_households.sql` (section "write and lookup RPCs")
- Test: `supabase/tests/database/18_households_rpcs.test.sql`

**Interfaces:**
- Consumes: `private.current_household_id()`, `private.household_stock`, `private.household_uses_wine`, scoped `private.stock_of`.
- Produces: same signatures and return shapes as today for `add_bottles`, `drink_bottle`, `adjust_stock`,
  `undo_last`, `review_wine`, `save_scan`, `remove_wish`, `reopen_wish`, `set_wish_note`, `undo_tasting`,
  `restore_tasting`, `create_photo_upload_token`, `find_wines`, `scan_match`, `count_label_read`, `count_photo_fetch`,
  `pairing_chat_open`, `pairing_chat_save`. Take each one's latest definition (`grep -l "function public.<name>" supabase/migrations/*` → last file) as the base.

- [ ] **Step 1: Write the failing tests** (A = Alice, B = Bea):
  - A adds 3 of a new wine. B `find_wines` with its producer → one row, same `wine_id`, `in_stock` 0. B `scan_match` finds it.
  - B `add_bottles` with that `wine_id`, 2 → `in_stock` 2; A's stock still 3; the wine's facts and `specs_verified` unchanged; no new wine.
  - B `add_bottles` with a new-wine payload of the same identity (as the app does after a scan) → `status` `added` (not
    `exact_duplicate`), same wine id, facts unchanged, B stock +n.
  - A `add_bottles` new-wine payload of a wine A already stocks → `exact_duplicate`, as today.
  - B `drink_bottle` on a wine only A stocks → `out_of_stock`. B `adjust_stock` −1 there → `stock_would_go_negative`.
  - B `undo_last` undoes only B's own last action; A's stock unchanged.
  - B `save_scan('wish', w)` when A has an open wish on `w` → creates B's own wish (`created_wish` true); A's wish untouched.
  - B `undo_last` after a purchase that closed B's wish reopens B's wish even though A has an open wish on the same wine.
  - B `remove_wish(A's wish)` → `wish_not_found`; `set_wish_note`, `reopen_wish` the same; `undo_tasting(A's tasting)`
    and `restore_tasting` → `tasting_not_found`; `review_wine(w, A's event)` → the same error as a random uuid gives.
  - `pairing_chat_open` for Bea returns `others` without Alice and Aaro.
- [ ] **Step 2:** `supabase test db` → 18 fails.
- [ ] **Step 3: Implement** with `create or replace`, keeping grants. Rules (spec, "Functions"):
  - Lookups of events, wishes, tastings by id add `and household_id = private.current_household_id()`.
  - "Has stock events" and "is there an open wish" inside these functions mean the caller's household. Keep the global
    `private.is_withdrawn` / `private.has_stock_events` for "may this catalog wine be reused or overwritten".
  - `add_bottles` / `save_scan` new-wine path: an identity match is reused. Overwrite its facts (today's behaviour)
    only when no other household `household_uses_wine`; return `exact_duplicate` only when the caller's household has
    stock events on it; otherwise add to the caller's household and return `added`.
  - `pairing_chat_open` `others`: members of the caller's household except the caller.
- [ ] **Step 4:** `supabase test db` → all pass.
- [ ] **Step 5: Commit** `feat(db): write and lookup RPCs act on the caller's household`.

### Task 4: Read RPCs scoped to the household

**Files:**
- Modify: `supabase/migrations/20261206000001_households.sql` (section "read RPCs")
- Test: `supabase/tests/database/19_households_reads.test.sql`

**Interfaces:**
- Produces: same signatures and shapes as today for `list_inventory`, `list_wines`, `list_wishes`, `list_drunk`,
  `get_wine`, `pairing_cellar`, `pairing_wine_details`. In `get_wine`'s `edits`, a row by another household's member
  has `"by": "Toinen talous"` and no `member_id` key.

- [ ] **Step 1: Write the failing tests:** with A and B both holding the same wine (A 3, B 1) and B holding one wine A
  doesn't: each of the seven functions called as Bea returns only B's wines, B's stock, B's events, reviews (with B's
  names), wishes and tastings; `get_wine(w)` for Bea shows `in_stock` 1, A's history absent, an edit by Alice as
  `Toinen talous`. `get_wine` of a wine only A has: facts present, every history list empty, `in_stock` 0.
  `pairing_cellar` ratings contain only B's members. `list_wines(true)` for B excludes a wine B only wished for (as
  `15_scan_wishlist` expects for one household).
- [ ] **Step 2:** `supabase test db` → 19 fails.
- [ ] **Step 3: Implement** the seven functions with household filters on every household table they join; listings
  pick wines by the caller's household rows, never by the whole catalog.
- [ ] **Step 4:** `supabase test db` → all pass.
- [ ] **Step 5: Commit** `feat(db): read RPCs show only the caller's household`.

### Task 5: Shared catalog writes: identity guard and merge

**Files:**
- Modify: `supabase/migrations/20261206000001_households.sql` (section "catalog writes")
- Modify: `supabase/functions/wine-mcp/errors.ts` (message), `supabase/functions/wine-mcp/tools_test.ts` (one case: an
  RPC error `shared_identity` reaches the tool reply as that message)
- Test: `supabase/tests/database/20_households_catalog.test.sql`

**Interfaces:**
- Produces: error code `shared_identity`; MCP message
  `"Another household also uses this wine, so its producer, name and vintage can't be changed. Nothing was changed."`

- [ ] **Step 1: Write the failing tests:**
  - A and B hold `w`. Bea `update_wine(w, {"vintage": 2019})` → `throws_ok` `shared_identity`; producer/name the same;
    `update_wine(w, {"region": "X"})` succeeds and Alice's `get_wine` shows region X with the edit by `Toinen talous`.
  - Only A holds `w2`: Alice changes its vintage → succeeds as today.
  - Merge: duplicate `d` and target `t`; A has 2 on `d` and an open wish on `d` and on `t`; B has 1 on `d`, a review on
    `d`, an open wish on `d`. Bea `merge_wines(d, t)` → A stock on `t` += 2, B += 1; A has exactly one open wish on `t`,
    the closed one has `closed_by` null; B's wish moved to `t`; every moved row kept its `household_id`; the response's
    numbers are B's only.
- [ ] **Step 2:** `supabase test db` → 20 fails.
- [ ] **Step 3: Implement.** `update_wine`: if `p_changes` has `producer`, `name` or `vintage` with a value different
  from the current one, and any household other than the caller's `household_uses_wine`, raise `shared_identity`
  before any change. `merge_wines`: move all households' rows; resolve open-wish conflicts per household; a closed
  wish of another household gets `closed_by` null; stock sums and response per caller's household. Add the MCP message.
- [ ] **Step 4:** `supabase test db` and `deno test --allow-all supabase/functions/wine-mcp/` (unit tests; `e2e_test.ts`
  needs the local stack, see Task 7) → pass.
- [ ] **Step 5: Commit** `feat(db): shared wines keep their identity; merge moves every household's rows`.

### Task 6: Isolation sweep

**Files:**
- Test: `supabase/tests/database/21_households_isolation.test.sql`

- [ ] **Step 1: Write the test.**
  - A complete household A (every kind of row) and a household B. As Bea, call every function in the list below with A's ids and
    assert no A row comes back and none of A's rows changes (compare a checksum of A's rows, taken as postgres, before
    and after: `md5(string_agg(t::text, ',' order by id))` per table).
  - Enumerate `select proname from pg_proc join pg_namespace … where nspname = 'public'` and assert it equals
    the list tested here plus the declared exceptions (`health_ping`, `update_wine`, `set_label_photo`,
    `clear_label_photo`, `restore_label_photo`, `merge_wines`, `consume_photo_upload_token`), so a new function fails
    the suite until it is added here.
- [ ] **Step 2:** `supabase test db` → passes. If any call leaks, the owning task's function is wrong: fix it there,
  in the migration, and add the missing assertion to that task's test file too.
- [ ] **Step 3: Commit** `test(db): no function crosses households`.

### Task 7: Member creation and test fixtures outside SQL

**Files:**
- Modify: `scripts/create-member.ts`
- Modify: `app/e2e/global-setup.ts` (and its teardown), `supabase/functions/wine-mcp/e2e_test.ts`, `scripts/pairing-live-check.ts`
- Modify: `README.md` (First-time setup step 5, and a "Households" paragraph)

**Interfaces:**
- `create-member.ts` flags: exactly one of `--household-name "<name>"` (creates a household, prints
  `Household <name>: <id>`) or `--household <uuid>` (must exist, else exit 1 with `No household with that id.`). Neither
  or both → usage text and exit 1. Unchanged: `--url`, `--name`, `--email`, hidden password prompt, 10-character minimum.

- [ ] **Step 1:** In the three test harnesses, create a throwaway household first, insert the member with its
  `household_id`, and delete member then household in teardown.
- [ ] **Step 2:** Implement the flags in `create-member.ts`. The household insert and the member insert happen only
  after the login is created; if the member insert fails, say so as today.
- [ ] **Step 3: Verify:** `supabase db reset`, serve the function (README "Local Edge Function"), then
  `deno test --allow-all supabase/functions/wine-mcp/` → pass, and `cd app && npm test && npm run check && npm run e2e` → pass.
  Run `create-member.ts` against `http://127.0.0.1:54321` twice (new household, then `--household <id>`), and check
  in `psql` that both members share the household.
- [ ] **Step 4:** README: step 5 shows both forms; a short "Households" section says what is shared and what is private
  (one table from the spec) and that identity edits on a shared wine are refused.
- [ ] **Step 5: Commit** `feat(scripts): create a member into a new or existing household`.

### Task 8: Second household in the app end to end

**Files:**
- Test: `app/e2e/households.spec.ts` (follow the existing e2e files' structure and the mocked label reader)

- [ ] **Step 1: Write the test.** Global setup gains a second household with one member and no wines. Signed in as that
  member: Tänään shows the empty cellar; scanning (mocked reader returning one of the first household's wines) shows
  the wine with its existing photo and facts and adds a bottle; the first member's stock of that wine is unchanged
  (check through the API as the first member).
- [ ] **Step 2:** `cd app && npm run e2e` → pass in light and dark.
- [ ] **Step 3: Commit** `test(e2e): a second household starts empty and reuses a catalog wine`.

### Task 9: Rehearsal on a copy of production

**Files:**
- Create: `scripts/households-rehearsal.sh`, `scripts/households-snapshot.sql`

- [ ] **Step 1: Write `households-snapshot.sql`:** prints, sorted, one line per table with its row count for
  `members, wines, events, reviews, wine_edits, wishes, tastings, photo_upload_tokens, label_reads, pairing_chats, storage.objects`,
  then one line per wine: `wine_id, sum(qty_delta) filter (where undone_at is null)` from `events` (works on both
  schemas because it reads `events`, not the view).
- [ ] **Step 2: Write `households-rehearsal.sh`** (refuses to run unless the local DB URL is `127.0.0.1:54322`; writes
  only to a directory given as `$1`, outside the repo):
  1. `supabase db dump --linked --data-only -f "$1/prod-data.sql"` (read-only on production).
  2. `supabase db reset --version 20261205000001` (local, schema as on production today), load the dump with `psql`,
     check that `auth.users` and `public.members` counts are non-zero.
  3. Snapshot → `$1/before.txt`. `supabase migration up` → applies only the households migration. Snapshot → `$1/after.txt`.
  4. `diff before.txt after.txt` must be empty; also print the count of rows per table whose `household_id` is not Koti (must be 0).
- [ ] **Step 3: Ask Momo before running it** (it reads production). Run it with a directory in the session scratchpad.
  Expected: empty diff, zeros. Then sign in locally as Momo's member (Momo types the password) and compare Tänään, one wine page, the
  wishlist and the drunk list with production by eye.
- [ ] **Step 4:** Delete the dump directory. Commit the two scripts: `chore: rehearsal of the households migration on a production copy`.

## Release (after review, with Momo's go for each command)

1. Fresh full backup: `supabase db dump --linked -f <outside repo>/schema.sql` and `--data-only -f …/data.sql`.
2. `supabase db push`; check `/functions/v1/wine-mcp/health`.
3. `supabase functions deploy wine-mcp --use-api`.
4. Merge the PR to `main` (Pages deploy).
5. Momo runs `create-member.ts --household-name "<sister's household>"`, then `--household <id>` for the second person.
