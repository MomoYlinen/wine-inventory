import { assert, assertEquals, assertRejects } from "@std/assert";
import { encodeBase64 } from "@std/encoding/base64";
import { LABEL_MODEL, parseLabelResponse, readLabel } from "./label_reader.ts";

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

Deno.test("parseLabelResponse rejects prices from other hosts, schemes or amounts", () => {
  for (
    const patch of [
      { price_url: "https://www.vivino.com/x" },
      { price_url: "https://alko.fi.evil.example/x" },
      { price_url: "https://evilalko.fi/x" },
      { price_url: "http://www.alko.fi/x" },
      { price_url: "not a url" },
      { price_eur: 0 },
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
    max_uses: 2,
    allowed_domains: ["alko.fi", "tallink.com", "tallinksilja.com"],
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
    await assertRejects(
      () => readLabel(img, "image/png", mk(f)),
      Error,
      "reader_failed",
    );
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
  assertEquals(n, 3);
});
