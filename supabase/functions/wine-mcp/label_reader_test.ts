import { assert, assertEquals, assertRejects } from "@std/assert";
import { encodeBase64 } from "@std/encoding/base64";
import {
  helsinkiDate,
  LABEL_MODEL,
  parseLabelResponse,
  readLabel,
} from "./label_reader.ts";

const base = {
  is_wine_label: true,
  confidence: 0.9,
  producer: "Domaine Huet",
  name: "Le Mont Sec",
  vintage: 2020,
  color: "white",
  pairings: ["Kala"],
  extra: "x",
  price_eur: 32.9,
  price_url: "https://www.alko.fi/tuotteet/123/",
};
const reply = (input: Record<string, unknown>) => ({
  stop_reason: "tool_use",
  content: [
    { type: "text", text: "ok" },
    { type: "tool_use", id: "t1", name: "record_wine", input },
  ],
});
const TODAY = "2026-12-01";

Deno.test("parseLabelResponse keeps WineDraft keys and derives the price", () => {
  const r = parseLabelResponse(reply(base), TODAY);
  assert(r.status === "read");
  assertEquals(r.wine.producer, "Domaine Huet");
  assertEquals(r.wine.pairings, ["Kala"]);
  assertEquals("extra" in r.wine, false);
  assertEquals("price_eur" in r.wine, false);
  assertEquals(r.price, {
    ref_price: 32.9,
    ref_price_currency: "EUR",
    ref_price_source: "alko",
    ref_price_url: "https://www.alko.fi/tuotteet/123/",
    ref_price_checked_at: TODAY,
  });
});

Deno.test("parseLabelResponse keeps the price's vintage only when it is a real year", () => {
  const vintage = (price_vintage: unknown) => {
    const r = parseLabelResponse(reply({ ...base, price_vintage }), TODAY);
    assert(r.status === "read");
    assertEquals(r.price?.ref_price, 32.9);
    assertEquals("price_vintage" in r.wine, false);
    return r.price?.ref_price_vintage;
  };
  assertEquals(vintage(2022), 2022);
  for (const bad of [1899, 2024.5, "2024", 2100, null]) {
    assertEquals(vintage(bad), undefined, JSON.stringify(bad));
  }
});

Deno.test("parseLabelResponse rejects prices from other hosts, schemes or amounts", () => {
  for (
    const patch of [
      { price_url: "https://www.vivino.com/x" },
      { price_url: "https://alko.fi.evil.example/x" },
      { price_url: "https://evilalko.fi/x" },
      { price_url: "http://www.alko.fi/x" },
      { price_url: "not a url" },
      { price_eur: 0 },
      { price_eur: -5 },
      { price_eur: 100000.01 },
      { price_eur: "9" },
    ]
  ) {
    const r = parseLabelResponse(reply({ ...base, ...patch }), TODAY);
    assert(r.status === "read", JSON.stringify(patch));
    assertEquals(r.price, null, JSON.stringify(patch));
  }
});

Deno.test("parseLabelResponse derives tallink_silja from tallink hosts", () => {
  for (
    const url of [
      "https://preorder.tallink.com/en/?p=1",
      "https://tallinksilja.com/x",
    ]
  ) {
    const r = parseLabelResponse(reply({ ...base, price_url: url }), TODAY);
    assert(r.status === "read");
    assertEquals(r.price?.ref_price_source, "tallink_silja");
  }
});

Deno.test("parseLabelResponse returns unreadable for bad labels", () => {
  for (
    const patch of [
      { is_wine_label: false },
      { confidence: 0.4 },
      { confidence: undefined },
      { color: "blue" },
      { producer: "" },
      { producer: undefined },
    ]
  ) {
    assertEquals(parseLabelResponse(reply({ ...base, ...patch }), TODAY), {
      status: "unreadable",
    }, JSON.stringify(patch));
  }
  assertEquals(
    parseLabelResponse({ content: [{ type: "text", text: "hi" }] }, TODAY),
    { status: "unreadable" },
  );
  assertEquals(parseLabelResponse(null, TODAY), { status: "unreadable" });
});

Deno.test("parseLabelResponse accepts every allowed colour", () => {
  for (
    const color of ["red", "white", "rosé", "sparkling", "sweet", "orange"]
  ) {
    assertEquals(
      parseLabelResponse(reply({ ...base, color }), TODAY).status,
      "read",
      color,
    );
  }
});

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: { "content-type": "application/json" },
  });

