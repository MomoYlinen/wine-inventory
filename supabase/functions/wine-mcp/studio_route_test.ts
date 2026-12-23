import { assertEquals } from "@std/assert";
import type { Env } from "./env.ts";
import { handleStudioPhoto } from "./studio_route.ts";

const env = { webOrigins: ["http://localhost:5173"] } as Env;
const WINE = "11111111-2222-3333-4444-555555555555";

function setup(o: { verified?: boolean; result?: "stored" | "none" } = {}) {
  const runs: unknown[][] = [];
  const kept: Promise<unknown>[] = [];
  const call = (body: unknown, init: RequestInit = {}) =>
    handleStudioPhoto(
      new Request("http://x/studio-photo", {
        method: "POST",
        headers: { Authorization: "Bearer tok", Origin: "http://localhost:5173" },
        body: typeof body === "string" ? body : JSON.stringify(body),
        ...init,
      }),
      env,
      {
        verify: () => Promise.resolve(o.verified === false ? null : "user-1"),
        run: (...a) => {
          runs.push(a);
          return Promise.resolve(o.result ?? "stored");
        },
        keepAlive: (p) => void kept.push(p),
      },
    );
  return { call, runs, kept };
}

Deno.test("runs the job for the wine and says whether a photo was stored", async () => {
  for (const [result, stored] of [["stored", true], ["none", false]] as const) {
    const { call, runs, kept } = setup({ result });
    const r = await call({ wine_id: WINE, page_url: "https://shop.example/w", replaces: "label.jpg" });
    assertEquals([r.status, await r.json()], [200, { stored }]);
    assertEquals(r.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173");
    assertEquals(runs, [["tok", WINE, { pageUrl: "https://shop.example/w", replaces: "label.jpg" }]]);
    assertEquals(kept.length, 1, "it goes on when the app is closed");
  }
});

Deno.test("a missing or unusable page only means there is none to start from", async () => {
  for (const page_url of [undefined, null, "http://shop.example/w", "https://10.0.0.1/", 5]) {
    const { call, runs } = setup();
    assertEquals((await call({ wine_id: WINE, page_url })).status, 200);
    assertEquals(runs, [["tok", WINE, { pageUrl: null, replaces: null }]]);
  }
});

Deno.test("signed-out callers and bad input start nothing", async () => {
  const out = setup({ verified: false });
  assertEquals((await out.call({ wine_id: WINE })).status, 401);
  const { call, runs } = setup();
  for (const body of ["", "not json", {}, { wine_id: "w1" }, [], { wine_id: WINE, x: "a".repeat(3000) }]) {
    assertEquals((await call(body)).status, 400, JSON.stringify(body).slice(0, 40));
  }
  assertEquals((await call(null, { method: "GET", body: null })).status, 405);
  assertEquals((await call(null, { method: "OPTIONS", body: null })).status, 204);
  assertEquals([...out.runs, ...runs], []);
});
