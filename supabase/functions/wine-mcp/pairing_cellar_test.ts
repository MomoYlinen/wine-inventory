import { assertEquals } from "@std/assert";
import {
  type CellarRow,
  cellarText,
  displayName,
  freeze,
  shortIds,
  stockNote,
} from "./pairing_cellar.ts";

function row(o: Partial<CellarRow> & { wine_id: string }): CellarRow {
  return {
    producer: "",
    name: "",
    vintage: null,
    color: "white",
    country: null,
    region: null,
    appellation: null,
    grapes: null,
    drink_from: null,
    drink_until: null,
    in_stock: 1,
    label_photo_path: null,
    label_photo_kind: null,
    style: null,
    pairings: null,
    ratings: null,
    ...o,
  };
}

const FULL = row({
  wine_id: "a1b2c3d4-0000-4000-8000-000000000001",
  producer: "Château de Beaucastel",
  name: "Rouge",
  vintage: 2019,
  color: "red",
  country: "France",
  region: "Rhône",
  appellation: "Châteauneuf-du-Pape",
  grapes: [
    { grape: "Grenache", percent: 30 },
    { grape: "Mourvèdre", percent: 30.5 },
    { grape: "Syrah", percent: 10 },
  ],
  drink_from: 2024,
  drink_until: 2035,
  in_stock: 3,
  style: "Full-bodied, spicy",
  pairings: ["lamb", "game", "mushrooms", "hard cheese"],
  ratings: [{ by: "Momo", rating: 4 }, { by: "Enna", rating: 5 }],
});
const PLAIN = row({
  wine_id: "b0000000-0000-4000-8000-000000000002",
  producer: "",
  name: "Jo",
});

Deno.test("shortIds: 8 unique characters", () => {
  const ids = [FULL.wine_id, PLAIN.wine_id];
  const m = shortIds(ids);
  assertEquals(m.get(FULL.wine_id), "a1b2c3d4");
  assertEquals(m.get(PLAIN.wine_id), "b0000000");
});

Deno.test("shortIds: ids sharing 8 characters get their full ids", () => {
  const a = "a1b2c3d4-0000-4000-8000-000000000001";
  const b = "a1b2c3d4-9999-4000-8000-000000000002";
  const c = "ffffffff-0000-4000-8000-000000000003";
  const m = shortIds([a, b, c]);
  assertEquals(m.get(a), a);
  assertEquals(m.get(b), b);
  assertEquals(m.get(c), "ffffffff");
});

Deno.test("displayName joins producer and name, trimmed", () => {
  assertEquals(displayName(FULL), "Château de Beaucastel Rouge");
  assertEquals(displayName(PLAIN), "Jo");
});

Deno.test("cellarText: full line and bare line", () => {
  const rows = [FULL, PLAIN];
  const text = cellarText(rows, shortIds(rows.map((r) => r.wine_id)));
  assertEquals(
    text,
    "a1b2c3d4 | Château de Beaucastel Rouge | 2019 | red | Châteauneuf-du-Pape, Rhône, France | Mourvèdre, Grenache, Syrah | Full-bodied, spicy | pairs: lamb, game, mushrooms | rated: Momo 4, Enna 5 | 3 bottles | drink 2024-2035\n" +
      "b0000000 | Jo | NV | white | - | - | - | - | - | 1 bottle | -",
  );
});

Deno.test("cellarText: same text for any row order", () => {
  const ids = shortIds([FULL.wine_id, PLAIN.wine_id]);
  assertEquals(cellarText([PLAIN, FULL], ids), cellarText([FULL, PLAIN], ids));
});

Deno.test("cellarText: a fourth grape is left out; one-sided drink windows", () => {
  const r = row({
    wine_id: "c0000000-0000-4000-8000-000000000003",
    name: "Blend",
    grapes: [
      { grape: "A", percent: 40 },
      { grape: "B", percent: 30 },
      { grape: "C", percent: 20 },
      { grape: "D", percent: 10 },
    ],
    drink_from: 2026,
  });
  const ids = shortIds([r.wine_id]);
  assertEquals(
    cellarText([r], ids),
    "c0000000 | Blend | NV | white | - | A, B, C | - | - | - | 1 bottle | drink from 2026",
  );
  assertEquals(
    cellarText([{ ...r, drink_from: null, drink_until: 2030 }], ids).split(
      " | ",
    )[10],
    "drink until 2030",
  );
});

