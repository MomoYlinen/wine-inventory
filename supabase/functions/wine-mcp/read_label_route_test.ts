import { assert, assertEquals } from "@std/assert";
import { handleReadLabel } from "./read_label_route.ts";
import type { Env } from "./env.ts";
import type { Db } from "./tools.ts";
import type { LabelResult } from "./label_reader.ts";

const env = {
  webOrigins: ["http://localhost:8080", "http://localhost:5173"],
  anthropicApiKey: "k",
} as Env;

const WINE = { producer: "Domaine X", name: "Cuvee", color: "red" as const };
const ROWS = [
  {
    wine_id: "w19",
    producer: "Domaine X",
    name: "Cuvee",
    vintage: 2019,
    color: "red",
    in_stock: 1,
    similarity: 0.9,
  },
  {
    wine_id: "w20",
    producer: "Domaine X",
    name: "Cuvee",
    vintage: 2020,
    color: "red",
    in_stock: 2,
    similarity: 0.9,
  },
];

interface Opts {
  limit?: boolean;
  countError?: boolean;
  findError?: boolean;
  matchError?: boolean;
  match?: unknown;
  result?: LabelResult | "throw";
  verified?: boolean;
  key?: string | undefined;
}
function setup(o: Opts = {}) {
  const calls = {
    read: 0,
    rpc: [] as [string, Record<string, unknown> | undefined][],
  };
  const db = {
    rpc(fn: string, args?: Record<string, unknown>) {
      calls.rpc.push([fn, args]);
      if (fn === "count_label_read") {
        return Promise.resolve(
          o.limit
            ? { data: null, error: { message: "read_limit", code: "P0001" } }
            : o.countError
            ? { data: null, error: { message: "boom", code: "57014" } }
            : { data: 1, error: null },
        );
      }
      if (fn === "scan_match") {
        return Promise.resolve(
          o.matchError
            ? { data: null, error: { message: "boom", code: "42P01" } }
            : { data: o.match ?? null, error: null },
        );
      }
      if (o.findError) {
        return Promise.resolve({
          data: null,
          error: { message: "boom", code: "42883" },
        });
      }
      return Promise.resolve({ data: ROWS, error: null });
    },
  } as unknown as Db;
  const e = "key" in o ? { ...env, anthropicApiKey: o.key } : env;
  const deps = {
    verify: (t: string) =>
      Promise.resolve(o.verified === false || t !== "tok" ? null : "user"),
    dbFor: () => db,
    read: (() => {
      calls.read++;
      if (o.result === "throw") {
        return Promise.reject(new Error("reader_failed"));
      }
      return Promise.resolve(o.result ?? { status: "unreadable" });
    }) as never,
    today: () => "2026-12-01",
  };
  const call = (
    init: RequestInit & { headers?: Record<string, string> } = {},
  ) =>
    handleReadLabel(
      new Request("http://x/read-label", {
        method: "POST",
        body: new Uint8Array([1, 2, 3]),
        ...init,
        headers: {
          Authorization: "Bearer tok",
          "Content-Type": "image/jpeg",
          ...init.headers,
        },
      }),
      e,
      deps,
    );
  return { call, calls };
}

Deno.test("OPTIONS is 204 with CORS", async () => {
  const { call } = setup();
  const r = await call({ method: "OPTIONS", body: null });
  assertEquals(r.status, 204);
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:8080",
  );
});

Deno.test("no valid bearer is 401, with CORS", async () => {
  const { call } = setup();
  const r = await call({
    headers: { Authorization: "Bearer nope", Origin: "http://localhost:5173" },
  });
  assertEquals(r.status, 401);
  assertEquals(await r.json(), {
    error: "Kirjautuminen on vanhentunut. Kirjaudu uudelleen.",
  });
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );
});

Deno.test("a non-image content type is 400", async () => {
  const { call } = setup();
  const r = await call({ headers: { "Content-Type": "text/plain" } });
  assertEquals(r.status, 400);
  assertEquals(await r.json(), { error: "Kuva ei kelpaa. Kokeile uudelleen." });
});

