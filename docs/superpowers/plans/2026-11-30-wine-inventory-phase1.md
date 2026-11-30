# Wine Inventory Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hosted MCP server on Supabase that lets two household members add, drink, look up, review and correct their home wine inventory from Claude, ChatGPT or Gemini.

**Architecture:** All business rules live in Postgres functions (RPCs) behind Row Level Security, so the phase-2 app can call the same functions later. One Supabase Edge Function, `wine-mcp`, is a thin layer. It checks the OAuth bearer token, then turns each MCP tool call into one RPC call made *as that user*, and formats the result. Login is Supabase Auth's OAuth 2.1 server. Two small static pages (OAuth consent/login and label upload) are hosted on GitHub Pages, because Edge Functions on the default domain serve HTML as plain text.

**Tech Stack:** Supabase (Postgres 15+, `pg_trgm`, `unaccent`, Auth OAuth 2.1 server, Storage, Edge Functions on Deno 2), pgTAP via `supabase test db`, `@modelcontextprotocol/sdk` (npm), `zod`, `@supabase/supabase-js@2`, GitHub Actions + Pages.

**Spec:** `docs/2026-11-30-wine-inventory-design.md`

## Global Constraints

- Wine only, counted in whole bottles. No fill levels, no storage locations.
- Nothing is ever hard-deleted. Undo sets `undone_at`, and a merge sets `merged_into`.
- Stock can never go below zero.
- A distinct wine is the same producer + wine name + vintage. Different vintages are different wines.
- Rating is an integer 1–5.
- Supabase free tier on the user's **personal** account. A weekly keep-awake ping is required.
- MCP over Streamable HTTP on HTTPS. Claude is the reference client.
- RLS is on for every table from day one. Only logged-in household members can read anything. Writes happen only through RPCs.
- Secrets never go into the repo. The service-role key exists only as an Edge Function env var.
- **The user types their own passwords.** No script, test or agent ever chooses or enters a real member's password.

## Review Focus

1. **Same wine, label read differently.** "Château Margaux" vs "Chateau Margaux" vs "CHATEAU MARGAUX". Expected: flagged as a possible duplicate, not added as a new wine. Pinned in Task 4.
2. **Drinking what isn't there.** A drink logged twice, or a wine with 0 left. Expected: a clear "none left" message and stock stays 0. Pinned in Task 3.
3. **Undo after the other person acted.** Undo must only touch the caller's own last event. Undoing a purchase whose bottles were already drunk must be refused, not drive stock negative. Pinned in Task 3.
4. **Non-vintage wines** (most Champagne, some cheap reds): `vintage` null. Expected: NV vs NV of the same wine counts as a duplicate. NV vs 2019 is flagged as a candidate, since the vintage may just not have been read. Pinned in Task 4.
5. **Out-of-range values from the AI.** Rating 0 or 6, quantity 0 or −2, vintage 3019, or an unknown field in `update_wine`. Expected: rejected with a readable message, nothing written. Pinned in Tasks 3–5.

---

## File Structure

```
wine-inventory/
  README.md                                   setup, connecting each assistant, first load
  supabase/
    config.toml                               wine-mcp: verify_jwt = false
    migrations/
      20261130000001_schema.sql               extensions, tables, view, identity_key trigger, RLS, labels bucket
      20261130000002_stock_rpcs.sql           private helpers, add/drink/adjust/undo (existing wine path)
      20261130000003_lookup_rpcs.sql          find_wines, add_bottles new-wine path + guard, list_inventory, get_wine
      20261130000004_review_edit_rpcs.sql     review_wine, update_wine, merge_wines
      20261130000005_misc_rpcs.sql            photo upload tokens, health_ping
    tests/database/
      00_helpers.sql                          test helpers (create test member, act as member)
      01_schema_rls.test.sql
      02_stock.test.sql
      03_lookup_duplicates.test.sql
      04_reviews_edits_merge.test.sql
      05_misc.test.sql
    functions/
      wine-mcp/
        deno.json
        index.ts                              router: health, metadata, upload, mcp
        env.ts                                reads env into a typed Env
        auth.ts                               bearer auth, 401, protected-resource metadata
        errors.ts                             RPC error code → friendly text
        tools.ts                              tool definitions (name, description, schema, rpc)
        server.ts                             builds McpServer per request from tools
        upload.ts                             label photo upload handler + shared storeLabelPhoto
        photo_fetch.ts                        URL guard, page → og:image, download with limits
        auth_test.ts
        tools_test.ts
        photo_fetch_test.ts
        e2e_test.ts                           local end-to-end via MCP client
  web/
    oauth/consent/index.html                  login + approve (supabase-js from CDN)
    upload/index.html                         one file input + button
    config.js                                 SUPABASE_URL, publishable key, FUNCTION_URL (public values)
  scripts/
    create-member.ts                          creates auth user + member; prompts for password
  .github/workflows/
    keep-awake.yml                            weekly GET /wine-mcp/health
    pages.yml                                 deploys web/ to GitHub Pages
```

### RPC error codes (shared contract)

