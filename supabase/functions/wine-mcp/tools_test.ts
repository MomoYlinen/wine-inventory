import { assertEquals } from "@std/assert";
import { runTool, type ToolCtx, tools } from "./tools.ts";
import { friendlyError } from "./errors.ts";
import type { Env } from "./env.ts";

const env: Env = {
  supabaseUrl: "http://kong:8000",
  publicSupabaseUrl: "https://x.supabase.co",
  anonKey: "anon",
  serviceRoleKey: "service",
  functionUrl: "https://x.supabase.co/functions/v1/wine-mcp",
  uploadPageUrl: "https://u.example/upload/",
  webOrigin: "https://u.example",
};

type Call = { fn: string; args: Record<string, unknown> };
type Res = { data: unknown; error: { message: string; details?: string } | null };
function fakeDb(respond: (fn: string, args: Record<string, unknown>) => Res) {
  const calls: Call[] = [];
  const uploads: string[] = [];
  const db = {
    calls,
    uploads,
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return Promise.resolve(respond(fn, args));
    },
    storage: {
      from: (_bucket: string) => ({
        upload: (key: string) => {
          uploads.push(key);
          return Promise.resolve({ data: { path: key }, error: null });
        },
        remove: () => Promise.resolve({ data: [], error: null }),
        createSignedUrl: (key: string) => Promise.resolve({ data: { signedUrl: `https://signed/${key}` }, error: null }),
      }),
    },
  };
  return db;
}

function ctxWith(
  respond: (fn: string, args: Record<string, unknown>) => Res,
  fetchFn: typeof fetch = () => Promise.reject(new Error("no network in tests")),
) {
  const db = fakeDb(respond);
  const admin = fakeDb((fn) =>
    fn === "consume_photo_upload_token"
      ? { data: [{ wine_id: "w1", member_id: "m1" }], error: null }
      : { data: null, error: null }
  );
  // deno-lint-ignore no-explicit-any
  const ctx = { db, admin, env, fetchFn } as any as ToolCtx;
  return { ctx, db, admin };
}

const tool = (name: string) => tools.find((t) => t.name === name)!;
const ok = (data: unknown) => () => ({ data, error: null });

Deno.test("there are exactly the 12 tools from the spec", () => {
  assertEquals(tools.map((t) => t.name).sort(), [
    "add_bottles", "adjust_stock", "drink_bottle", "find_wines", "get_photo_upload_link", "get_wine",
    "list_inventory", "merge_wines", "review_wine", "set_photo_from_url", "undo_last", "update_wine",
  ]);
});

Deno.test("drink_bottle maps to the RPC with p_ arguments", async () => {
  const { ctx, db } = ctxWith(ok({ event_id: "e1", in_stock: 1 }));
  await runTool(ctx, tool("drink_bottle"), { wine_id: "w1", rating: 5 });
  assertEquals(db.calls[0], { fn: "drink_bottle", args: { p_wine_id: "w1", p_rating: 5 } });
});

Deno.test("rating 6 is rejected before reaching the database", async () => {
  const { ctx, db } = ctxWith(ok({}));
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1", rating: 6 });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
});

Deno.test("quantity 0 is rejected before reaching the database", async () => {
  const { ctx, db } = ctxWith(ok({}));
  const r = await runTool(ctx, tool("add_bottles"), { wine_id: "w1", quantity: 0 });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
});

Deno.test("database error codes become friendly text", async () => {
  const { ctx } = ctxWith(() => ({ data: null, error: { message: "out_of_stock" } }));
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1" });
  assertEquals(r.isError, true);
  assertEquals(r.content[0], { type: "text", text: friendlyError("out_of_stock") });
});

Deno.test("get_photo_upload_link builds the upload page URL", async () => {
  const { ctx } = ctxWith(ok("abc"));
  const r = await runTool(ctx, tool("get_photo_upload_link"), { wine_id: "w1" });
  assertEquals((r.structuredContent as { url: string }).url, "https://u.example/upload/?t=abc");
});

Deno.test("set_photo_from_url saves the page's photo and shows it", async () => {
  const png = new Uint8Array(2048);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const fetchFn = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://shop.example/w") {
      return Promise.resolve(new Response('<meta property="og:image" content="https://cdn.example/b.png">', {
        headers: { "content-type": "text/html" },
      }));
    }
    if (url === "https://cdn.example/b.png") {
      return Promise.resolve(new Response(png, { headers: { "content-type": "image/png" } }));
    }
    return Promise.resolve(new Response("x", { status: 404 }));
  }) as typeof fetch;
  const { ctx, admin } = ctxWith(ok("tok"), fetchFn);
  const r = await runTool(ctx, tool("set_photo_from_url"), { wine_id: "w1", url: "https://shop.example/w" });
  assertEquals(r.isError, undefined);
  const images = r.content.filter((c) => c.type === "image");
  assertEquals(images.length, 1);
  assertEquals((images[0] as { mimeType: string }).mimeType, "image/png");
  assertEquals(admin.calls.map((c) => c.fn), ["consume_photo_upload_token", "set_label_photo"]);
  assertEquals(admin.uploads, ["w1.png"]);
});

Deno.test("set_photo_from_url refuses local addresses and stores nothing", async () => {
  const { ctx, admin } = ctxWith(ok("tok"));
  const r = await runTool(ctx, tool("set_photo_from_url"), { wine_id: "w1", url: "http://127.0.0.1/" });
  assertEquals(r.isError, true);
  assertEquals((r.content[0] as { text: string }).text.startsWith(friendlyError("url_not_allowed")), true);
  assertEquals(admin.calls.length, 0);
  assertEquals(admin.uploads.length, 0);
});

