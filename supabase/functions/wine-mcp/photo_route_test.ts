import { assertEquals } from "@std/assert";
import { handlePhotoFromUrl } from "./photo_route.ts";
import type { Env } from "./env.ts";
import type { Db } from "./tools.ts";

const env = {
  webOrigins: ["http://localhost:8080", "http://localhost:5173"],
} as Env;
const WINE = "11111111-2222-3333-4444-555555555555";
const FAILED = { error: "Kuvaa ei voitu hakea." };

interface Opts {
  verified?: boolean;
  limit?: boolean;
  tokenError?: boolean;
  fetch?: "ok" | "throw" | "hang";
  storeError?: boolean;
  /** The picture can't become a studio photo. */
  noStudio?: boolean;
  hasPhoto?: boolean;
  timeoutMs?: number;
}
function setup(o: Opts = {}) {
  const calls = {
    rpc: [] as string[],
    adminRpc: [] as string[],
    fetched: [] as string[],
    limits: [] as unknown[],
    stored: [] as unknown[][],
  };
  const db = {
    rpc(fn: string) {
      calls.rpc.push(fn);
      if (fn === "count_photo_fetch") {
        return Promise.resolve(
          o.limit
            ? { data: null, error: { message: "fetch_limit", code: "P0001" } }
            : { data: 1, error: null },
        );
      }
      if (fn === "create_photo_upload_token") {
        return Promise.resolve(
          o.tokenError
            ? {
              data: null,
              error: { message: "wine_not_found", code: "P0001" },
            }
            : { data: "tok", error: null },
        );
      }
      return Promise.resolve({ data: null, error: null });
    },
  } as unknown as Db;
  const admin = {
    rpc(fn: string) {
      calls.adminRpc.push(fn);
      return Promise.resolve({
        data: [{ wine_id: WINE, member_id: "m1" }],
        error: null,
      });
    },
  } as unknown as Db;
  const deps = {
    verify: (t: string) =>
      Promise.resolve(o.verified === false ? null : t ? "user-1" : null),
    dbFor: () => db,
    admin,
    fetchFn: fetch,
    timeoutMs: o.timeoutMs,
    fetchPhoto: (url: string, _f: unknown, maxBytes?: number) => {
      calls.fetched.push(url);
      calls.limits.push(maxBytes);
      if (o.fetch === "throw") return Promise.reject(new Error("fetch_failed"));
      if (o.fetch === "hang") return new Promise<never>(() => {});
      return Promise.resolve({
        bytes: new Uint8Array([1, 2, 3]),
        contentType: "image/jpeg",
      });
    },
    studio: () =>
      Promise.resolve(
        o.noStudio ? { error: "not_plain" } : { webp: new Uint8Array([7]), preview: new Uint8Array([8]) },
      ),
    store: (...args: unknown[]) => {
      calls.stored.push(args);
      return o.storeError
        ? Promise.reject(new Error("boom"))
        : Promise.resolve(!o.hasPhoto);
    },
  };
  const call = (
    body: unknown = { wine_id: WINE, url: "https://producer.example/wine" },
    init: RequestInit & { headers?: Record<string, string> } = {},
  ) =>
    handlePhotoFromUrl(
      new Request("http://x/photo-from-url", {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
        ...init,
        headers: {
          Authorization: "Bearer tok",
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          ...init.headers,
        },
      }),
      env,
      // deno-lint-ignore no-explicit-any
      deps as any,
    );
  return { call, calls };
}

Deno.test("OPTIONS is 204 with CORS", async () => {
  const { call } = setup();
  const r = await call(null, { method: "OPTIONS", body: null });
  assertEquals(r.status, 204);
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );
});

Deno.test("no valid bearer is 401 in Finnish, and nothing is fetched", async () => {
  const { call, calls } = setup({ verified: false });
  const r = await call();
  assertEquals(r.status, 401);
  assertEquals(await r.json(), {
    error: "Kirjautuminen on vanhentunut. Kirjaudu uudelleen.",
  });
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );
  assertEquals(calls.rpc, []);
  assertEquals(calls.fetched, []);
});