Deno.test("a body over 10 MB is 413, by header or by streamed size", async () => {
  const { call, calls } = setup();
  const byHeader = await call({
    headers: { "Content-Length": String(10 * 1024 * 1024 + 1) },
  });
  assertEquals(byHeader.status, 413);
  assertEquals(await byHeader.json(), { error: "Kuva on liian suuri." });
  const big = new Uint8Array(10 * 1024 * 1024 + 1);
  const streamed = await call({ body: big });
  assertEquals(streamed.status, 413);
  assertEquals(calls.read, 0);
});

Deno.test("no API key is 503", async () => {
  const { call } = setup({ key: undefined });
  const r = await call();
  assertEquals(r.status, 503);
  assertEquals(await r.json(), {
    error: "Etiketin lukeminen ei ole käytössä.",
  });
});

Deno.test("the daily limit is 429 and the reader is not called", async () => {
  const { call, calls } = setup({ limit: true });
  const r = await call();
  assertEquals(r.status, 429);
  assertEquals(await r.json(), {
    error: "Päivän lukuraja on täynnä. Täytä tiedot itse tai kokeile huomenna.",
  });
  assertEquals(calls.read, 0);
});

Deno.test("a reader failure is 502", async () => {
  const { call } = setup({ result: "throw" });
  const r = await call();
  assertEquals(r.status, 502);
  assertEquals(await r.json(), {
    error: "Etiketin lukeminen ei onnistunut. Yritä uudelleen.",
  });
});

Deno.test("an unreadable label is 200 unreadable", async () => {
  const { call } = setup({ result: { status: "unreadable" } });
  const r = await call();
  assertEquals(r.status, 200);
  assertEquals(await r.json(), { status: "unreadable" });
});

Deno.test("a read label returns only candidates with the same vintage", async () => {
  const { call, calls } = setup({
    result: {
      status: "read",
      wine: { ...WINE, vintage: 2020 },
      price: null,
      photoPageUrl: null,
      labelBox: null,
    },
  });
  const r = await call();
  assertEquals(r.status, 200);
  const body = await r.json();
  assertEquals(body.status, "read");
  assertEquals(body.wine.vintage, 2020);
  assertEquals(body.price, null);
  assertEquals(body.candidates, [
    {
      wine_id: "w20",
      producer: "Domaine X",
      name: "Cuvee",
      vintage: 2020,
      color: "red",
      in_stock: 2,
    },
  ]);
  assertEquals(calls.rpc[1], ["find_wines", {
    p_query: "Domaine X Cuvee",
    p_vintage: 2020,
    p_limit: 3,
  }]);
});

Deno.test("a draft without a vintage keeps all candidates", async () => {
  const { call } = setup({
    result: {
      status: "read",
      wine: WINE,
      price: null,
      photoPageUrl: null,
      labelBox: null,
    },
  });
  const body = await (await call()).json();
  assertEquals(body.candidates.map((c: { wine_id: string }) => c.wine_id), [
    "w19",
    "w20",
  ]);
});

Deno.test("the response echoes an allowed Origin", async () => {
  const { call } = setup();
  const r = await call({ headers: { Origin: "http://localhost:5173" } });
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );
});

