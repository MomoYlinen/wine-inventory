import { assertEquals } from "@std/assert";
import type { CellarRow } from "./pairing_cellar.ts";
import { shortIds } from "./pairing_cellar.ts";
import {
  cleanAnswer,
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
    style: null,
    pairings: null,
    ratings: null,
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
  assertEquals(cleanText("5 * 3", 50), "5 * 3");
});

Deno.test("cleanText: cuts by code points with ellipsis", () => {
  assertEquals(cleanText("a".repeat(30), 24), "a".repeat(23) + "…");
  assertEquals(cleanText("a".repeat(24), 24), "a".repeat(24));
  assertEquals(
    cleanText("Hyvä viini kaikkeen " + "x".repeat(20), 12),
    "Hyvä viini…",
  );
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
});

Deno.test("cleanProposals: the cap keeps only the first three distinct live wines", () => {
  const E = row({ wine_id: "eeeeeeee-0000-4000-8000-000000000005", name: "E" });
  const rows = [A, B, D, E];
  const idsE = shortIds(rows.map((r) => r.wine_id));
  const out = cleanProposals(
    { proposals: rows.map((r) => P(idsE.get(r.wine_id)!, r.name || "w")) },
    rows,
    idsE,
  );
  assertEquals(out.cards.map((c) => c.wine_id), [
    A.wine_id,
    B.wine_id,
    D.wine_id,
  ]);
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
  assertEquals(out.answer, "Hi " + "a".repeat(1196) + "…");
  assertEquals(
    cleanProposals({ answer: "**Bold**\n\nPara" }, live, ids).answer,
    "Bold Para",
  );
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
    "say",
    ' "hi" now',
  ]);
});

Deno.test("reader: simple escapes", () => {
  assertEquals(
    feed(['{"answer":"a\\nb\\tc\\\\d\\/e"}']),
    ["a b c\\d/e"],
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
  assertEquals(r.push("🍷🍷🍷"), "…");
  assertEquals(r.push("more"), "");
  assertEquals(r.push('"}'), "");
});

Deno.test("reader: streamed text is cleaned like cleanAnswer", () => {
  assertEquals(cleanAnswer(5), "");
  assertEquals(cleanAnswer("**Bold**\n\nPara\u0007 two"), "Bold Para two");
  assertEquals(cleanAnswer("`a` _b_ #c d'é »"), "a _b_ #c d'é »");
  assertEquals(cleanAnswer("  \n x \t\n "), "x");
  assertEquals(
    feed(['{"answer":"**Bold**\\n\\nPara\\u0007 two"}']),
    ["Bold Para two"],
  );
});

Deno.test("reader: whitespace run split across fragments, held back at the end", () => {
  assertEquals(
    feed(['{"answer":"a ', " \\n", "\\t b  ", '"}']),
    ["a", "", " b", ""],
  );
  assertEquals(feed(['{"answer":"  ', ' x"}']), ["", "x"]);
});

function checkAllCuts(answer: string) {
  const json = JSON.stringify({
    proposals: [{ wine: "x", answer: "no" }],
    answer,
    follow_ups: ["a"],
  });
  const expected = cleanAnswer(answer);
  for (let i = 0; i <= json.length; i++) {
    const r = createAnswerReader();
    const parts = [json.slice(0, i), json.slice(i)].map((f) => r.push(f));
    assertEquals(parts.join(""), expected, `cut at ${i}`);
    assertEquals(expected.startsWith(parts[0]), true, `prefix at ${i}`);
  }
}

Deno.test("reader: any single cut gives cleanAnswer, always as a prefix", () => {
  checkAllCuts("**Bold**\n\nPara\u0007 two");
  checkAllCuts('  ä \t\n é 🍷 \u00e4 "q" \\ x  \n ');
  checkAllCuts("`x` _y_ # z");
});

Deno.test("reader: a long answer ends with one ellipsis", () => {
  const long = "ab ".repeat(500);
  const r = createAnswerReader();
  const out = r.push(JSON.stringify({ answer: long }));
  assertEquals(out, cleanAnswer(long));
  assertEquals(Array.from(out).length, LIMITS.answer);
  assertEquals(out.endsWith("…"), true);
  const x = "x".repeat(1300);
  assertEquals(cleanAnswer(x), "x".repeat(1199) + "…");
  assertEquals(
    createAnswerReader().push(JSON.stringify({ answer: x })),
    "x".repeat(1199) + "…",
  );
});

Deno.test("reader: char by char with whitespace and a cap", () => {
  const answer = "a  b\n\n" + "c".repeat(1300);
  const json = JSON.stringify({ answer });
  const r = createAnswerReader();
  let out = "";
  for (const ch of json) {
    out += r.push(ch);
    assertEquals(cleanAnswer(answer).startsWith(out), true);
  }
  assertEquals(out, cleanAnswer(answer));
});

Deno.test("reader: char-by-char equals whole", () => {
  const json =
    '{"answer":"Hei \\"maailma\\" \\u00e4 \\ud83c\\udf77 ö","follow_ups":["a"]}';
  const r = createAnswerReader();
  let out = "";
  for (const ch of json) out += r.push(ch);
  assertEquals(out, 'Hei "maailma" ä 🍷 ö');
});