Deno.test("stockNote: null when unchanged", () => {
  const rows = [FULL, PLAIN];
  const ids = shortIds(rows.map((r) => r.wine_id));
  assertEquals(stockNote(freeze(rows, ids), rows, ids), null);
});

Deno.test("stockNote: finished, changed count and new wine", () => {
  const rows = [FULL, PLAIN];
  const ids0 = shortIds(rows.map((r) => r.wine_id));
  const frozen = freeze(rows, ids0);
  const fresh = row({
    wine_id: "d0000000-0000-4000-8000-000000000004",
    name: "Fresh",
    in_stock: 2,
  });
  const now = [{ ...FULL, in_stock: 2 }, fresh];
  const ids = shortIds(now.map((r) => r.wine_id));
  assertEquals(
    stockNote(frozen, now, ids),
    "Cellar changes since this conversation started:\n" +
      "finished: b0000000 Jo\n" +
      "now 2 bottles: a1b2c3d4 Château de Beaucastel Rouge\n" +
      "new: d0000000 | Fresh | NV | white | - | - | - | - | - | 2 bottles | -",
  );
});

Deno.test("stockNote: singular bottle", () => {
  const ids = shortIds([FULL.wine_id]);
  const frozen = freeze([FULL], ids);
  assertEquals(
    stockNote(frozen, [{ ...FULL, in_stock: 1 }], ids),
    "Cellar changes since this conversation started:\n" +
      "now 1 bottle: a1b2c3d4 Château de Beaucastel Rouge",
  );
});

Deno.test("cellarText: grapes in any shape the database allows", () => {
  const r = row({
    wine_id: "e0000000-0000-4000-8000-000000000005",
    name: "Odd",
    grapes: [
      "Gamay",
      null,
      { grape: "  ", percent: 50 },
      { grape: " Pinot\nNoir ", percent: 20 },
      42,
      { percent: 90 },
      { grape: 7 },
      "",
      ["Syrah"],
    ] as unknown as CellarRow["grapes"],
  });
  const ids = shortIds([r.wine_id]);
  // The one with a percent comes first; strings, nulls and other shapes do not break the line.
  assertEquals(
    cellarText([r], ids),
    "e0000000 | Odd | NV | white | - | Pinot Noir, Gamay | - | - | - | 1 bottle | -",
  );
  assertEquals(freeze([r], ids).text, cellarText([r], ids));
});

Deno.test("cellarText: grapes that are all empty or unknown are -", () => {
  const r = row({
    wine_id: "e0000000-0000-4000-8000-000000000005",
    grapes: [null, " ", { grape: null }] as unknown as CellarRow["grapes"],
  });
  assertEquals(cellarText([r], shortIds([r.wine_id])).split(" | ")[5], "-");
});

Deno.test("cellarText: newlines, runs of spaces and ' | ' inside values keep one wine on one line", () => {
  const r = row({
    wine_id: "f0000000-0000-4000-8000-000000000006",
    producer: "Domaine\n  du   Clos",
    name: "A | B",
    color: "red",
    appellation: " Cru | Village ",
    region: "  Bourgogne\t",
    country: " ",
    grapes: [{ grape: "Pinot | Noir" }],
    style: "Light\n | | fresh",
    pairings: ["duck |  orange", " ", "beet\nroot"],
    ratings: [{ by: "Mo\nmo | x", rating: 4 }],
  });
  const text = cellarText([r], shortIds([r.wine_id]));
  assertEquals(
    text,
    "f0000000 | Domaine du Clos A, B | NV | red | Cru, Village, Bourgogne | Pinot, Noir | Light,, fresh | pairs: duck, orange, beet root | rated: Mo mo, x 4 | 1 bottle | -",
  );
  assertEquals(text.split("\n").length, 1);
  assertEquals(text.split(" | ").length, 11);
});

Deno.test("cellarText: an empty style, pairings and ratings are -", () => {
  const r = row({
    wine_id: "f0000000-0000-4000-8000-000000000006",
    style: "  ",
    pairings: [],
    ratings: [],
  });
  assertEquals(
    cellarText([r], shortIds([r.wine_id])).split(" | ").slice(6, 9),
    ["-", "-", "-"],
  );
});
