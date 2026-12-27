# Two shop prices with a vintage mark: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Keep both the Alko and the Tallink Silja price of a wine, switch between them with a tap, and mark a
price that is for another vintage.

**Architecture:** A trigger on `wines` copies each saved `ref_price*` set to `wine_prices` (one row per wine and
shop). `get_wine` and `list_wishes` return those rows. The app picks one by the remembered shop.

**Tech Stack:** Postgres (pgTAP), Deno Edge Functions, Svelte 5, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-price-toggle-design.md`

## Global Constraints

- Finnish copy, exact: `vsk. 2022`, `vsk. ei tiedossa`; spoken: `Hinta on vuosikerralle 2022`,
  `Vuosikerta ei tiedossa`, `Näytä Tallink Silja` / `Näytä Alko`.
- Shops: `alko`, `tallink_silja`. The first choice is `alko`.
- The current `ref_price*` fields and return values stay, for app versions still open on a phone.
- No commits until the user asks. Nothing goes to production in this plan.

## Review Focus

1. A price corrected without naming the shop: the shop stays, so the shop's row is updated, not left stale.
2. A wine cached on the phone before the update has no `prices`: it shows its price as today, without a mark.
3. A price without a shop (allowed today): shows as today, without a switch.
4. Clearing the price of one shop while the other was saved last: only the named shop's row goes.
5. The remembered shop has no price for this wine: the other shop's price shows, and the memory is unchanged.

---

### Task 1: Database

**Files:** Create `supabase/migrations/20261227000001_shop_prices.sql`,
`supabase/tests/database/23_shop_prices.test.sql`.

**Produces:** `get_wine(...)->'prices'` and `list_wishes().prices`: a json array ordered by shop, each
`{source, price, currency, url, checked_at, vintage}`. New key `ref_price_vintage` in `add_bottles`, `save_scan`,
`update_wine`.

- [ ] Write the pgTAP test with these assertions: Alko then Tallink Silja saved → both in `prices`, Alko first;
  the Tallink Silja price saved without vintage, url or date has none of Alko's; the blanked fields are in
  `wine_edits`; `{"ref_price": 25.99}` alone keeps the shop and updates its row; `{"ref_price": null,
  "ref_price_source": "alko"}` removes only Alko's row; `ref_price_vintage` 2022.5 and "x" → `invalid_value`;
  `add_bottles` and `save_scan` store the vintage; `list_wishes` returns `prices`; a member cannot insert into
  `wine_prices`; anon cannot read it.
- [ ] Run `supabase test db`; the new file fails.
- [ ] Write the migration: column, table (RLS on, read for members, no write grants), trigger function
  `private.keep_shop_price()`, `check_wine_values`, `add_bottles`, `save_scan`, `update_wine`, `get_wine`,
  `list_wishes` (drop and create, same grants), copy of current prices.
- [ ] `supabase migration up --local`, `supabase test db`: all pass.

### Task 2: App logic

**Files:** Create `app/src/lib/shopPrice.ts` (+ test), `app/src/stores/shop.ts` (+ test). Modify `types.ts`,
`api.ts`, `facts.ts`, `tiedot.ts` and their tests.

**Produces:**
- `type ShopId = 'alko' | 'tallink_silja'`; `interface ShopPrice { source: ShopId; amount: number; checkedAt:
  string | null; vintage: number | null }`; `prices: ShopPrice[]` on `WineDetail` and `WishItem`.
- `vintageMark(wine: number | null, price: number | null): { text: string; spoken: string } | null`
- `pickPrice(prices: ShopPrice[] | undefined, shop: ShopId): ShopPrice | null`
- `Fact` gains `note?: string`, `swap?: { to: ShopId; label: string }`, `tall?: boolean`
- `factsView(w, year, shop: ShopId = 'alko')`; `tiedotView(w, { showAllGrapes, shop? })`
- `shopChoice`: a store of `ShopId`, saved on the phone with `offline.save('shop', …)`; an unknown saved value
  counts as `alko`.

- [ ] Tests: the five rows of the spec's mark table; the picks and fallbacks of Review Focus 2, 3 and 5; `tall`
  only when both shops have a price and either has a mark; the date on the details card follows the shop.
- [ ] Run, see them fail, implement, run `npm test`: pass.

### Task 3: App screens

**Files:** Modify `FactsStrip.svelte`, `ScanResult.svelte`, `TiedotCard.svelte`, `Wine.svelte`, `Wishes.svelte`
and their tests. Create `FactsStrip.test.ts`.

- [ ] Tests: with `swap` the price is one button with the spoken label, and a tap calls `onswap('tallink_silja')`;
  without it there is no button; an empty `sub` renders no element; the note shows; a wish row reads
  `Alko 27,90 € (2022)`; the scan result shows `vsk. 2022` when the label says 2021.
- [ ] Implement. `.fact` gets `justify-content: center`; a `tall` price cell gets the four-line height; the
  button is at least 2.75rem high.
- [ ] `npm test`, `npm run check`: pass.

### Task 4: Finding prices

**Files:** Modify `supabase/functions/wine-mcp/{tools,server,label_reader}.ts` and their tests.

- [ ] Tests: `update_wine` passes `ref_price_vintage` on; the instructions name both shops, `ref_price_vintage`
  and the bottle picture rule; the label reader keeps a whole `price_vintage` and leaves out a missing or
  impossible one (1899, 2024.5, "2024").
- [ ] Implement; `deno test` in `supabase/functions/wine-mcp`: pass.

### Task 5: Look at it

- [ ] Run the app against the local database at 390 px, light and dark: two prices, another vintage, one price,
  the switch. The columns sit level, and the page does not move on a tap.
- [ ] Fresh review of the whole branch, fix what it finds, all test suites once more.