Deno.test("update_wine rejects a grapes value that isn't a list, before the database", async () => {
  const { ctx, db } = ctxWith(ok({ changed: [] }));
  const r = await runTool(ctx, tool("update_wine"), { wine_id: "w1", changes: { grapes: "Merlot 80%" } });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
});

Deno.test("update_wine names an unknown field", async () => {
  const { ctx, db } = ctxWith(ok({ changed: [] }));
  const r = await runTool(ctx, tool("update_wine"), { wine_id: "w1", changes: { location: "rack 2" } });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
  assertEquals((r.content[0] as { text: string }).text.includes("location"), true);
});

Deno.test("database error details (the field name) reach the assistant", async () => {
  const { ctx } = ctxWith(() => ({ data: null, error: { message: "unknown_field", details: "colour" } }));
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1" });
  assertEquals((r.content[0] as { text: string }).text.includes("colour"), true);
});

Deno.test("an AVIF photo is saved but sent as a link, not inline", async () => {
  const avif = new Uint8Array(64);
  avif.set([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
  const fetchFn = (() =>
    Promise.resolve(new Response(avif, { headers: { "content-type": "image/avif" } }))) as typeof fetch;
  const { ctx, admin } = ctxWith(ok("tok"), fetchFn);
  const r = await runTool(ctx, tool("set_photo_from_url"), { wine_id: "w1", url: "https://cdn.example/b.avif" });
  assertEquals(r.isError, undefined);
  assertEquals(r.content.filter((c) => c.type === "image").length, 0);
  assertEquals(r.content.some((c) => c.type === "text" && c.text.includes("https://signed/")), true);
  assertEquals(admin.uploads, ["w1.avif"]);
});

const WINE = {
  wine: { id: "w1", producer: "Château Laroque", name: "", vintage: 2019, color: "red", label_photo_path: null },
  in_stock: 1,
  events: [{ type: "consume", qty_delta: -1, by: "Momo" }],
  reviews: [{ by: "Momo", rating: 4, note: "great with lamb" }],
  edits: [],
};

Deno.test("drink_bottle sends the wine card data for the view, not to the model", async () => {
  const { ctx } = ctxWith((fn) => fn === "get_wine" ? { data: WINE, error: null } : { data: { event_id: "e1", in_stock: 1 }, error: null });
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1", rating: 4 });
  const card = (r.structuredContent as { card?: { wine: { producer: string }; action: string } }).card;
  assertEquals(card?.wine.producer, "Château Laroque");
  assertEquals(card?.action, "drink_bottle");
  assertEquals((r.content[0] as { text: string }).text.includes("Laroque"), false);
});

Deno.test("possible duplicates show the candidates and fetch no wine", async () => {
  const { ctx, db } = ctxWith(ok({ status: "possible_duplicates", candidates: [{ wine_id: "w1", producer: "Château Laroque" }] }));
  const r = await runTool(ctx, tool("add_bottles"), { quantity: 1, wine: { producer: "Chateau Laroque", color: "red" } });
  const card = (r.structuredContent as { card?: { candidates?: unknown[]; wine?: unknown } }).card;
  assertEquals(card?.candidates?.length, 1);
  assertEquals(card?.wine, undefined);
  assertEquals(db.calls.map((c) => c.fn), ["add_bottles"]);
});

Deno.test("a failing card lookup never fails the tool", async () => {
  const { ctx } = ctxWith((fn) => fn === "get_wine" ? { data: null, error: { message: "boom" } } : { data: { event_id: "e1", in_stock: 1 }, error: null });
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1" });
  assertEquals(r.isError, undefined);
});

function captureLogs(fn: () => Promise<void>) {
  const lines: string[] = [];
  const warn = console.warn, info = console.info;
  console.warn = (...a: unknown[]) => lines.push(String(a[0]));
  console.info = (...a: unknown[]) => lines.push(String(a[0]));
  return fn().finally(() => { console.warn = warn; console.info = info; }).then(() => lines);
}

Deno.test("a failed photo is logged with its reason and site, and the reason reaches the assistant", async () => {
  const fetchFn = (() => Promise.resolve(new Response("no", { status: 403 }))) as typeof fetch;
  const { ctx } = ctxWith(ok("tok"), fetchFn);
  let text = "";
  const lines = await captureLogs(async () => {
    const r = await runTool(ctx, tool("set_photo_from_url"), { wine_id: "w1", url: "https://shop.example/wine?id=7" });
    text = (r.content[0] as { text: string }).text;
  });
  assertEquals(text.includes("403"), true, text);
  const log = lines.map((l) => JSON.parse(l)).find((l) => l.event === "photo_fetch_failed");
  assertEquals(log?.code, "fetch_failed");
  assertEquals(log?.host, "shop.example");
  assertEquals(String(log?.detail).includes("403"), true);
  assertEquals(JSON.stringify(log).includes("tok"), false, "no tokens in logs");
});

Deno.test("a saved photo is logged with its site", async () => {
  const png = new Uint8Array(64);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const fetchFn = (() => Promise.resolve(new Response(png, { headers: { "content-type": "image/png" } }))) as typeof fetch;
  const { ctx } = ctxWith(ok("tok"), fetchFn);
  const lines = await captureLogs(async () => {
    await runTool(ctx, tool("set_photo_from_url"), { wine_id: "w1", url: "https://cdn.example/b.png" });
  });
  const log = lines.map((l) => JSON.parse(l)).find((l) => l.event === "photo_fetch_ok");
  assertEquals(log?.host, "cdn.example");
});
