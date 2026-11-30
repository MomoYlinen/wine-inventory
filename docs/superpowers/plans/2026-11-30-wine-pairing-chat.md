# Viiniapuri (pairing chat) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Finnish chat in the Viinikellari app, opened from "Mitä avataan tänään?", that proposes 2–3 bottles from the household's own cellar for a meal and answers follow-ups.

**Architecture:** A new route `POST /pairing` in the existing `wine-mcp` Edge Function runs a short tool loop against the Claude Messages API (Anthropic TypeScript SDK, streaming) and sends progress, text and checked proposals to the app as a stream of events. The model always sees a one-line-per-wine list of the cellar and has three tools: read details, web search, and `show_proposals`, which carries the answer text and ends the turn. The conversation's exact model history lives in a database row for 24 hours. The app reads the stream into a store and draws it with placeholders so nothing shifts.

**Tech Stack:** Postgres 17 + pgTAP (Supabase), Deno 2 Edge Function, `@anthropic-ai/sdk`, Svelte 5 + TypeScript + Vite, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-wine-pairing-chat-design.md`. Visual and motion reference: `docs/design/viinikellari-canvas/Chat.dc.html` (markup, styles, test data sets `demo` / `worst` / `one` / `none`).

## Global Constraints

- Work in the worktree `.claude/worktrees/pairing-chat` on branch `feat/pairing-chat`. Another session uses the main checkout: never switch its branch, never touch its files.
- The local Supabase stack is shared with that session: apply this plan's migration with `supabase migration up`, never `supabase db reset`.
- Every user-facing string is Finnish and exactly as in the spec's Copy table. No English in the interface.
- The Claude key exists only as the `ANTHROPIC_API_KEY` function secret (and, for local runs, in the git-ignored `supabase/.env.local` of the main checkout, typed there by the user). Never print it, log it, commit it, or put it in the app.
- Logs carry timings, counts and codes only: never the member's message, the answer, a wine name or a URL.
- Limits (exact): message 1–500 characters; 60 messages per member per day; 20 user messages per conversation; conversation kept 24 hours; at most 3 cards; `label` ≤ 24, `reason` ≤ 240, follow-up ≤ 28 characters and ≤ 3 of them; `get_wine_details` 1–8 wines; 1 web search per model step (at most four per message); at most 4 model calls and 60 s per message.
- Model constants, one place each: `claude-sonnet-5-5` (the user's decision after the timing run; the plan started with `claude-opus-5-5`), effort `low`, `max_tokens` 4096.
- App styles: rem units (px ÷ 16 from `Chat.dc.html`), touch targets ≥ 2.75rem, animation on `transform` and `opacity` only, easing `cubic-bezier(.23,1,.32,1)` for entrances, a reduced-motion variant for every animation.
- Proposals shown to the member are built from the database at that moment; only `label` and `reason` come from the model.
- Test-first for every task. Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Never use the live wine-inventory connector tools, the hosted Supabase project, or a deploy, except in Task 11 after the user says go.

## Review Focus

1. **A proposed wine ran out during the conversation** (the member drank it from the wine page and asked again). Expected: no card for it; its reason is dropped with it. Pinned in Task 4 (`cleanProposals` against live rows) and Task 6 (the route passes live rows, not the stored list).
2. **The stream is cut mid-answer** (phone locks, network drops). Expected: what arrived stays, "Yhteys katkesi kesken vastauksen." with "Yritä uudelleen", and the retry reuses the same bubble instead of adding a second one. Pinned in Tasks 7 and 8.
3. **A double tap on send, or a send while an answer is being written.** Expected: one request, one bubble. Pinned in Task 8.
4. **The model's tool input is cut off or malformed** (`max_tokens`, invalid JSON, wrong types). Expected: `error failed`; no half-built cards. Pinned in Task 5.
5. **A chunk boundary falls inside a character or an escape** (`ä` as two bytes, `ä`, `\"`, an emoji's two halves), in the model's tool input or in the app's stream. Expected: the text is exact. Pinned in Task 4 (answer reader) and Task 7 (stream reader).

---

### Task 1: Paid check that the answer streams out of the tool call

Costs a few cents on the user's key. **Before step 3, stop and ask the user to add `ANTHROPIC_API_KEY=…` to `supabase/.env.local` in the main checkout themselves** (if it is not there), and to confirm the spend.

**Files:**
- Create: `scripts/pairing-live-check.ts`
- Modify: `supabase/functions/wine-mcp/deno.json` (add the SDK import)

**Interfaces:**
- Produces: the import `"@anthropic-ai/sdk": "npm:@anthropic-ai/sdk@<current version, pinned>"` in `deno.json` (find it with `npm view @anthropic-ai/sdk version`; it must be ≥ 0.136.0).

