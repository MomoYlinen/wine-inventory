import { assertEquals } from "@std/assert";
import type { CellarRow } from "./pairing_cellar.ts";
import { shortIds } from "./pairing_cellar.ts";
import {
  cleanProposals,
  cleanText,
  createAnswerReader,
  LIMITS,
} from "./pairing_proposals.ts";

function row(o: Partial<CellarRow> & { wine_id: string }): CellarRow {
  return {
    producer: "",
    name: "",
    vintage: null,
    color: "red",
    country: null,
    region: null,
    appellation: null,
    grapes: null,
    drink_from: null,
    drink_until: null,
    in_stock: 1,
    label_photo_path: null,
    label_photo_kind: null,
    ...o,
  };
}

const A = row({
  wine_id: "aaaaaaaa-0000-4000-8000-000000000001",
  producer: "Domaine A",
  name: "Cuvée",
  vintage: 2019,
  country: "France",
  region: "Rhône",
  appellation: "Gigondas",
  in_stock: 3,
  label_photo_path: "a.jpg",
  label_photo_kind: "own",
});
const B = row({
  wine_id: "bbbbbbbb-0000-4000-8000-000000000002",
  producer: "Weingut B",
  name: "Riesling",
  color: "white",
  country: "Germany",
});
const C = row({
  wine_id: "cccccccc-0000-4000-8000-000000000003",
  producer: "C",
  name: "Gone",
});
const D = row({
  wine_id: "dddddddd-0000-4000-8000-000000000004",
  producer: "D",
  name: "Four",
});

const all = [A, B, C, D];
const ids = shortIds(all.map((r) => r.wine_id));
const live = [A, B, D]; // C has run out
const P = (wine: string, label = "L", reason = "R") => ({
  wine,
  label,
  reason,
});

Deno.test("cleanText: non-string gives empty", () => {
  assertEquals(cleanText(null, 10), "");
  assertEquals(cleanText(5, 10), "");
  assertEquals(cleanText({}, 10), "");
});

Deno.test("cleanText: markers, controls, whitespace", () => {
  assertEquals(cleanText("**bold** _x_", 50), "bold x");
  assertEquals(cleanText("`code` and *it*", 50), "code and it");
  assertEquals(cleanText("# Title\nbody", 50), "Title body");
  assertEquals(cleanText("  a \t\n b\u0000\u0007c  ", 50), "a bc");
});

Deno.test("cleanText: ordinary characters survive", () => {
  const s = "L'été à Saint-Émilion » № 5 & more, snake_case";
  assertEquals(cleanText(s, 100), s);
  assertEquals(cleanText("5 * 3", 50).includes("5"), true);
});

Deno.test("cleanText: cuts by code points with ellipsis", () => {
  assertEquals(cleanText("a".repeat(30), 24), "a".repeat(23) + "…");
  assertEquals(cleanText("a".repeat(24), 24), "a".repeat(24));
  const wines = "🍷".repeat(10);
  assertEquals(cleanText(wines, 5), "🍷".repeat(4) + "…");
});

Deno.test("cleanProposals: bad input never throws", () => {
  const empty = { answer: "", cards: [], followUps: [] };
  for (
    const bad of [null, undefined, "x", 42, [], { proposals: "x" }, {
      proposals: [42],
    }, { proposals: [null, "s", []] }]
  ) {
    assertEquals(cleanProposals(bad, live, ids), empty);
  }
});

Deno.test("cleanProposals: unknown or finished wines dropped, neighbours stay", () => {
  const out = cleanProposals(
    {
      answer: "Hello",
      proposals: [
        P(ids.get(A.wine_id)!, "one"),
        P(ids.get(C.wine_id)!, "gone"),
        P("zzzzzzzz", "unknown"),
        P(ids.get(B.wine_id)!, "two"),
      ],
    },
    live,
    ids,
  );
  assertEquals(out.answer, "Hello");
  assertEquals(out.cards.map((c) => c.label), ["one", "two"]);
});

Deno.test("cleanProposals: max three, repeats and empties dropped", () => {
  const a = ids.get(A.wine_id)!,
    b = ids.get(B.wine_id)!,
    d = ids.get(D.wine_id)!;
  const out = cleanProposals(
    {
      proposals: [
        P(a, "1"),
        P(a, "again"),
        P(b, "  ", "r"),
        P(b, "2", "**"),
        P(
          b,
          "2",
        ),
        P(d, "3"),
        P("none", "4"),
      ],
    },
    live,
    ids,
  );
  assertEquals(out.cards.map((c) => [c.wine_id, c.label]), [
    [A.wine_id, "1"],
    [B.wine_id, "2"],
    [D.wine_id, "3"],
  ]);
  const four = cleanProposals(
    {
      proposals: [P(a), P(b), P(d), P(a, "x")],
    },
    [A, B, D, row({ wine_id: "eeeeeeee-0", name: "E" })],
    ids,
  );
  assertEquals(four.cards.length, 3);
});