Each RPC raises `raise exception '<code>' using errcode = 'P0001'` with exactly one of these codes:
`not_a_member`, `wine_not_found`, `wine_merged`, `out_of_stock`, `invalid_quantity`, `invalid_rating`, `invalid_vintage`, `exact_duplicate`, `nothing_to_undo`, `undo_would_go_negative`, `stock_would_go_negative`, `note_required`, `unknown_field`, `invalid_merge`, `invalid_token`.

The photo fetcher (Task 8) throws `Error` with one of: `url_not_allowed`, `no_image_found`, `not_an_image`, `image_too_large`, `fetch_failed`. `friendlyError` maps these too.

---

### Task 1: Project setup

**Files:**
- Create: `README.md`, `.gitignore` (`.env*`, `supabase/.temp`, `supabase/.branches`), `supabase/config.toml` (via `supabase init`)

**Interfaces:**
- Produces: a running local Supabase stack; `supabase test db` executes `supabase/tests/database/*.test.sql`.

- [ ] **Step 1:** Check prerequisites. Run `supabase --version` (expect ≥ 2.x), `deno --version` (expect 2.x) and `docker info` (expect no error). If any is missing, stop and tell the user what to install (`brew install supabase/tap/supabase deno`, and Docker Desktop or OrbStack).
- [ ] **Step 2:** `git init`, then `supabase init`. In `supabase/config.toml` add `[functions.wine-mcp]` with `verify_jwt = false` (the function does its own auth, because the metadata and health routes must be public).
- [ ] **Step 3:** Run `supabase start`. Expected: prints API URL `http://127.0.0.1:54321`.
- [ ] **Step 4:** Write `README.md` with sections: What it is, Local dev, Deploy, Connect Claude / ChatGPT / Gemini, First load. Leave the deploy and connect bodies as headings only; Tasks 10–11 fill them.
- [ ] **Step 5:** Commit: `chore: scaffold supabase project`.

---

### Task 2: Schema, RLS and storage bucket

**Files:**
- Create: `supabase/migrations/20261130000001_schema.sql`, `supabase/tests/database/00_helpers.sql`
- Test: `supabase/tests/database/01_schema_rls.test.sql`

**Interfaces:**
- Produces test helpers in `00_helpers.sql`, loaded at the top of each test file with `\ir 00_helpers.sql`:
  - `tests.create_member(p_name text) returns uuid`: inserts a row into `auth.users` (random id, email `<name>@test.local`) and into `public.members`, and returns the **member id**.
  - `tests.create_non_member() returns uuid`: an auth user with no member row; returns the user id.
  - `tests.act_as(p_member_id uuid)`: `set local role authenticated` and `set local request.jwt.claims` with `sub` = that member's `user_id`.
  - `tests.act_as_user(p_user_id uuid)` and `tests.act_as_anon()`.