Deno.test("bad input is 400 and nothing is counted or fetched", async () => {
  for (
    const body of [
      "not json",
      { wine_id: "nope", url: "https://producer.example/wine" },
      { wine_id: WINE, url: "http://producer.example/wine" },
      { wine_id: WINE, url: "https://user:pw@producer.example/" },
      { wine_id: WINE, url: "https://localhost/x" },
      { wine_id: WINE },
      [],
    ]
  ) {
    const { call, calls } = setup();
    const r = await call(body);
    assertEquals(r.status, 400, JSON.stringify(body));
    assertEquals(await r.json(), FAILED);
    assertEquals(calls.rpc, []);
    assertEquals(calls.fetched, []);
  }
});

Deno.test("a body over 2 kB is 400", async () => {
  const { call, calls } = setup();
  const r = await call({
    wine_id: WINE,
    url: "https://producer.example/" + "a".repeat(3000),
  });
  assertEquals(r.status, 400);
  assertEquals(calls.fetched, []);
});

Deno.test("the daily limit is 429 and nothing is fetched", async () => {
  const { call, calls } = setup({ limit: true });
  const r = await call();
  assertEquals(r.status, 429);
  assertEquals(await r.json(), FAILED);
  assertEquals(calls.rpc, ["count_photo_fetch"]);
  assertEquals(calls.fetched, []);
});

Deno.test("an unknown wine is 400 and nothing is fetched", async () => {
  const { call, calls } = setup({ tokenError: true });
  const r = await call();
  assertEquals(r.status, 400);
  assertEquals(calls.fetched, []);
});

Deno.test("a picture that can't get the studio look is 502, so the app uses its own", async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { call, calls } = setup({ noStudio: true });
    assertEquals((await call()).status, 502);
    assertEquals(calls.stored, []);
  } finally {
    console.error = orig;
  }
});

Deno.test("success fetches once and stores the studio photo as a web photo", async () => {
  const { call, calls } = setup();
  const r = await call();
  assertEquals(r.status, 200);
  assertEquals(await r.json(), { ok: true });
  assertEquals(calls.rpc, ["count_photo_fetch", "create_photo_upload_token"]);
  assertEquals(calls.fetched, ["https://producer.example/wine"]);
  assertEquals(calls.adminRpc, ["consume_photo_upload_token"]);
  assertEquals(calls.stored.length, 1);
  assertEquals(calls.stored[0].slice(1), [
    WINE,
    "m1",
    new Uint8Array([7]),
    "image/webp",
    "web",
  ]);
});

Deno.test("a failed fetch is 502, logged in one line, and not retried", async () => {
  const lines: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    const { call, calls } = setup({ fetch: "throw" });
    const r = await call();
    assertEquals(r.status, 502);
    assertEquals(await r.json(), FAILED);
    assertEquals(calls.fetched.length, 1);
    assertEquals(calls.stored, []);
    assertEquals(lines.length, 1);
    assertEquals(
      lines[0].includes("producer.example"),
      false,
      "the URL is not logged",
    );
  } finally {
    console.error = orig;
  }
});

Deno.test("a fetch that never answers is given up after the time limit", async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { call, calls } = setup({ fetch: "hang", timeoutMs: 20 });
    const r = await call();
    assertEquals(r.status, 502);
    assertEquals(await r.json(), FAILED);
    assertEquals(calls.stored, []);
  } finally {
    console.error = orig;
  }
});

Deno.test("a storage failure is 502", async () => {
  const orig = console.error;
  console.error = () => {};
  try {
    const { call } = setup({ storeError: true });
    const r = await call();
    assertEquals(r.status, 502);
  } finally {
    console.error = orig;
  }
});

Deno.test("GET is 405 in Finnish", async () => {
  const { call } = setup();
  const r = await call(null, { method: "GET", body: null });
  assertEquals(r.status, 405);
  assertEquals(await r.json(), {
    error: "Jokin meni vikaan. Yritä uudelleen.",
  });
});

Deno.test("web photos are fetched with a 3 MB limit", async () => {
  const { call, calls } = setup();
  await call();
  assertEquals(calls.limits, [3 * 1024 * 1024]);
});

Deno.test("a wine that got a photo meanwhile keeps it, and the answer is still ok", async () => {
  const { call, calls } = setup({ hasPhoto: true });
  const r = await call();
  assertEquals(r.status, 200);
  assertEquals(await r.json(), { ok: true });
  assertEquals(calls.stored.length, 1);
});