- [ ] **Step 1: Add the SDK import to `deno.json`** with the exact current version.
- [ ] **Step 2: Write `scripts/pairing-live-check.ts`** (Deno, run with `--config supabase/functions/wine-mcp/deno.json`). Mode `spike`: one `client.messages.stream` call with model `claude-opus-5-5`, `output_config: { effort: "low" }`, `max_tokens: 4096`, a system prompt with a 6-wine made-up cellar list, the user message `Teen tänään picanhaa, mitä avataan?`, and one tool `show_proposals` (`eager_input_streaming: true`; input schema properties in this order: `answer` string, `proposals` array of `{wine, label, reason}`, `follow_ups` array of strings). Iterate the stream's events; for each `content_block_delta` whose delta is `input_json_delta`, record `(ms since start, partial_json length)`. Print: ms to first event, ms to first `input_json_delta`, the number of such deltas, ms between the first and the last, total ms, `stop_reason`, the usage numbers, and one verdict line: `ANSWER STREAMS: yes` when at least 5 deltas arrive spread over at least 300 ms, else `ANSWER STREAMS: no`. Never print the key. Exit 1 when the key is missing.
- [ ] **Step 3: Run it**

Run: `deno run --allow-net --allow-env --env-file=/Users/momoylinen/Dev/wine-inventory/supabase/.env.local --config supabase/functions/wine-mcp/deno.json scripts/pairing-live-check.ts spike`
Expected: `ANSWER STREAMS: yes`. Record the printed timings in the commit message.
**If it prints `no`: stop.** The fallback in the spec (cards first, text in one more call) changes Tasks 4–6; report and wait for a revised plan.
- [ ] **Step 4: Commit** `scripts/pairing-live-check.ts` and `deno.json`.

---

### Task 2: Database: conversations, the daily counter, cellar and detail readers

**Files:**
- Create: `supabase/migrations/20261203000001_pairing_chat.sql`
- Test: `supabase/tests/database/13_pairing.test.sql`