Deno.test("readLabel posts the documented request shape and parses the answer", async () => {
  const bytes = new Uint8Array([1, 2, 3, 250]);
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(json(reply(base)));
  }) as unknown as typeof fetch;
  const r = await readLabel(bytes, "image/jpeg", {
    apiKey: "k",
    fetchFn,
    today: TODAY,
  });
  assertEquals(r.status, "read");
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url, "https://api.anthropic.com/v1/messages");
  const h = new Headers(calls[0].init.headers);
  assertEquals(h.get("x-api-key"), "k");
  assertEquals(h.get("anthropic-version"), "2026-10-21");
  assertEquals(h.get("content-type"), "application/json");
  assert(calls[0].init.signal);
  const body = JSON.parse(String(calls[0].init.body));
  assertEquals(body.model, LABEL_MODEL);
  assertEquals(LABEL_MODEL, "claude-sonnet-5-5");
  assertEquals(body.tool_choice, undefined);
  const img = body.messages[0].content.find((c: { type: string }) =>
    c.type === "image"
  );
  assertEquals(img.source, {
    type: "base64",
    media_type: "image/jpeg",
    data: encodeBase64(bytes),
  });
  const search = body.tools.find((t: { name: string }) =>
    t.name === "web_search"
  );
  assertEquals(search, {
    type: "web_search_20260209",
    name: "web_search",
    max_uses: 3,
  });
  const rec = body.tools.find((t: { name: string }) =>
    t.name === "record_wine"
  );
  assertEquals(rec.input_schema.required.includes("is_wine_label"), true);
  assertEquals(rec.input_schema.properties.color.enum, [
    "red",
    "white",
    "rosé",
    "sparkling",
    "sweet",
    "orange",
  ]);
  assert(
    body.system.includes("Finnish") && body.system.includes("record_wine"),
  );
});

Deno.test("readLabel throws reader_failed on non-2xx, missing block, bad JSON and network errors", async () => {
  const mk = (f: () => Response | Promise<Response>) => ({
    apiKey: "k",
    today: TODAY,
    fetchFn: (() => Promise.resolve().then(f)) as unknown as typeof fetch,
  });
  const img = new Uint8Array([1]);
  for (
    const f of [
      () => json({ error: "overloaded" }, 529),
      () =>
        json({
          stop_reason: "end_turn",
          content: [{ type: "text", text: "no" }],
        }),
      () => new Response("<html>", { status: 200 }),
      () => {
        throw new Error("boom");
      },
    ]
  ) {
    const cap = captureErrors();
    try {
      await assertRejects(
        () => readLabel(img, "image/png", mk(f)),
        Error,
        "reader_failed",
      );
    } finally {
      cap.restore();
    }
    assertEquals(cap.lines.length, 1);
  }
});

Deno.test("readLabel continues a pause_turn response, at most twice", async () => {
  const paused = {
    stop_reason: "pause_turn",
    content: [{
      type: "server_tool_use",
      id: "s1",
      name: "web_search",
      input: { query: "q" },
    }],
  };
  const bodies: { messages: { role: string; content: unknown }[] }[] = [];
  const seq = [paused, reply(base)];
  const fetchFn = ((_u: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Promise.resolve(json(seq[bodies.length - 1]));
  }) as unknown as typeof fetch;
  const r = await readLabel(new Uint8Array([1]), "image/png", {
    apiKey: "k",
    fetchFn,
    today: TODAY,
  });
  assertEquals(r.status, "read");
  assertEquals(bodies.length, 2);
  const m = bodies[1].messages;
  assertEquals(m.length, 2);
  assertEquals(m[1], { role: "assistant", content: paused.content });

  let n = 0;
  const never = (() => {
    n++;
    return Promise.resolve(json(paused));
  }) as unknown as typeof fetch;
  const cap = captureErrors();
  try {
    await assertRejects(
      () =>
        readLabel(new Uint8Array([1]), "image/png", {
          apiKey: "k",
          fetchFn: never,
          today: TODAY,
        }),
      Error,
      "reader_failed",
    );
  } finally {
    cap.restore();
  }
  assertEquals(n, 3);
  assertEquals(cap.lines.length, 1);
  assert(cap.lines[0].includes("pause_turn"), cap.lines[0]);
});