- Produces tables exactly as in the spec's Data model, with these additions and exact choices:
  - `members(id uuid pk default gen_random_uuid(), user_id uuid unique not null references auth.users on delete restrict, name text not null, created_at timestamptz default now())`
  - `wines`: spec columns plus `identity_key text not null`, set by a `before insert or update` trigger to `lower(unaccent(producer)) || '|' || lower(unaccent(coalesce(name,''))) || '|' || coalesce(vintage::text,'NV')`, with whitespace collapsed. Unique index on `identity_key where merged_into is null`. Checks: `vintage between 1900 and extract(year from now())+1` (trigger, not a check, because `now()` isn't immutable) → `invalid_vintage`; `color in ('red','white','rosé','sparkling','sweet','orange')`; `abv between 0 and 25`.
  - `events.type in ('purchase','consume','adjust')`; check `qty_delta <> 0`; `occurred_at default now()`.
  - `reviews.rating between 1 and 5` (null allowed); unique `(event_id, member_id)` where `event_id is not null`; unique `(wine_id, member_id)` where `event_id is null`.
  - `wine_edits(field text not null, old_value jsonb, new_value jsonb)`.
  - `photo_upload_tokens(token text pk, wine_id uuid not null, member_id uuid not null, expires_at timestamptz not null, used_at timestamptz)`.
  - View `wine_stock(wine_id, in_stock)` with `security_invoker = true`, summing `qty_delta` where `undone_at is null`.
  - Extensions `pg_trgm`, `unaccent` in schema `extensions`. Trigram GIN index on `lower(extensions.unaccent(producer || ' ' || coalesce(name,'')))` via an immutable wrapper `private.norm(text)`.
  - `private.current_member_id() returns uuid`: the member for `auth.uid()`, raises `not_a_member` if none. `security definer`, `set search_path = ''`.
  - RLS enabled on all six tables. One policy per table: `for select to authenticated using (private.current_member_id() is not null)`. Implement that with a non-raising `private.is_member()` returning boolean. **No insert, update or delete policies.** `photo_upload_tokens` gets no policy at all.
  - Storage: private bucket `labels`, with a select policy on `storage.objects` for `bucket_id = 'labels' and private.is_member()`.

- [ ] **Step 1: Write the failing test** `01_schema_rls.test.sql` (pgTAP, `begin; select plan(n); … select * from finish(); rollback;`):
  - `has_table` for the six tables, `has_view('wine_stock')`.
  - As a member, inserting directly into `wines` → `throws_ok` (RLS: no insert policy).
  - As a member, `delete from events` affects 0 rows.
  - As anon, `select count(*) from wines` = 0 after a wine was inserted as postgres.
  - As an authenticated non-member (auth user with no `members` row), `select count(*) from wines` = 0.
  - As a member, `select count(*) from wines` = 1.
  - Inserting a wine (as postgres) with vintage 3019 → throws `invalid_vintage`.
  - Two wines `('Château Margaux','',2015)` and `('chateau  margaux','',2015)` → second insert throws a unique violation (identity_key).
- [ ] **Step 2:** Run `supabase test db`. Expected: FAIL (tables missing).
- [ ] **Step 3:** Write the migration, then `supabase db reset`.
- [ ] **Step 4:** Run `supabase test db`. Expected: all pass.
- [ ] **Step 5:** Commit: `feat(db): schema, RLS and labels bucket`.

---

### Task 3: Stock RPCs (existing wine)

**Files:**
- Create: `supabase/migrations/20261130000002_stock_rpcs.sql`
- Test: `supabase/tests/database/02_stock.test.sql`

**Interfaces:**
- Consumes: `private.current_member_id()`, tables from Task 2.
- Produces. All are `security definer`, `set search_path = ''`, `grant execute … to authenticated`, `revoke … from anon, public`, and the first line calls `private.current_member_id()`. Results are `jsonb`.
  - `add_bottles(p_quantity int, p_wine_id uuid default null, p_wine jsonb default null, p_confirm_new boolean default false, p_price numeric default null, p_currency text default 'EUR', p_store text default null) returns jsonb`. In this task only the `p_wine_id` path: returns `{"status":"added","wine_id":…,"in_stock":n}`. If `p_wine_id` is null, raise `wine_not_found` for now (Task 4 replaces the body). `p_quantity` must be 1–48, else `invalid_quantity`.
  - `drink_bottle(p_wine_id uuid, p_rating int default null, p_note text default null) returns jsonb`: `{"event_id":…,"in_stock":n}`. If rating or note is given, it inserts the caller's review linked to the new event. Stock 0 → `out_of_stock`.
  - `adjust_stock(p_wine_id uuid, p_delta int, p_note text) returns jsonb`: `{"in_stock":n}`. Empty note → `note_required`; delta 0 → `invalid_quantity`; result < 0 → `stock_would_go_negative`.
  - `undo_last() returns jsonb`: `{"undone":{"type":…,"wine_id":…,"qty_delta":…},"in_stock":n}`. Takes the caller's latest event with `undone_at is null`. Refuses with `undo_would_go_negative` if stock without it would be < 0. None → `nothing_to_undo`. Reviews attached to an undone consume stay (visible history) but are excluded by `get_wine`'s review list (Task 4).
  - `private.lock_wine(p_wine_id uuid)`: `select … for update` on the wine row. Raises `wine_not_found` or `wine_merged`. Used by every stock-changing RPC so two people acting at once can't both drink the last bottle.

- [ ] **Step 1: Write the failing test** `02_stock.test.sql`. Members A and B; wine W inserted as postgres.
  - A `add_bottles(3, W)` → `in_stock` 3.
  - A `drink_bottle(W, 5, 'great with lamb')` → `in_stock` 2; `reviews` has 1 row (A, rating 5).
  - `drink_bottle(W, 6)` → throws `invalid_rating`.
  - `add_bottles(0, W)` and `add_bottles(-2, W)` → throw `invalid_quantity`.
  - Drink twice more, then a third time → throws `out_of_stock`; stock stays 0.
  - **Review Focus 3:** A buys 1 (stock 1). B drinks it (stock 0). A `undo_last()` → throws `undo_would_go_negative`. B `undo_last()` → undoes B's drink, stock 1. A's latest event is untouched.
  - B `undo_last()` again → throws `nothing_to_undo` (B's only event is already undone).
  - `adjust_stock(W, -1, '')` → throws `note_required`.
  - Stock-changing RPC on a wine with `merged_into` set → throws `wine_merged`.
- [ ] **Step 2:** `supabase test db`. Expected: FAIL (functions missing).
- [ ] **Step 3:** Write the migration; `supabase db reset`.
- [ ] **Step 4:** `supabase test db`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(db): stock RPCs with undo and no-negative guard`.

---

### Task 4: Lookup, duplicate guard and new-wine adds

**Files:**
- Create: `supabase/migrations/20261130000003_lookup_rpcs.sql`
- Test: `supabase/tests/database/03_lookup_duplicates.test.sql`

**Interfaces:**
- Produces:
  - `find_wines(p_query text, p_vintage int default null, p_limit int default 5) returns table(wine_id uuid, producer text, name text, vintage int, color text, in_stock int, similarity real)`. Uses `extensions.similarity(private.norm(producer||' '||coalesce(name,'')), private.norm(p_query))`, excludes merged wines, and orders by similarity desc then vintage-equals-`p_vintage` first. Threshold constant `private.match_threshold() returns real` = `0.45`, a single place to tune.
  - `add_bottles` replaced, `create or replace` with the same signature. New-wine path (`p_wine_id` null, `p_wine` given):
    - Required keys in `p_wine`: `producer`, `color`. Optional: every other `wines` spec column. Unknown keys → `unknown_field`.
    - Unless `p_confirm_new`: candidates = `find_wines` hits ≥ threshold where `vintage` equal, **or either vintage is null**. If any → return `{"status":"possible_duplicates","candidates":[…]}` and write nothing.
    - Same `identity_key` as an existing unmerged wine → `exact_duplicate`, even with `p_confirm_new`.
    - Otherwise insert the wine (`specs_verified` false) plus the purchase event → `{"status":"created","wine_id":…,"in_stock":n}`.
  - `list_inventory(p_color text default null, p_region text default null, p_grape text default null, p_ready_now boolean default false) returns table(wine_id uuid, producer text, name text, vintage int, color text, region text, in_stock int, drink_from int, drink_until int)`. Only `in_stock > 0`, unmerged. `p_ready_now`: `drink_from <= current year` (null counts as ready), and `drink_until` null or ≥ current year. Region and grape matching are case- and accent-insensitive.
  - `get_wine(p_wine_id uuid) returns jsonb`: `{wine:{…all columns}, in_stock, events:[…newest first, with member name, incl. undone flagged], reviews:[…with member name, excluding reviews whose event is undone], edits:[…]}`. If the wine is merged, also returns `merged_into`.

- [ ] **Step 1: Write the failing test** `03_lookup_duplicates.test.sql`:
  - **Review Focus 1:** create `{"producer":"Château Margaux","color":"red","vintage":2015}` → `created`. Then `{"producer":"Chateau Margaux","color":"red","vintage":2015}` → `possible_duplicates` with that wine as the first candidate. Then `"CHATEAU MARGAUX"` → `possible_duplicates`.
  - Same producer, vintage 2016 → `created` (different vintage is a different wine).
  - **Review Focus 4:** NV `{"producer":"Bollinger","name":"Special Cuvée","color":"sparkling"}` created. A second identical NV → `possible_duplicates`. With `p_confirm_new` true → throws `exact_duplicate`. `{"producer":"Bollinger","name":"Special Cuvée","vintage":2019,…}` → `possible_duplicates` (NV vs vintage is a candidate). With `p_confirm_new` → `created`.
  - `{"producer":"X","color":"red","colour":"red"}` → throws `unknown_field`.
  - `find_wines('margaux')` returns both Margaux vintages, with stock.
  - `list_inventory(p_color => 'red')` excludes wines with stock 0 and merged wines.
  - `list_inventory(p_ready_now => true)` excludes a wine with `drink_from` = next year.
  - `get_wine` returns events newest first and the review from a drink.
- [ ] **Step 2:** `supabase test db`. Expected: FAIL.
- [ ] **Step 3:** Write the migration; `supabase db reset`.
- [ ] **Step 4:** `supabase test db`. Expected: PASS (Task 2–3 tests still pass).
- [ ] **Step 5:** Commit: `feat(db): fuzzy lookup and server-side duplicate guard`.

---

### Task 5: Reviews, wine edits and merge

**Files:**
- Create: `supabase/migrations/20261130000004_review_edit_rpcs.sql`
- Test: `supabase/tests/database/04_reviews_edits_merge.test.sql`

**Interfaces:**
- Produces:
  - `review_wine(p_wine_id uuid, p_rating int default null, p_note text default null, p_event_id uuid default null) returns jsonb`. Upserts the caller's review. `p_event_id` null → the latest non-undone consume of that wine; if there is none → a general review (`event_id` null). Both rating and note null → `invalid_rating`. Returns `{"review_id":…,"event_id":…|null}`.
  - `update_wine(p_wine_id uuid, p_changes jsonb) returns jsonb`. Allowed keys: `producer, name, vintage, color, country, region, appellation, grapes, abv, style, drink_from, drink_until, pairings, description, specs_verified`. Others → `unknown_field`. For each key whose value actually changes, one `wine_edits` row. Returns `{"changed":[keys]}`. A change that collides on `identity_key` → `exact_duplicate`.
  - `merge_wines(p_duplicate_id uuid, p_target_id uuid) returns jsonb`. Same id, or either wine already merged → `invalid_merge`. Moves `events` and `reviews` to the target. On a general-review conflict, the target's review stays and the duplicate's is left on the duplicate. Sets `merged_into` and logs a `wine_edits` row (`field` = `merged_into`). Returns `{"target_id":…,"in_stock":n}`.

- [ ] **Step 1: Write the failing test** `04_reviews_edits_merge.test.sql`:
  - A drinks W (rating 4). B `review_wine(W, 2, 'too tannic')` → same `event_id` as A's review; `get_wine` shows 2 reviews.
  - B reviews again with rating 3 → still 2 reviews, B's is now 3 (upsert).
  - `review_wine(W)` with nothing → throws `invalid_rating`.
  - `update_wine(W, '{"abv":13.5,"specs_verified":true}')` → `changed` has both; `wine_edits` has 2 rows with old and new values. Repeating the same call → `changed` empty, no new rows.
  - `update_wine(W, '{"location":"rack 2"}')` → throws `unknown_field`.
  - Duplicate D (2 purchases) merged into W (1 in stock) → `in_stock` 3; `find_wines` no longer returns D; `get_wine(D)` shows `merged_into` = W; `merge_wines(D, W)` again → throws `invalid_merge`.
- [ ] **Step 2:** `supabase test db`. Expected: FAIL.
- [ ] **Step 3:** Write the migration; `supabase db reset`.
- [ ] **Step 4:** `supabase test db`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(db): per-person reviews, edit log, merge`.

---

### Task 6: Photo upload tokens and health ping

**Files:**
- Create: `supabase/migrations/20261130000005_misc_rpcs.sql`
- Test: `supabase/tests/database/05_misc.test.sql`

**Interfaces:**
- Produces:
  - `create_photo_upload_token(p_wine_id uuid) returns text`. Member only. 32 random bytes hex, `expires_at = now() + interval '30 minutes'`.
  - `consume_photo_upload_token(p_token text) returns table(wine_id uuid, member_id uuid)`. In `public`, so supabase-js can call it, but `revoke … from public, anon, authenticated` and `grant … to service_role`. Expired, used or unknown → `invalid_token`. Sets `used_at`.
  - `set_label_photo(p_wine_id uuid, p_path text, p_member_id uuid) returns void`: same grants (service_role only). Updates `label_photo_path` and logs to `wine_edits` as that member.
  - `health_ping() returns timestamptz`, granted to `anon`. Runs `select now()` after `perform count(*) from public.members` so it counts as database activity.

- [ ] **Step 1: Write the failing test** `05_misc.test.sql`: token created by a member; consumed once (as `service_role`) → that wine id and member id; an authenticated member calling `consume_photo_upload_token` → throws (no grant); consumed again → `invalid_token`; an expired token (update `expires_at` as postgres) → `invalid_token`; anon calling `create_photo_upload_token` → throws (no grant); anon `health_ping()` returns non-null.
- [ ] **Step 2:** `supabase test db`. Expected: FAIL.
- [ ] **Step 3:** Write the migration; `supabase db reset`.
- [ ] **Step 4:** `supabase test db`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(db): label upload tokens and health ping`.

---

### Task 7: Edge Function auth, metadata and health

**Files:**
- Create: `supabase/functions/wine-mcp/deno.json`, `env.ts`, `auth.ts`, `index.ts` (routes for this task only)
- Test: `supabase/functions/wine-mcp/auth_test.ts`

**Interfaces:**
- Produces:
  - `env.ts`: `interface Env { supabaseUrl: string; anonKey: string; serviceRoleKey: string; functionUrl: string; uploadPageUrl: string; webOrigin: string }` and `loadEnv(): Env`. Reads `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (these three are provided by Supabase), and `PUBLIC_FUNCTION_URL`, `UPLOAD_PAGE_URL`, `WEB_ORIGIN` (set as secrets). It throws, naming any missing variable.
  - `auth.ts`:
    - `protectedResourceMetadata(env: Env): { resource: string; authorization_servers: string[]; bearer_methods_supported: string[] }`, where `resource = env.functionUrl` and `authorization_servers = [env.supabaseUrl + "/auth/v1"]`.
    - `unauthorized(env: Env): Response`: status 401, header `WWW-Authenticate: Bearer resource_metadata="<functionUrl>/.well-known/oauth-protected-resource"`.
    - `authenticate(req: Request, verify: (token: string) => Promise<string | null>): Promise<{ token: string; userId: string } | null>`. Reads `Authorization: Bearer …`; `verify` returns the user id or null.
    - `supabaseVerifier(env: Env): (token: string) => Promise<string | null>`. Uses `createClient(env.supabaseUrl, env.anonKey).auth.getClaims(token)`; returns `sub` or null.
  - Routes in `index.ts` (paths are relative to `/wine-mcp`): `GET /health` → calls `health_ping` with the anon client → `200 {"ok":true}`; `GET /.well-known/oauth-protected-resource` → metadata JSON; everything else without a valid token → `unauthorized(env)`.

- [ ] **Step 1: Write the failing test** `auth_test.ts` (`deno test`):
  - `protectedResourceMetadata` with `functionUrl` `https://x.supabase.co/functions/v1/wine-mcp` → `authorization_servers` `["https://x.supabase.co/auth/v1"]`.
  - `unauthorized(env)` → status 401, header contains `resource_metadata="https://x.supabase.co/functions/v1/wine-mcp/.well-known/oauth-protected-resource"`.
  - `authenticate` with no header → null; with `Bearer bad` and a verifier returning null → null; with a verifier returning `"u1"` → `{ token: "bad", userId: "u1" }`.
- [ ] **Step 2:** `deno test supabase/functions/wine-mcp/auth_test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `env.ts`, `auth.ts` and the `index.ts` router.
- [ ] **Step 4:** Run the tests. Expected: PASS. Then `supabase functions serve wine-mcp --env-file supabase/.env.local` (create `.env.local` with local values; it is gitignored) and run `curl -i http://127.0.0.1:54321/functions/v1/wine-mcp/health` → 200, and `curl -i -X POST http://127.0.0.1:54321/functions/v1/wine-mcp` → 401 with the `WWW-Authenticate` header.
- [ ] **Step 5:** Commit: `feat(mcp): bearer auth, resource metadata, health`.

---

### Task 8: MCP tools and label upload endpoint

**Files:**
- Create: `supabase/functions/wine-mcp/errors.ts`, `tools.ts`, `server.ts`, `upload.ts`, `photo_fetch.ts`, `e2e_test.ts`, `scripts/create-member.ts`
- Modify: `supabase/functions/wine-mcp/index.ts` (add MCP and upload routes)
- Test: `supabase/functions/wine-mcp/photo_fetch_test.ts`, `tools_test.ts`, `e2e_test.ts`

**Interfaces:**
- Consumes: the RPCs from Tasks 3–6, with exact names and parameter names; `authenticate`/`unauthorized` from Task 7.
- Produces:
  - `errors.ts`: `friendlyError(message: string): string`. Maps every code in the RPC error-code contract to one short sentence telling the assistant what to do next. Examples: `out_of_stock` → "There are no bottles of this wine left in stock. Nothing was changed."; `possible duplicates` is not an error. Unknown messages → `"Something went wrong: <message>"`.
  - `photo_fetch.ts`:
    - `isAllowedUrl(url: string): boolean`. http/https only. Rejects `localhost`, `*.local`, `*.internal`, and IP literals in loopback, private, link-local and CGNAT ranges (IPv4 and IPv6).
    - `findImageUrl(html: string, pageUrl: string): string | null`. Checks `og:image`, then `og:image:secure_url`, then `twitter:image`, then `<link rel="image_src">`, and resolves relative URLs against `pageUrl`.
    - `fetchPhoto(url: string, fetchFn: typeof fetch = fetch): Promise<{ bytes: Uint8Array; contentType: string }>`. Throws `url_not_allowed` for a disallowed URL, including after each redirect (follow redirects manually, max 3). An image response returns it; an HTML response → `findImageUrl` → fetch that one (it must pass `isAllowedUrl` too); none → `no_image_found`. Allowed types: `image/jpeg|png|webp|avif`, else `not_an_image`. Over 10 MB (by `content-length` or while streaming) → `image_too_large`. 10-second timeout per request, network errors → `fetch_failed`.
  - `tools.ts`:
    - `interface Db { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>; storage: SupabaseClient["storage"] }`.
    - `interface ToolCtx { db: Db /* user-scoped */; admin: Db /* service role */; env: Env; fetchFn: typeof fetch }`.
    - `interface ToolDef { name: string; description: string; input: z.ZodRawShape; run(ctx: ToolCtx, input: any): Promise<ToolOutput> }`, with `type ToolOutput = { json: unknown; image?: { bytes: Uint8Array; mimeType: string } }`.
    - `export const tools: ToolDef[]` has the **12** tools from the spec's tool table. Each one calls its RPC with `p_`-prefixed args on `ctx.db`.
    - `get_photo_upload_link` returns `{ url: env.uploadPageUrl + "?t=" + token, expires_in_minutes: 30 }`.
    - `get_wine` adds `label_photo_url` (a 1-hour signed URL from `ctx.db.storage`) when `label_photo_path` is set.
    - `set_photo_from_url(wine_id, url)`:
      1. `ctx.db.rpc("create_photo_upload_token")` (proves membership, gives the member).
      2. `fetchPhoto(url, ctx.fetchFn)`.
      3. `ctx.admin.rpc("consume_photo_upload_token")` → `storeLabelPhoto(ctx.admin, wine_id, member_id, bytes, contentType)`.
      4. Returns `{ json: { saved: true, path }, image: { bytes, mimeType } }`.
    - `runTool(ctx: ToolCtx, tool: ToolDef, input: unknown): Promise<{ content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[]; structuredContent?: unknown; isError?: boolean }>`. Validates with zod, calls `run`, and returns the JSON as text plus `structuredContent`. If `image` is present and ≤ 1 MB, it also returns base64 image content; over 1 MB, a text line with the signed URL instead. An RPC or fetch error returns `isError: true` with `friendlyError`.
  - `server.ts`: `handleMcp(req: Request, ctx: ToolCtx): Promise<Response>`. Builds a new `McpServer({ name: "wine-inventory", version: "1.0.0" }, { instructions: SERVER_INSTRUCTIONS })` per request, registers `tools`, and uses the SDK's Web-standard Streamable HTTP server transport in stateless mode (`sessionIdGenerator: undefined`, `enableJsonResponse: true`). If the pinned SDK version has no Web-standard transport, use `mcp-lite` + Hono, as in Supabase's MCP-on-Edge-Functions guide, and keep the same `handleMcp` signature.
  - `SERVER_INSTRUCTIONS` (exact copy):
    > Home wine inventory for one household. Wine only, counted in whole bottles.
    > 1. Before adding a wine, always call find_wines with what you read on the label. If it matches, pass its wine_id to add_bottles. Only send new wine details if nothing matches.
    > 2. If add_bottles returns possible_duplicates, show the candidates and ask the user. Call again with confirm_new only after they say it is a different wine.
    > 3. For a new wine, fill every spec you can from the label and your own wine knowledge: grapes, region, appellation, style, abv, drinking window, pairings, a short description.
    > 4. After drink_bottle, ask "How was it?" and save the answer with review_wine. The other person can add their own review too.
    > 5. For a photo of several bottles, list what you see with counts and get the user's confirmation before adding anything.
    > 6. "Do we have this?" is find_wines only. Never change stock for a question.
    > 7. After creating a new wine, use your web search to find its page (the producer's site or a wine shop) and call set_photo_from_url with it. Look at the photo it returns. If it is not this wine and vintage, try another page. If you can't search the web or find nothing, offer get_photo_upload_link instead.
  - `upload.ts`: `storeLabelPhoto(admin: Db, wineId: string, memberId: string, bytes: Uint8Array, contentType: string): Promise<string>`. Uploads to `labels/<wineId>.<ext>` with upsert, calls `set_label_photo`, and returns the path. Also `handleUpload(req: Request, env: Env): Promise<Response>`. Handles CORS for `env.webOrigin` (OPTIONS and POST). Token from `?t=`; body is the image (`image/jpeg|png|webp|heic`, ≤ 10 MB, else 400). Using the service-role client: `consume_photo_upload_token` → `storeLabelPhoto`. Returns `200 {"ok":true}` or `400 {"error": friendly}`.
  - Routes: `POST|GET|DELETE /` → authenticate → build `ToolCtx` with a user-scoped `db` (`createClient(url, anonKey, { global: { headers: { Authorization: "Bearer " + token } } })`), a service-role `admin`, `env` and `fetch` → `handleMcp`. `OPTIONS|POST /upload` → `handleUpload`.
  - `scripts/create-member.ts`: `deno run -A scripts/create-member.ts --url <SUPABASE_URL> --name <Name> --email <email>`. Reads `SUPABASE_SERVICE_ROLE_KEY` from env and prompts for the password with hidden input. Creates the auth user with `email_confirm: true` and inserts the `members` row. **The user runs this themselves for real accounts.**

- [ ] **Step 1: Write the failing test** `photo_fetch_test.ts` (fake `fetchFn`, no network):
  - `isAllowedUrl`: `https://shop.example/w` true; `http://localhost/x`, `http://127.0.0.1/`, `http://10.1.2.3/`, `http://192.168.1.1/`, `http://169.254.169.254/`, `http://[::1]/`, `ftp://x/` all false.
  - `findImageUrl('<meta property="og:image" content="/img/b.jpg">', "https://shop.example/wine/1")` → `https://shop.example/img/b.jpg`. HTML with only `twitter:image` → that one. No image tags → null.
  - `fetchPhoto` on a page whose og:image is a jpeg → returns its bytes, `image/jpeg`. A page with no image → throws `no_image_found`. An `application/pdf` response → `not_an_image`. `content-length` 11 MB → `image_too_large`. A redirect to `http://10.0.0.1/` → `url_not_allowed`. An og:image pointing at `http://127.0.0.1/a.jpg` → `url_not_allowed`.
- [ ] **Step 2: Write the failing test** `tools_test.ts`, with a fake `ToolCtx` whose `db`/`admin` record calls:
  - `tools` has exactly the 12 names from the spec.
  - `runTool(ctx, drink_bottle, { wine_id: "w1", rating: 5 })` → `ctx.db` received `rpc("drink_bottle", { p_wine_id: "w1", p_rating: 5 })`.
  - **Review Focus 5:** `runTool(ctx, drink_bottle, { wine_id: "w1", rating: 6 })` → `isError` true and `ctx.db` was **not** called (zod rejects values outside 1–5). `add_bottles` with `quantity: 0` → same.
  - `ctx.db` returning `{ error: { message: "out_of_stock" } }` → `isError` true, and the text equals `friendlyError("out_of_stock")`.
  - `get_photo_upload_link` with fake token `"abc"` and `uploadPageUrl` `https://u.example/upload/` → url `https://u.example/upload/?t=abc`.
  - `set_photo_from_url` with a fake `fetchFn` serving a page → og:image → 2 KB png: the result has one `image` content item (`image/png`), `admin` received `consume_photo_upload_token` then `set_label_photo`. The same tool with `url: "http://127.0.0.1/"` → `isError` true with `friendlyError("url_not_allowed")`, and nothing stored.
- [ ] **Step 3:** `deno test supabase/functions/wine-mcp/`. Expected: FAIL.
- [ ] **Step 4:** Implement `photo_fetch.ts`, `errors.ts`, `tools.ts`, `server.ts`, `upload.ts`, the routes, and `create-member.ts`.
- [ ] **Step 5:** Run `photo_fetch_test.ts` and `tools_test.ts`. Expected: PASS.
- [ ] **Step 6: Write `e2e_test.ts`** against the local stack (`supabase functions serve` running). It creates a throwaway test user through the admin API with a generated password (local only), signs in to get a JWT, inserts the member row, then uses the SDK `Client` + `StreamableHTTPClientTransport` with the `Authorization` header to: `listTools` (12), `add_bottles` new wine (`created`), `find_wines` (finds it with `in_stock` 2), `drink_bottle` (1), `undo_last` (2). It also checks that an upload-token round trip with a 1×1 PNG POSTed to `/upload` sets `label_photo_path`. Run: `deno test -A supabase/functions/wine-mcp/e2e_test.ts`. Expected: PASS. (`set_photo_from_url` against real sites is checked live in Task 11, because the local fetch guard blocks local test servers by design.)
- [ ] **Step 7:** Commit: `feat(mcp): tools, instructions, photo from web, label upload`.

---

### Task 9: Web pages (consent and upload) on GitHub Pages

**Files:**
- Create: `web/config.js`, `web/oauth/consent/index.html`, `web/upload/index.html`, `.github/workflows/pages.yml`

**Interfaces:**
- Consumes: Supabase Auth OAuth server; `POST /wine-mcp/upload`.
- Produces:
  - `web/config.js`: `window.WINE = { supabaseUrl, publishableKey, functionUrl }` (public values only).
  - Consent page at `/oauth/consent/?authorization_id=…`. If there's no session, an email + password form (`signInWithPassword`). Then it shows "<client name> wants access to your wine inventory" with Approve and Deny buttons, using supabase-js's OAuth-server authorization methods (`auth.oauth.getAuthorizationDetails`, `approveAuthorization`, `denyAuthorization`; check the exact names against the current supabase-js docs before writing), then redirects to the returned URL. Phone-width layout, one column.
  - Upload page at `/upload/?t=…`: one `<input type="file" accept="image/*" capture="environment">` and an Upload button. It POSTs the file to `functionUrl + "/upload?t=" + t` and shows "Saved ✓" or the error text.
  - `pages.yml`: on push to `main`, deploy `web/` with `actions/upload-pages-artifact` + `actions/deploy-pages`.

- [ ] **Step 1:** Write the upload page. Verify locally: `python3 -m http.server -d web 8080`, set `WEB_ORIGIN=http://localhost:8080` in `.env.local`, create a token with the e2e helper, open `http://localhost:8080/upload/?t=<token>` in the browser pane, upload a JPG → "Saved ✓", and `get_wine` shows `label_photo_url`. Reusing the token → the error text.
- [ ] **Step 2:** Write the consent page and verify it renders with no session (login form) at phone width (375 px). The full OAuth flow is verified in Task 11, because it needs the hosted project.
- [ ] **Step 3:** Commit: `feat(web): consent and label upload pages`.

---

### Task 10: Deploy to the personal Supabase account

**Files:**
- Create: `.github/workflows/keep-awake.yml`
- Modify: `README.md` (Deploy section: the exact steps below, written for a person)

**Interfaces:**
- Produces: the live function URL `https://<ref>.supabase.co/functions/v1/wine-mcp`, the Pages base URL, and two member accounts.

- [ ] **Step 1 (user):** Create a free project in the **personal** Supabase account (region EU, e.g. `eu-north-1`). Run `supabase login` in a terminal and complete the browser login.
- [ ] **Step 2:** `supabase link --project-ref <ref>`, then `supabase db push`. Expected: 5 migrations applied.
- [ ] **Step 3 (user):** Create a GitHub repo `wine-inventory` (public, so Pages is free) and push. Enable Pages with source "GitHub Actions". Expected: the Pages URL, e.g. `https://<user>.github.io/wine-inventory/`.
- [ ] **Step 4:** `supabase secrets set PUBLIC_FUNCTION_URL=… UPLOAD_PAGE_URL=<pages>/upload/ WEB_ORIGIN=https://<user>.github.io`, then `supabase functions deploy wine-mcp`. Expected: `curl https://<ref>.supabase.co/functions/v1/wine-mcp/health` → `{"ok":true}`; an unauthenticated POST → 401 with `WWW-Authenticate`.
- [ ] **Step 5 (user, in the dashboard):** Authentication → OAuth Server: enable it, allow dynamic client registration, authorization path `/oauth/consent/`. Authentication → URL Configuration: Site URL = Pages base URL. Authentication → Sign In: disable new sign-ups.
- [ ] **Step 6 (user):** Run `scripts/create-member.ts` once per person, each typing their own password at the prompt.
- [ ] **Step 7:** Add the `keep-awake.yml` cron (`0 6 * * 1`) that curls `/health` and fails the job on non-200. Run it once manually with `workflow_dispatch` → green.
- [ ] **Step 8:** Commit and push: `chore: deploy config and keep-awake`.

---

### Task 11: Connect the assistants and accept

**Files:**
- Modify: `README.md` (Connect and First load sections; the assistant support table with today's results)

- [ ] **Step 1 (user + agent, Claude):** In Claude, go to Settings → Connectors → Add custom connector and enter the function URL. The consent page opens; log in and approve. Run this script in a chat and confirm each result:
  1. Label photo of a wine you own: "we bought 2 of these" → created with specs filled.
  2. Same photo, label read slightly differently: "we bought another" → it finds the existing wine and the stock goes to 3, with no new wine.
  3. "Do we have this?" with the same photo → "yes, 3", and nothing changes.
  4. "We drank one" → stock 2. It asks "How was it?" and the rating is saved.
  5. The second person, on their own phone and account: "I'd give it a 3" → two reviews on that bottle.
  6. "Undo that" from the second person → only their own last event is undone.
  7. Back at step 1: the assistant found a web page for the new wine, and the bottle photo appeared in the chat. Say "that's the wrong vintage" → it tries another page and the photo is replaced. `get_wine` shows the photo.
  8. A wine with no photo online (or ask for an upload) → the upload link opens on the phone, the upload works, and `get_wine` shows the photo.
- [ ] **Step 2:** Repeat steps 1, 3 and 4 in ChatGPT (developer mode, web) and in Gemini (custom app), if available on the user's plan and region. Record what worked, including on the phone, in the README support table. If one isn't available, record that and the date.
- [ ] **Step 3:** Commit: `docs: connection guide and assistant support results`.

First load (40–50 bottles from shelf photos) is the user's to do once this passes; the README's First load section gives the prompt to use.