Deno.test("a non-POST method is 405 with a Finnish message and CORS", async () => {
  const { call } = setup();
  const r = await call({
    method: "GET",
    body: null,
    headers: { Origin: "http://localhost:5173" },
  });
  assertEquals(r.status, 405);
  assertEquals(await r.json(), {
    error: "Jokin meni vikaan. Yritä uudelleen.",
  });
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );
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

Deno.test("the counter is called before a reader 502", async () => {
  const { call, calls } = setup({ result: "throw" });
  const r = await call();
  assertEquals(r.status, 502);
  assertEquals(calls.rpc.map(([fn]) => fn), ["count_label_read"]);
  assertEquals(calls.read, 1);
});

Deno.test("the counter is not called for 401, 400 or 413", async () => {
  const inits: (RequestInit & { headers?: Record<string, string> })[] = [
    { headers: { Authorization: "Bearer nope" } },
    { headers: { "Content-Type": "text/plain" } },
    { body: new Uint8Array() },
    { headers: { "Content-Length": String(10 * 1024 * 1024 + 1) } },
  ];
  for (const init of inits) {
    const { call, calls } = setup();
    const r = await call(init);
    assert([400, 401, 413].includes(r.status), String(r.status));
    assertEquals(calls.rpc.length, 0, JSON.stringify(init.headers ?? {}));
    assertEquals(calls.read, 0);
  }
});

Deno.test("an unexpected counter failure is 502 and logs the database error code", async () => {
  const { call, calls } = setup({ countError: true });
  const cap = captureErrors();
  let r: Response;
  try {
    r = await call();
  } finally {
    cap.restore();
  }
  assertEquals(r.status, 502);
  assertEquals(calls.read, 0);
  assertEquals(cap.lines.length, 1);
  assert(cap.lines[0].includes("57014"), cap.lines[0]);
  assert(!cap.lines[0].includes("tok"), cap.lines[0]);
});

Deno.test("a find_wines failure still answers read with no candidates and logs the code", async () => {
  const { call } = setup({
    findError: true,
    result: {
      status: "read",
      wine: WINE,
      price: null,
      photoPageUrl: null,
      labelBox: null,
    },
  });
  const cap = captureErrors();
  let r: Response;
  try {
    r = await call();
  } finally {
    cap.restore();
  }
  assertEquals(r.status, 200);
  assertEquals((await r.json()).candidates, []);
  assertEquals(cap.lines.length, 1);
  assert(cap.lines[0].includes("42883"), cap.lines[0]);
});

Deno.test("a read label passes the photo page and the label box on", async () => {
  const { call } = setup({
    result: {
      status: "read",
      wine: WINE,
      price: null,
      photoPageUrl: "https://producer.example/wine",
      labelBox: { x: 0.2, y: 0.3, w: 0.5, h: 0.4 },
    },
  });
  const r = await call();
  assertEquals(r.status, 200);
  const body = await r.json();
  assertEquals(body.photo_page_url, "https://producer.example/wine");
  assertEquals(body.label_box, { x: 0.2, y: 0.3, w: 0.5, h: 0.4 });
});

const READ = {
  status: "read" as const,
  wine: { ...WINE, vintage: 2020 },
  price: null,
  photoPageUrl: null,
  labelBox: null,
};

Deno.test("a read label returns the exact match from scan_match, called with the read wine", async () => {
  const match = {
    wine_id: "w20",
    in_stock: 2,
    open_wish: true,
    last_drunk_at: "2026-11-01T18:00:00Z",
  };
  const { call, calls } = setup({ result: READ, match });
  const body = await (await call()).json();
  assertEquals(body.match, match);
  assertEquals(calls.rpc.map(([fn]) => fn), [
    "count_label_read",
    "find_wines",
    "scan_match",
  ]);
  assertEquals(calls.rpc[2], ["scan_match", { p_wine: READ.wine }]);
});

Deno.test("no exact match is match: null", async () => {
  const { call } = setup({ result: READ });
  assertEquals((await (await call()).json()).match, null);
});

Deno.test("a scan_match failure answers match: null and logs only the code", async () => {
  const { call } = setup({ result: READ, matchError: true });
  const cap = captureErrors();
  let r: Response;
  try {
    r = await call();
  } finally {
    cap.restore();
  }
  assertEquals(r.status, 200);
  const body = await r.json();
  assertEquals(body.match, null);
  assertEquals(body.status, "read");
  assertEquals(cap.lines.length, 1);
  assert(cap.lines[0].includes("42P01"), cap.lines[0]);
  assert(!cap.lines[0].includes("boom"), cap.lines[0]);
});