Deno.test("parseLabelResponse drops an out-of-range vintage (whole year 1900..next year)", () => {
  // TODAY is in 2026, so the newest allowed vintage is 2027.
  for (const vintage of [2019.5, 1899, 2028, -1]) {
    const r = parseLabelResponse(reply({ ...base, vintage }), TODAY);
    assert(r.status === "read", String(vintage));
    assertEquals("vintage" in r.wine, false, String(vintage));
  }
  for (const vintage of [1900, 2027]) {
    const r = parseLabelResponse(reply({ ...base, vintage }), TODAY);
    assert(r.status === "read");
    assertEquals(r.wine.vintage, vintage);
  }
});

Deno.test("parseLabelResponse drops an abv outside 0-25", () => {
  for (const abv of [135, 25.1, -0.5]) {
    const r = parseLabelResponse(reply({ ...base, abv }), TODAY);
    assert(r.status === "read");
    assertEquals("abv" in r.wine, false, String(abv));
  }
  for (const abv of [0, 13.5, 25]) {
    const r = parseLabelResponse(reply({ ...base, abv }), TODAY);
    assert(r.status === "read");
    assertEquals(r.wine.abv, abv);
  }
});

Deno.test("parseLabelResponse drops a drinking year that is not a whole year 1900-2200", () => {
  for (const k of ["drink_from", "drink_until"] as const) {
    for (const v of [1500, 2201, 2024.5]) {
      const r = parseLabelResponse(reply({ ...base, [k]: v }), TODAY);
      assert(r.status === "read");
      assertEquals(k in r.wine, false, `${k} ${v}`);
    }
    for (const v of [1900, 2030, 2200]) {
      const r = parseLabelResponse(reply({ ...base, [k]: v }), TODAY);
      assert(r.status === "read");
      assertEquals(r.wine[k], v);
    }
  }
});

Deno.test("parseLabelResponse drops a grape percent outside 0-100 but keeps the grape", () => {
  const r = parseLabelResponse(
    reply({
      ...base,
      grapes: [
        { grape: "Chenin Blanc", percent: 150 },
        { grape: "Sauvignon", percent: -3 },
        { grape: "Merlot", percent: 60 },
        { grape: "Cabernet", percent: 0 },
      ],
    }),
    TODAY,
  );
  assert(r.status === "read");
  assertEquals(r.wine.grapes, [
    { grape: "Chenin Blanc" },
    { grape: "Sauvignon" },
    { grape: "Merlot", percent: 60 },
    { grape: "Cabernet", percent: 0 },
  ]);
});

Deno.test("parseLabelResponse rounds the price to cents and allows up to 100000", () => {
  const r = parseLabelResponse(reply({ ...base, price_eur: 32.999 }), TODAY);
  assert(r.status === "read");
  assertEquals(r.price?.ref_price, 33);
  const r2 = parseLabelResponse(reply({ ...base, price_eur: 12.345 }), TODAY);
  assert(r2.status === "read");
  assertEquals(r2.price?.ref_price, 12.35);
  const top = parseLabelResponse(reply({ ...base, price_eur: 100000 }), TODAY);
  assert(top.status === "read");
  assertEquals(top.price?.ref_price, 100000);
});

Deno.test("helsinkiDate is the calendar date in Europe/Helsinki, not UTC", () => {
  assertEquals(helsinkiDate(new Date("2026-11-30T22:30:00Z")), "2026-12-01");
  assertEquals(helsinkiDate(new Date("2026-11-30T21:59:00Z")), "2026-11-30");
  assertEquals(helsinkiDate(new Date("2026-07-15T21:30:00Z")), "2026-07-16");
});

/** Replaces console.error for the test and returns the lines it got. */
function captureErrors(): { lines: string[]; restore: () => void } {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  return { lines, restore: () => (console.error = original) };
}

const SECRET = "sk-ant-secret-test-key";
const mkDeps = (f: () => Response | Promise<Response>) => ({
  apiKey: SECRET,
  today: TODAY,
  fetchFn: (() => Promise.resolve().then(f)) as unknown as typeof fetch,
});