Deno.test("cleanProposals: label and reason limits, markers", () => {
  const a = ids.get(A.wine_id)!;
  const out = cleanProposals(
    {
      proposals: [P(a, "x".repeat(30), "y".repeat(300))],
    },
    live,
    ids,
  );
  assertEquals(out.cards[0].label, "x".repeat(23) + "…");
  assertEquals(out.cards[0].reason, "y".repeat(239) + "…");
  const m = cleanProposals(
    { proposals: [P(a, "**bold** _x_", "ok")] },
    live,
    ids,
  );
  assertEquals(m.cards[0].label, "bold x");
});

Deno.test("cleanProposals: follow-ups limited", () => {
  const out = cleanProposals(
    {
      follow_ups: ["a".repeat(40), "b", "", "c", "d", "e", 7],
    },
    live,
    ids,
  );
  assertEquals(out.followUps, ["a".repeat(27) + "…", "b", "c"]);
  assertEquals(cleanProposals({ follow_ups: "x" }, live, ids).followUps, []);
});

Deno.test("cleanProposals: card fields come from the row", () => {
  const out = cleanProposals(
    {
      proposals: [{
        wine: ids.get(A.wine_id),
        label: "l",
        reason: "r",
        name: "Model's own",
        producer: "Fake",
        in_stock: 99,
      }, P(ids.get(B.wine_id)!)],
    },
    live,
    ids,
  );
  assertEquals(out.cards[0], {
    wine_id: A.wine_id,
    label: "l",
    reason: "r",
    producer: "Domaine A",
    name: "Cuvée",
    vintage: 2019,
    color: "red",
    region: "Gigondas",
    in_stock: 3,
    photo_path: "a.jpg",
    photo_kind: "own",
  });
  assertEquals(out.cards[1].region, "Germany");
  assertEquals(out.cards[1].photo_path, null);
  assertEquals(out.cards[1].photo_kind, null);
});

Deno.test("cleanProposals: answer cleaned and limited", () => {
  const out = cleanProposals(
    { answer: "**Hi** " + "a".repeat(2000) },
    live,
    ids,
  );
  assertEquals(Array.from(out.answer).length, LIMITS.answer);
  assertEquals(out.answer.startsWith("Hi aaa"), true);
});

function feed(frags: string[]): string[] {
  const r = createAnswerReader();
  return frags.map((f) => r.push(f));
}

Deno.test("reader: plain fragments", () => {
  assertEquals(
    feed(['{"answ', 'er":"Pic', "anhan ras", 'vainen","proposals":[']),
    ["", "Pic", "anhan ras", "vainen"],
  );
});

Deno.test("reader: empty fragments", () => {
  assertEquals(feed(["", '{"answer":"a', "", "b", '"}']), [
    "",
    "a",
    "",
    "b",
    "",
  ]);
});

Deno.test("reader: split inside \\u escape", () => {
  assertEquals(feed(['{"answer":"x\\u00', 'e4y"']), ["x", "äy"]);
  assertEquals(feed(['{"answer":"\\', "u", "00e", '4"']), ["", "", "", "ä"]);
});

Deno.test("reader: split between backslash and quote", () => {
  assertEquals(feed(['{"answer":"say \\', '"hi\\" now"}']), [
    "say ",
    '"hi" now',
  ]);
});

Deno.test("reader: simple escapes", () => {
  assertEquals(
    feed(['{"answer":"a\\nb\\tc\\\\d\\/e"}']),
    ["a\nb\tc\\d/e"],
  );
});

Deno.test("reader: surrogate pair across fragments", () => {
  assertEquals(feed(['{"answer":"\\ud83c', '\\udf77"']), ["", "🍷"]);
  assertEquals(feed(['{"answer":"\\ud83c\\udf', '77"']), ["", "🍷"]);
});

Deno.test("reader: raw non-ASCII passes through", () => {
  assertEquals(feed(['{"answer":"äé 🍷"}']), ["äé 🍷"]);
});

Deno.test("reader: answer after proposals, nested answer ignored", () => {
  assertEquals(
    feed([
      '{"proposals":[{"wine":"x","answer":"NO","reason":"{\\"answer\\":\\"no\\"}"}],',
      '"answer":"yes"}',
    ]),
    ["", "yes"],
  );
  assertEquals(feed(['{"proposals":[{"answer":"NO"}]}']), [""]);
});

Deno.test("reader: nothing after the closing quote", () => {
  assertEquals(
    feed(['{"answer":"done', '","proposals":[], "answer":"again"', "}"]),
    ["done", "", ""],
  );
});

Deno.test("reader: stops at the answer limit in code points", () => {
  const r = createAnswerReader();
  const first = r.push('{"answer":"' + "🍷".repeat(LIMITS.answer - 1));
  assertEquals(Array.from(first).length, LIMITS.answer - 1);
  assertEquals(Array.from(r.push("🍷🍷🍷")).length, 1);
  assertEquals(r.push("more"), "");
  assertEquals(r.push('"}'), "");
});

Deno.test("reader: char-by-char equals whole", () => {
  const json =
    '{"answer":"Hei \\"maailma\\" \\u00e4 \\ud83c\\udf77 ö","follow_ups":["a"]}';
  const r = createAnswerReader();
  let out = "";
  for (const ch of json) out += r.push(ch);
  assertEquals(out, 'Hei "maailma" ä 🍷 ö');
});