**Interfaces:**
- Produces (all `security definer`, `set search_path = ''`, errors as `raise exception '<code>' using errcode = 'P0001'`, member check through `private.current_member_id()` like the existing functions):
  - `public.pairing_cellar() returns table (wine_id uuid, producer text, name text, vintage int, color text, country text, region text, appellation text, grapes jsonb, drink_from int, drink_until int, in_stock int, label_photo_path text, label_photo_kind text)`: members only; wines with `in_stock > 0`, not merged, not withdrawn (same filter as `list_wines`); `order by wine_id`.
  - `public.pairing_wine_details(p_ids uuid[]) returns jsonb`: members only; 1–8 ids else `invalid_value`; a JSON array, one object per known, unmerged wine: `{wine_id, style, pairings, description, abv, ref_price, ref_price_currency, drink_from, drink_until, in_stock, reviews: [{by, rating, note, at}] (newest first, reviews of undone events left out as in `get_wine`), last_drunk_at}`. Unknown ids are skipped.
  - `public.pairing_chat_open(p_id uuid default null) returns jsonb`: members only. In this order: delete the caller's chats whose `updated_at` is older than 24 hours; find the caller's chat `p_id`; if found and `user_messages >= 20` raise `chat_too_long`; count one message for today (UTC) in `label_reads.chat_messages`, raising `chat_limit` without counting when it is already 60; if no chat was found (null, unknown, someone else's, expired) insert a new one. Returns `{id, cellar, history, user_messages, member_id, member, others}` where `member` is the caller's name and `others` the other members' names.
  - `public.pairing_chat_save(p_id uuid, p_member_id uuid, p_cellar jsonb, p_history jsonb) returns void`: **service role only**. Updates the chat of that id and member: `cellar` is set only when it is still null, `history = p_history`, `user_messages + 1`, `updated_at = now()`. `chat_not_found` when no row matches; `chat_too_long` when `octet_length(p_history::text) > 400000`.
  - Table `public.pairing_chats (id uuid pk default gen_random_uuid(), member_id uuid not null references public.members (id), cellar jsonb, history jsonb not null default '[]', user_messages int not null default 0, created_at, updated_at timestamptz not null default now())`, RLS on, no policies, no grants to `anon` / `authenticated`. Column `public.label_reads.chat_messages int not null default 0`.
  - Grants: the three member functions to `authenticated` (revoked from `public`, `anon`); `pairing_chat_save` to `service_role` only.

- [ ] **Step 1: Write the failing test** `13_pairing.test.sql` (same header and helpers as `12_photos.test.sql`), with these assertions:
  - `pairing_cellar` lists a stocked wine with its grapes, window and photo kind; leaves out a finished wine, a merged wine and a withdrawn wine; anon → `42501`; non-member → `not_a_member`.
  - `pairing_wine_details`: returns style, pairings, both members' reviews with names, `last_drunk_at` after a drink; skips an unknown id; 0 ids and 9 ids → `invalid_value`; non-member → `not_a_member`.
  - `pairing_chat_open()` creates a chat with `history = []`, `user_messages = 0`, the caller's name in `member` and the other member in `others`, and sets `chat_messages` to 1.
  - `pairing_chat_save` as `service_role` stores cellar and history and makes `user_messages` 1; a second save with another cellar keeps the first cellar; as `authenticated` → `42501`; wrong member id → `chat_not_found`; a history over 400 000 bytes → `chat_too_long`.
  - `pairing_chat_open(id)` returns the stored history; another member's id gives a **new** chat (different id, empty history); a chat with `updated_at` 25 hours ago is deleted and a new one returned.
  - With `user_messages = 20` → `chat_too_long`, and `chat_messages` is not incremented.
  - With `chat_messages = 60` → `chat_limit`, the count stays 60, and no chat row is created.
- [ ] **Step 2: Run it to make sure it fails**

Run: `export PATH="$HOME/.docker/bin:$PATH" && supabase test db`
Expected: FAIL in `13_pairing.test.sql` (functions do not exist); the other 12 files pass.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Apply and run**

Run: `supabase migration up && supabase test db`
Expected: `All tests successful`, 13 files.
- [ ] **Step 5: Commit.**

---

### Task 3: Server: the cellar list the model sees

**Files:**
- Create: `supabase/functions/wine-mcp/pairing_cellar.ts`
- Test: `supabase/functions/wine-mcp/pairing_cellar_test.ts`

**Interfaces:**
- Produces:
  - `interface CellarRow` with exactly the columns of `pairing_cellar()` (`grapes: { grape: string; percent?: number }[] | null`, `label_photo_kind: "web" | "own" | null`).
  - `shortIds(wineIds: string[]): Map<string, string>`: wine id → short id. The short id is the first 8 characters of the id; ids that share those 8 characters each get their full id instead.
  - `displayName(r: CellarRow): string`: producer and name joined by one space, trimmed.
  - `cellarText(rows: CellarRow[], ids: Map<string, string>): string`: one line per wine, sorted by `wine_id`, fields joined by ` | `: short id, display name, vintage or `NV`, `color`, the non-empty ones of appellation, region, country joined by `, ` (or `-`), up to three grapes by descending percent joined by `, ` (or `-`), `N bottle(s)`, `drink FROM-UNTIL` / `drink from FROM` / `drink until UNTIL` / `-`.
  - `interface Frozen { text: string; stock: Record<string, number>; names: Record<string, string> }` and `freeze(rows, ids): Frozen` (`stock` and `names` keyed by short id).
  - `stockNote(frozen: Frozen, rows: CellarRow[], ids: Map<string, string>): string | null`: null when stock is unchanged; otherwise English lines under the heading `Cellar changes since this conversation started:`: `finished: <short id> <name>` for a wine no longer in `rows`, `now N bottle(s): <short id> <name>` for a changed count, `new: <cellar line>` for a wine not in `frozen`.

- [ ] **Step 1: Write the failing tests**: short ids are 8 characters and unique; two ids sharing 8 characters both map to their full ids; `cellarText` is identical for the same rows in a different order; one exact expected line for a full row (`a1b2c3d4 | Château de Beaucastel Rouge | 2019 | red | Châteauneuf-du-Pape, Rhône, France | Mourvèdre, Grenache, Syrah | 3 bottles | drink 2024-2035`) and one for a row with nothing optional (`… | Jo | NV | white | - | - | 1 bottle | -`); a fourth grape is left out; `stockNote` is null for unchanged stock and has exactly one line each for a finished wine, a changed count and a new wine.
- [ ] **Step 2: Run** `deno test -A --config supabase/functions/wine-mcp/deno.json supabase/functions/wine-mcp/pairing_cellar_test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement `pairing_cellar.ts`.**
- [ ] **Step 4: Run the same command** → PASS.
- [ ] **Step 5: Commit.**

---

### Task 4: Server: checking proposals and reading the answer out of a half-written tool call

**Files:**
- Create: `supabase/functions/wine-mcp/pairing_proposals.ts`
- Test: `supabase/functions/wine-mcp/pairing_proposals_test.ts`

**Interfaces:**
- Consumes: `CellarRow`, `shortIds`, `displayName` (Task 3).
- Produces:
  - `const LIMITS = { cards: 3, label: 24, reason: 240, followUps: 3, followUp: 28, answer: 1200 }`.
  - `interface Card { wine_id: string; label: string; reason: string; producer: string; name: string; vintage: number | null; color: string; region: string | null; in_stock: number; photo_path: string | null; photo_kind: "web" | "own" | null }` (`region` = appellation, else region, else country).
  - `cleanText(v: unknown, max: number): string`: `""` for a non-string; removes control characters and the markdown markers `*`, `_`, `` ` ``, `#` used as markup; collapses whitespace to single spaces; trims; when longer than `max` code points, cuts to `max - 1` and adds `…`.
  - `cleanProposals(input: unknown, live: CellarRow[], ids: Map<string, string>): { answer: string; cards: Card[]; followUps: string[] }`: never throws. Proposals whose `wine` is not a short id of a row in `live` are dropped, as are repeats of a wine and proposals with an empty label or reason after cleaning; the first 3 remain.
  - `createAnswerReader(): { push(fragment: string): string }`: fed the raw `partial_json` fragments of one `show_proposals` call in order, returns the newly completed part of the top-level `answer` string each time (decoded: `\"`, `\\`, `\/`, `\n`, `\t`, `\uXXXX`, surrogate pairs). It holds back an unfinished escape or half a surrogate pair until the rest arrives, returns `""` after the string has closed, and stops emitting once `LIMITS.answer` code points have been returned.

- [ ] **Step 1: Write the failing tests**
  - `cleanProposals`: a proposal for a wine missing from `live` is dropped while its neighbours stay (Review Focus 1); a fourth proposal is dropped; the same wine twice gives one card; label of 30 characters becomes 24 ending in `…`; reason of 300 becomes 240; five follow-ups become three, each ≤ 28; `**bold** _x_` loses its markers; card fields other than label and reason equal the row's values even when the model sends its own `name`; input `null`, a string, `{proposals: "x"}` and `{proposals: [42]}` each give `{answer: "", cards: [], followUps: []}` without throwing.
  - `createAnswerReader`: the fragments `{"answ`, `er":"Pic`, `anhan ras`, `vainen","proposals":[` give `""`, `"Pic"`, `"anhan ras"`, `"vainen"`; a split inside `ä` (`…\u00`, `e4…`) yields `ä` only with the second fragment; a split between `\` and `"` yields `"` with the second fragment; `\ud83c` + `\udf77` in two fragments yields one `🍷`; raw `ä` and `é` pass through; when `answer` comes after `proposals` in the object it is still found; a `"answer"` key nested inside a proposal is ignored; nothing is returned after the closing quote.
- [ ] **Step 2: Run** `deno test -A --config supabase/functions/wine-mcp/deno.json supabase/functions/wine-mcp/pairing_proposals_test.ts` → FAIL.
- [ ] **Step 3: Implement `pairing_proposals.ts`.** The reader is a small character scanner that tracks object depth and whether it is inside a string; do not re-parse the whole buffer on every fragment.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit.**

---

### Task 5: Server: the model loop

**Files:**
- Create: `supabase/functions/wine-mcp/pairing_agent.ts`
- Test: `supabase/functions/wine-mcp/pairing_agent_test.ts`

**Interfaces:**
- Consumes: Task 3 and Task 4 exports; the SDK's types (`Anthropic.MessageParam`, `Anthropic.Message`, `Anthropic.ToolUseBlock`, `Anthropic.ToolResultBlockParam`; take the stream-params and stream-event type names from the installed SDK).
- Produces:
  - `const MODEL = "claude-opus-5-5"`, `EFFORT = "low"`, `MAX_TOKENS = 4096`, `MAX_CALLS = 4`.
  - `type PairingEvent = { type: "status"; phase: "scan"; total: number } | { type: "status"; phase: "details"; names: string[]; more: number } | { type: "status"; phase: "web" } | { type: "status"; phase: "done"; total: number; looked: number } | { type: "text"; delta: string } | { type: "proposals"; cards: Card[]; follow_ups: string[] }`.
  - `class PairingError extends Error` with `code: "failed"` and a `why` word for the log (`refusal`, `max_tokens`, `calls`, `timeout`, `api`, `input`).
  - `buildSystem(member: string, others: string[], cellarText: string)`: two system text blocks, instructions then the cellar list, each with `cache_control: { type: "ephemeral" }`. The instructions follow the spec's "What the assistant is given" rules.
  - `const TOOLS`: `get_wine_details` (`{ wines: string[] }`, 1–8 short ids), `show_proposals` (properties in the order `answer`, `proposals`, `follow_ups`), both with `eager_input_streaming: true`, and `{ type: "web_search_20260209", name: "web_search", max_uses: 1 }`.
  - `pendingResults(history: Anthropic.MessageParam[]): Anthropic.ToolResultBlockParam[]`: for a history ending in an assistant message with unanswered client tool calls, one result each: `Shown to the member.` for `show_proposals`, an `is_error` result `Not run.` for any other.
  - `interface AgentDeps { stream(params): AsyncIterable<event> & { finalMessage(): Promise<Anthropic.Message> }; details(wineIds: string[]): Promise<unknown>; live(): Promise<CellarRow[]> }`.
  - `runPairing(deps: AgentDeps, input: { system; history: Anthropic.MessageParam[]; userText: string; ids: Map<string, string>; names: Record<string, string>; total: number }, emit: (e: PairingEvent) => void, signal: AbortSignal): Promise<{ history: Anthropic.MessageParam[]; calls: number; looked: number; cards: number; outcome: "proposals" | "text"; usage: { input: number; output: number; cacheRead: number } }>`.

Behaviour the tests pin:
- The new user message is `pendingResults(history)` followed by a text block with `userText`.
- Per model call: while streaming, fragments of a `show_proposals` input go through `createAnswerReader` and each non-empty result is emitted as `text`; a web search starting emits `status web`; plain text deltas are buffered, not emitted.
- After `finalMessage()`: `refusal` → `PairingError` `refusal`; `max_tokens` with a tool call present → `max_tokens`; `pause_turn` → append the assistant content and call again; a message containing `show_proposals` is terminal: `cleanProposals` against `await deps.live()`, emit any part of the cleaned `answer` not yet emitted, emit `proposals`, append the assistant content, stop; `get_wine_details` with valid input → emit `status details` (`names`: display names of the first two wines, `more`: the rest), call `deps.details` with the full wine ids, append a `tool_result` with the JSON, call again; invalid input → an `is_error` result and call again; `end_turn` without tools → emit the buffered text as one `text` event, outcome `text`, and emit `proposals` with empty lists.
- The assistant content is appended to the history exactly as received (thinking blocks included).
- More than `MAX_CALLS` calls → `PairingError` `calls`. `signal` aborted → `timeout`. An SDK API error → `api`.
- Always last on success: `status done` with `total` and `looked` (the number of distinct wines whose details were read).

- [ ] **Step 1: Write the failing tests** with a scripted stand-in for `deps.stream` (a list of `{ events, final }` per call):
  - details then proposals: the events are `status details`, `text`…, `proposals`, `status done` in that order; `deps.details` received full ids; two calls; the history has user, assistant, user (tool result), assistant.
  - the answer arrives in three fragments → three `text` events whose deltas join to the answer.
  - the model sends the whole tool input in one fragment → one `text` event, still before `proposals`.
  - `end_turn` with text only → one `text`, an empty `proposals`, outcome `text`.
  - a follow-up: a history ending in an assistant `show_proposals` call → the next request's user message starts with its `tool_result`.
  - `pause_turn` then proposals → two calls.
  - `refusal`; `max_tokens` with a half tool call; an input where `wines` is a string; five calls without an end; an aborted signal: each ends as the matching `PairingError`, and none emits `proposals` (Review Focus 4).
  - a wine id the model invents in `get_wine_details` is answered with an error result, not passed to `deps.details`.
  - usage is summed over calls.
- [ ] **Step 2: Run** `deno test -A --config supabase/functions/wine-mcp/deno.json supabase/functions/wine-mcp/pairing_agent_test.ts` → FAIL.
- [ ] **Step 3: Implement `pairing_agent.ts`.** A streaming manual loop as in the SDK guide (`stream` + `finalMessage`); request fields: `model`, `max_tokens`, `output_config: { effort }`, `system`, `tools`, `messages`. Enable the server-side refusal fallback as the SDK README's "Refusal Fallbacks" section describes if the streaming call accepts it; if the SDK's types reject it, leave it out and note that in the commit message.
- [ ] **Step 4: Run** → PASS. Then the whole server suite: `deno test -A --config supabase/functions/wine-mcp/deno.json supabase/functions/wine-mcp/` → all pass.
- [ ] **Step 5: Commit.**

---

### Task 6: Server: the `/pairing` route

**Files:**
- Create: `supabase/functions/wine-mcp/pairing_route.ts`
- Modify: `supabase/functions/wine-mcp/index.ts` (route `/pairing`, build the SDK client)
- Test: `supabase/functions/wine-mcp/pairing_route_test.ts`

**Interfaces:**
- Consumes: `runPairing`, `buildSystem`, `PairingEvent`, `PairingError` (Task 5); `freeze`, `stockNote`, `shortIds`, `cellarText` (Task 3); the Task 2 functions; `authenticate`, `corsHeaders`, `Env`, `Db` as `read_label_route.ts` uses them.
- Produces:
  - `handlePairing(req: Request, env: Env, deps: { verify; dbFor(token: string): Db; admin: Db; run: typeof runPairing; stream: AgentDeps["stream"]; now(): number; timeoutMs?: number }): Promise<Response>`.
  - Wire format: `event: <name>\ndata: <JSON>\n\n` with names `status`, `text`, `proposals`, `done`, `error`. `status`, `text` and `proposals` carry the `PairingEvent` without its `type`; `done` is `{ conversation_id }`; `error` is `{ code: "limit" | "too_long" | "failed" }`.

Behaviour the tests pin:
- `OPTIONS` → 204 with CORS; other methods → 405 `{"error":"Jokin meni vikaan. Yritä uudelleen."}`; no valid token → 401 `{"error":"Kirjautuminen on vanhentunut. Kirjaudu uudelleen."}`; no key configured → 503 `{"error":"Viiniapuri ei ole käytössä."}`; a body over 4 kB, not JSON, a `message` that is not 1–500 characters after trimming, or a `conversation_id` that is not a UUID → 400 `{"error":"Vastausta ei saatu. Yritä uudelleen."}`. Nothing is counted in any of these cases.
- Otherwise 200 with `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-store` and CORS, and inside the stream:
  1. `pairing_chat_open` (member client): `chat_limit` → `error limit`; `chat_too_long` → `error too_long`; any other error → `error failed`. The stream then ends.
  2. `pairing_cellar` → rows; `status scan` with `total = rows.length`.
  3. A chat without a stored cellar: `freeze(rows, ids)` is this conversation's cellar. A chat with one: use the stored `text` for the system prompt and put `stockNote(stored, rows, ids)`, when not null, in front of the member's message, separated by a blank line.
  4. `run(...)` with `details` calling `pairing_wine_details` and `live` calling `pairing_cellar` again; its events are written as they come.
  5. On success: `pairing_chat_save` through `deps.admin` with the chat id, the member id from step 1, the frozen cellar and the returned history; then `done`. A failed save → `error failed`.
  6. On `PairingError` or any throw: `error failed`. The time limit is `timeoutMs ?? 60000`.
- The client going away aborts the run and nothing is saved.
- One log line per message: `pairing: <ok|failed> why=<word> calls=N ms=N first_text_ms=N in=N out=N cache=N cards=N` and nothing else.

- [ ] **Step 1: Write the failing tests** with fakes for `verify`, the two `Db` clients (recording RPC names and arguments) and `run`: each pre-stream answer above; the event order for a first message (`status scan` … `done`); `error limit` and `error too_long` with no call to `run`; a second message in a conversation whose stock changed passes a user text starting with `Cellar changes since this conversation started:` and the stored cellar text as the system prompt; the save receives the stored cellar on the first message; `run` throwing → `error failed` and no save; a hanging `run` with `timeoutMs: 20` → `error failed`; the log line contains neither the message text nor a wine name (Review Focus 1: `live` is called at proposal time, shown by the fake `run` invoking it after the rows changed).
- [ ] **Step 2: Run** `deno test -A --config supabase/functions/wine-mcp/deno.json supabase/functions/wine-mcp/pairing_route_test.ts` → FAIL.
- [ ] **Step 3: Implement the route and wire it in `index.ts`** (`stream: (p) => client.messages.stream(p)` with `new Anthropic({ apiKey: env.anthropicApiKey })`, built only when the key is set).
- [ ] **Step 4: Run** the whole server suite → all pass. With the function served locally, `curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:54321/functions/v1/wine-mcp/pairing` → `401`.
- [ ] **Step 5: Commit.**

---

### Task 7: App: reading the stream, the API call, the wording

**Files:**
- Create: `app/src/lib/pairingStream.ts`, `app/src/lib/pairingWords.ts`
- Modify: `app/src/lib/types.ts`, `app/src/lib/api.ts`, `app/src/lib/errors.ts`
- Test: `app/src/lib/pairingStream.test.ts`, `app/src/lib/pairingWords.test.ts`, `app/src/lib/api.test.ts`

**Interfaces:**
- Produces:
  - In `types.ts`: `interface PairingCard { wineId: string; label: string; reason: string; title: string; vintage: number | null; type: WineType; region: string | null; inStock: number; photoUrl: string | null; photoKind: PhotoKind | null }` and `type PairingEvent = { type: "status"; phase: "scan"; total: number } | { type: "status"; phase: "details"; names: string[]; more: number } | { type: "status"; phase: "web" } | { type: "status"; phase: "done"; total: number; looked: number } | { type: "text"; delta: string } | { type: "proposals"; cards: PairingCard[]; followUps: string[] } | { type: "done"; conversationId: string } | { type: "error"; code: "limit" | "too_long" | "failed" }`.
  - `createSseParser(): { push(chunk: Uint8Array): { event: string; data: string }[] }` (handles events split across chunks and multi-byte characters split across chunks; ignores comment lines and unknown fields).
  - `api.pairing(message: string, conversationId: string | null, on: (e: PairingEvent) => void, signal?: AbortSignal): Promise<void>`: POSTs `{ message, conversation_id }` with the bearer token; a non-200 answer rejects through the existing `serverError`; photo paths on cards are signed with the existing link cache before `on` is called; resolves after `done` or `error`; **rejects with `AppError('network')` when the stream ends without either**, or on a timeout of `PAIRING_TIMEOUT_MS = 75_000`.
  - `pairingWords.ts`: `scanText(total: number): string` ("Käyn läpi kellarin 62 viiniä", "Käyn läpi kellarin 1 viinin", thousands as "1 284"); `detailsText(names: string[], more: number): { text: string; more: string }` (`"Katson tarkemmin: Beaucastel, Riscal"`, `"+2"` or `""`); `WEB_TEXT = "Etsin tietoa ruokalajista"`; `doneText(total: number, looked: number): string` ("Kävin läpi 62 viiniä, joista 4 tarkemmin"; with `total === 1` "Kävin läpi kellarin ainoan viinin"; with `looked === 0` "Kävin läpi 62 viiniä"); `countText(inStock: number): string` ("3 pulloa", and "viimeinen pullo" for 1); `cardName(c: PairingCard): string` ("Varma valinta: Château de Beaucastel Rouge, 2019, 3 pulloa"; "NV" is left out).
  - In `errors.ts`, texts for the codes `chat_cut` ("Yhteys katkesi kesken vastauksen."), `chat_limit` ("Tämän päivän kysymykset on käytetty. Uusia voi kysyä taas huomenna."), `chat_too_long` ("Keskustelu on jo pitkä. Aloita uusi, niin jatketaan."), `chat_failed` ("Vastausta ei saatu. Yritä uudelleen."), `chat_offline` ("Viiniapuri vaatii yhteyden.").

- [ ] **Step 1: Write the failing tests**
  - Parser: two events in one chunk; one event over three chunks; `ä` split between two chunks decodes to `ä` (Review Focus 5); a `: comment` line is ignored; data with a colon inside stays whole.
  - `api.pairing`: sends the body and header; maps `proposals` cards to `PairingCard` with a signed `photoUrl` and the Finnish wine type; passes events in order; resolves on `done`; resolves after an `error` event having passed it on; rejects with code `network` when the body ends after a `text` event (Review Focus 2); a 401 signs out like the other routes.
  - Words: every example string above, exactly.
- [ ] **Step 2: Run** `cd app && npx vitest run src/lib/pairingStream.test.ts src/lib/pairingWords.test.ts src/lib/api.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command → PASS; `npm run check` → 0 errors.
- [ ] **Step 5: Commit.**

---

### Task 8: App: the conversation store

**Files:**
- Create: `app/src/stores/pairing.ts`
- Modify: `app/src/stores/session.ts` (`resetApp` also resets the conversation)
- Test: `app/src/stores/pairing.test.ts`, `app/src/stores/session.test.ts`

**Interfaces:**
- Consumes: `api.pairing`, `PairingEvent`, `PairingCard`, the wording functions (Task 7).
- Produces:
  - `interface Turn { id: number; question: string; status: { text: string; more: string; done: boolean } | null; text: string; cards: PairingCard[] | null; followUps: string[]; error: "chat_cut" | "chat_limit" | "chat_too_long" | "chat_failed" | null; busy: boolean }` (`cards` is null until `proposals` arrives).
  - `createPairing(api: { pairing: typeof realApi.pairing }): { chat: Readable<{ turns: Turn[]; busy: boolean }>; send(text: string): Promise<void>; retry(): Promise<void>; reset(): void }` and the app's one instance `export const pairing = createPairing(realApi)`.

Behaviour the tests pin:
- `send` trims; ignores an empty text, a text over 500 characters, and any call while `busy` (Review Focus 3); adds a turn with `busy: true`; applies events to that turn: `status` → the wording text, `text` → appended, `proposals` → cards and follow-ups, `status done` → `status.done = true`, `done` → remembers the conversation id and clears `busy`, `error` → `chat_limit` / `chat_too_long` / `chat_failed` and clears `busy`.
- A rejection with code `network` → `error: "chat_cut"`, `busy: false`, and the text and cards that had arrived stay (Review Focus 2). Any other rejection → `chat_failed`.
- `retry` re-sends the last turn's question **in the same turn** (its status, text, cards and error cleared), with the same conversation id; it does nothing when the last turn has no error.
- The second `send` passes the conversation id from the first `done`.
- `reset` empties the turns, forgets the conversation id and aborts a running request; events from the aborted request are ignored.
- `resetApp()` calls `pairing.reset()`.

- [ ] **Step 1: Write the failing tests** for each line above, with a fake `pairing` that the test drives event by event.
- [ ] **Step 2: Run** `cd app && npx vitest run src/stores/pairing.test.ts src/stores/session.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit.**

---

### Task 9: App: the screen, the cards and the way in

**Files:**
- Create: `app/src/screens/Pairing.svelte`, `app/src/components/PairingCard.svelte`
- Modify: `app/src/stores/nav.ts`, `app/src/App.svelte`, `app/src/lib/today.ts`, `app/src/screens/Today.svelte`, `app/src/screens/Wine.svelte`
- Test: `app/src/screens/Pairing.test.ts`, `app/src/components/PairingCard.test.ts`, `app/src/stores/nav.test.ts`, `app/src/lib/today.test.ts`, `app/src/screens/Today.test.ts`, `app/src/screens/Wine.test.ts`

**Interfaces:**
- Consumes: the `pairing` store (Task 8), `cardName`, `countText` (Task 7), `TYPES`, `openWine`.
- Produces:
  - `NavState` gains `chat: boolean`; hash `#/apuri`; `openChat(): void` (pushes, like `openWine`) and `back()` from the chat returns to Tänään. A wine opened while `chat` is true keeps `chat: true`, and `back()` from that wine returns to `#/apuri`.
  - `mainCard(...)`'s `target` becomes `'chat' | 'add'`.

What is built (sizes, colours and structure from `Chat.dc.html`, in rem):
- `App.svelte`: a pushed layer for the chat under the wine layer, with the same push transition and back swipe as the wine page; the tab bar is hidden while it is open.
- `Pairing.svelte`: the top row ("Tänään" back, "Uusi keskustelu" hidden until there is a turn); the start state (heading, help line, the four ready-made questions, each sending itself); the list of turns (bubble, status line, text, cards, error box with "Yritä uudelleen" for `chat_cut` and `chat_failed`); the follow-up row of the last finished turn (each sends itself); the message field (one line that grows to four, `maxlength` 500, send disabled while empty or busy, Enter sends) with "Mitä on ruokana?" before the first turn and "Kysy lisää" after; offline → field disabled and "Viiniapuri vaatii yhteyden." shown.
- `PairingCard.svelte`: thumbnail (photo in the studio look by `photoKind`, falling back to the type colour with the vintage or "NV" when there is no photo or it fails to load), label pill, name clamped to two lines, a line whose vintage-and-region part shortens with an ellipsis while `countText` never shrinks, the reason in full, an arrow; the whole card is a button with `aria-label={cardName(card)}` that calls `openWine`.
- `Today.svelte`: the main card opens the chat when its target is `chat`.
- `Wine.svelte`: the back label is "Viiniapuri" when `$nav.chat`.

- [ ] **Step 1: Write the failing tests**
  - nav: `openChat` sets the hash `#/apuri` and `chat: true`; a wine opened from the chat and closed returns to `#/apuri` with the chat still open; `back()` from the chat leaves it on Tänään; a cold start on `#/apuri` opens the chat over Tänään.
  - today: the main card's target is `chat` for a stocked cellar and `add` for an empty one. Today screen: tapping the card calls `openChat`.
  - Wine: the back button is named "Viiniapuri" when opened from the chat.
  - PairingCard: renders the `demo` and `worst` data sets from `Chat.dc.html` without `undefined`, `null` or `NaN`; the accessible name is `cardName`; no vintage → "NV" on the thumbnail and no leading separator in the line; `inStock: 1` → "viimeinen pullo"; a failed photo falls back to the colour thumbnail; a tap calls `openWine` with the wine id.
  - Pairing screen: the start state shows the heading, the help line and four questions, and tapping one calls `send` with its text; a busy turn shows the status text and no cards; a finished turn shows text, cards and follow-ups; a turn with no cards shows text only; `chat_cut` shows its text and a "Yritä uudelleen" button that calls `retry`; `chat_limit` shows its text and no retry button; send is disabled while busy; "Uusi keskustelu" calls `reset`; offline disables the field and shows the offline text.
- [ ] **Step 2: Run** `cd app && npx vitest run` → the new tests FAIL, everything else passes.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run` → all pass; `npm run check` → 0 errors, 0 warnings.
- [ ] **Step 5: Commit.**

---

### Task 10: App: the wait, the motion and reading it aloud

**Files:**
- Modify: `app/src/screens/Pairing.svelte`, `app/src/components/PairingCard.svelte`
- Test: `app/src/screens/Pairing.test.ts`

What is built (values from the spec's "The wait and the answer" and from the `.st-live` rules of `Chat.dc.html`):
- While a turn is busy and has no text yet: three shimmering text-line placeholders in the text's place. While it has no cards yet: three placeholder cards in the cards' place, with the card's box size. When cards arrive, each placeholder is replaced by its card; unused placeholders fade.
- The status line: a breathing dot while busy, a tick when done; its text changes in place (old text fades up and out over 150 ms, new text fades in from below over 200 ms).
- Entrances as CSS transitions on mount (bubble from the send button's corner 200 ms; cards from 0.5rem below at 98 % over 250 ms, 70 ms apart; follow-ups from 0.375rem below, 40 ms apart); press feedback 140 ms to 0.98 (cards, ready-made questions) and 0.96 (buttons, follow-ups).
- `prefers-reduced-motion: reduce`: no transforms, no shimmer, fades only.
- The list scrolls; while a turn is busy the view follows the newest content unless the member has scrolled up by more than 2rem; sending always scrolls to the end.
- The status line has `role="status"` (polite). The answer text is not a live region while it grows; when the turn finishes, a visually hidden polite region receives the complete answer once.

- [ ] **Step 1: Write the failing tests**: a busy turn without text has three text placeholders and three card placeholders, each `aria-hidden`; after `proposals` with two cards there are two cards and no placeholders; the status element has `role="status"`; the hidden announcement is empty while busy and equals the full answer once the turn is done; with the list scrolled up (stub `scrollTop`, `scrollHeight`, `clientHeight`) new text does not change `scrollTop`, and at the bottom it does.
- [ ] **Step 2: Run** `cd app && npx vitest run src/screens/Pairing.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run` → all pass; `npm run check` → clean; `npm run build` → ok.
- [ ] **Step 5: Commit.**

---

### Task 11: Browser tests, timings, docs, release

**Files:**
- Modify: `app/e2e/app.spec.ts`, `scripts/pairing-live-check.ts`, `README.md`

- [ ] **Step 1: Add browser tests** (route `**/functions/v1/wine-mcp/pairing` fulfilled with an event-stream body; helper `mockPairing(page, events)`):
  - (o) Tänään → the main card → the start state; a ready-made question → the bubble, the final status text "Kävin läpi 20 viiniä, joista 2 tarkemmin", the answer text, two cards for seeded wines, a follow-up; tapping a card opens that wine with the back button "Viiniapuri"; back shows the same conversation.
  - (p) a stream that ends after one `text` event → "Yhteys katkesi kesken vastauksen." and "Yritä uudelleen"; the retry (second mock answers fully) fills the same bubble's turn, and there is still exactly one bubble.
  - (q) `error limit` → the limit text and no retry button.
  - (r) no horizontal scroll and no English UI words on the chat screen (extend the existing checks (k) and (i)).

Run: `cd app && npm run build && npx playwright test` → all pass, light and dark.
- [ ] **Step 2: Add mode `timing` to `scripts/pairing-live-check.ts`**: signs in to the **local** stack as the throwaway test member, posts ten fixed Finnish questions (five first questions, five follow-ups in those conversations) to the locally served `/pairing`, and prints per question: ms to `status scan`, ms to the first `text`, ms to `done`, model calls, and whether cards came; then the medians. It needs the key in the local function's env file and costs under a euro: **ask the user before running it.** Targets: status < 1 s, first words ≤ 5 s, done ≤ 12 s, follow-ups ≤ 5 s. If Opus misses them, run the same ten with `MODEL` set to `claude-sonnet-5-5` and report both sets; do not change the constant without the user's word.
- [ ] **Step 3: README**: a "Viiniapuri" section: what it does, the limits, that it needs `ANTHROPIC_API_KEY`, how to run the two modes of the live check, and that conversations are deleted after 24 hours.
- [ ] **Step 4: Commit.**
- [ ] **Step 5: Stop and ask the user before each of these, in this order:** `supabase db push` (one migration) → `supabase functions deploy wine-mcp --use-api` → push the branch, open the pull request, merge. Live checks afterwards: `/pairing` without a token → 401 with CORS for `https://momoylinen.github.io`; the chat connector still lists wines; one real question from the phone.