Deno.test("readLabel logs the status and API error type and message for a non-2xx", async () => {
  const cap = captureErrors();
  try {
    await assertRejects(
      () =>
        readLabel(
          new Uint8Array([1]),
          "image/png",
          mkDeps(() =>
            json({
              type: "error",
              error: { type: "overloaded_error", message: "Overloaded" },
            }, 529)
          ),
        ),
      Error,
      "reader_failed",
    );
  } finally {
    cap.restore();
  }
  assertEquals(cap.lines.length, 1);
  assert(cap.lines[0].includes("529"), cap.lines[0]);
  assert(cap.lines[0].includes("overloaded_error"), cap.lines[0]);
  assert(cap.lines[0].includes("Overloaded"), cap.lines[0]);
  assert(!cap.lines[0].includes(SECRET));
});

Deno.test("readLabel logs the stop_reason when no record_wine block arrives", async () => {
  const cap = captureErrors();
  try {
    await assertRejects(
      () =>
        readLabel(
          new Uint8Array([1]),
          "image/png",
          mkDeps(() =>
            json({
              stop_reason: "max_tokens",
              content: [{ type: "text", text: "no" }],
            })
          ),
        ),
      Error,
      "reader_failed",
    );
  } finally {
    cap.restore();
  }
  assertEquals(cap.lines.length, 1);
  assert(cap.lines[0].includes("max_tokens"), cap.lines[0]);
});

Deno.test("readLabel logs timeout for an abort", async () => {
  const cap = captureErrors();
  try {
    await assertRejects(
      () =>
        readLabel(
          new Uint8Array([1]),
          "image/png",
          mkDeps(() => {
            throw new DOMException("Signal timed out.", "TimeoutError");
          }),
        ),
      Error,
      "reader_failed",
    );
  } finally {
    cap.restore();
  }
  assertEquals(cap.lines.length, 1);
  assert(cap.lines[0].includes("timeout"), cap.lines[0]);
  assert(!cap.lines[0].includes(SECRET));
});

Deno.test("parseLabelResponse keeps an https photo page and drops unsafe ones", () => {
  const page = (photo_page_url: unknown) => {
    const r = parseLabelResponse(reply({ ...base, photo_page_url }), TODAY);
    assert(r.status === "read");
    return r.photoPageUrl;
  };
  assertEquals(
    page("https://www.producer.example/wines/le-mont"),
    "https://www.producer.example/wines/le-mont",
  );
  assertEquals(page("http://www.producer.example/x"), null);
  assertEquals(page("https://user:pw@producer.example/x"), null);
  assertEquals(page("https://localhost/x"), null);
  assertEquals(page("https://10.0.0.5/x"), null);
  assertEquals(page("not a url"), null);
  assertEquals(page(42), null);
  assertEquals(page(undefined), null);
});

Deno.test("parseLabelResponse keeps a sane label box and drops nonsense", () => {
  const box = (label_box: unknown) => {
    const r = parseLabelResponse(reply({ ...base, label_box }), TODAY);
    assert(r.status === "read");
    return r.labelBox;
  };
  assertEquals(box({ x: 0.2, y: 0.3, w: 0.5, h: 0.4 }), {
    x: 0.2,
    y: 0.3,
    w: 0.5,
    h: 0.4,
  });
  // slightly over the edge is clamped to the image
  assertEquals(box({ x: 0.6, y: 0.1, w: 0.41, h: 0.5 }), {
    x: 0.6,
    y: 0.1,
    w: 0.4,
    h: 0.5,
  });
  assertEquals(box({ x: 0.2, y: 0.3, w: 0.01, h: 0.4 }), null); // too thin
  assertEquals(box({ x: 0.2, y: 0.3, w: 0.5, h: 0 }), null);
  assertEquals(box({ x: 1.2, y: 0.3, w: 0.5, h: 0.4 }), null); // outside
  assertEquals(box({ x: -0.1, y: 0.3, w: 0.5, h: 0.4 }), null);
  assertEquals(box({ x: 0.2, y: 0.3, w: 0.9, h: 0.4 }), null); // far over the edge
  assertEquals(box({ x: 0.2, y: 0.3, w: NaN, h: 0.4 }), null);
  assertEquals(box("0.2,0.3,0.5,0.4"), null);
  assertEquals(box(undefined), null);
  // (nearly) the whole photo is not a label: cutting to it would store the raw snapshot
  assertEquals(box({ x: 0, y: 0, w: 1, h: 1 }), null);
  assertEquals(box({ x: 0.02, y: 0.02, w: 0.96, h: 0.96 }), null);
  assertEquals(box({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 }), {
    x: 0.05,
    y: 0.05,
    w: 0.9,
    h: 0.9,
  });
});
