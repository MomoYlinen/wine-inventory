import { assert, assertEquals } from "@std/assert";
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
  webOrigins: ["https://u.example"],
};

type Call = { fn: string; args: Record<string, unknown> };
type Res = {
  data: unknown;
  error: { message: string; details?: string } | null;
};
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
        createSignedUrl: (key: string) =>
          Promise.resolve({
            data: { signedUrl: `https://signed/${key}` },
            error: null,
          }),
      }),
    },
  };
  return db;
}

function ctxWith(
  respond: (fn: string, args: Record<string, unknown>) => Res,
  fetchFn: typeof fetch = () =>
    Promise.reject(new Error("no network in tests")),
) {
  const db = fakeDb(respond);
  const admin = fakeDb((fn) =>
    fn === "consume_photo_upload_token"
      ? { data: [{ wine_id: "w1", member_id: "m1" }], error: null }
      : { data: null, error: null }
  );
  const searched: string[] = [];
  const ctx = {
    db,
    admin,
    env,
    fetchFn,
    studio: () => Promise.resolve({ error: "not_plain" }),
    findPhoto: (id: string) => {
      searched.push(id);
      return Promise.resolve(true);
    },
    // deno-lint-ignore no-explicit-any
  } as any as ToolCtx;
  return { ctx, db, admin, searched };
}

const tool = (name: string) => tools.find((t) => t.name === name)!;
const ok = (data: unknown) => () => ({ data, error: null });

Deno.test("there are exactly the 18 tools from the spec", () => {
  assertEquals(tools.map((t) => t.name).sort(), [
    "add_bottles",
    "add_to_wishlist",
    "adjust_stock",
    "drink_bottle",
    "find_wines",
    "get_photo_upload_link",
    "get_wine",
    "list_drunk",
    "list_inventory",
    "list_wishlist",
    "log_tasting",
    "merge_wines",
    "remove_from_wishlist",
    "remove_tasting",
    "review_wine",
    "set_photo_from_url",
    "undo_last",
    "update_wine",
  ]);
});

Deno.test("drink_bottle maps to the RPC with p_ arguments", async () => {
  const { ctx, db } = ctxWith(ok({ event_id: "e1", in_stock: 1 }));
  await runTool(ctx, tool("drink_bottle"), { wine_id: "w1", rating: 5 });
  assertEquals(db.calls[0], {
    fn: "drink_bottle",
    args: { p_wine_id: "w1", p_rating: 5 },
  });
});

Deno.test("rating 6 is rejected before reaching the database", async () => {
  const { ctx, db } = ctxWith(ok({}));
  const r = await runTool(ctx, tool("drink_bottle"), {
    wine_id: "w1",
    rating: 6,
  });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
});

Deno.test("quantity 0 is rejected before reaching the database", async () => {
  const { ctx, db } = ctxWith(ok({}));
  const r = await runTool(ctx, tool("add_bottles"), {
    wine_id: "w1",
    quantity: 0,
  });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
});

Deno.test("database error codes become friendly text", async () => {
  const { ctx } = ctxWith(() => ({
    data: null,
    error: { message: "out_of_stock" },
  }));
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1" });
  assertEquals(r.isError, true);
  assertEquals(r.content[0], {
    type: "text",
    text: friendlyError("out_of_stock"),
  });
});

Deno.test("get_photo_upload_link builds the upload page URL", async () => {
  const { ctx } = ctxWith(ok("abc"));
  const r = await runTool(ctx, tool("get_photo_upload_link"), {
    wine_id: "w1",
  });
  assertEquals(
    (r.structuredContent as { url: string }).url,
    "https://u.example/upload/?t=abc",
  );
});

Deno.test("a new wine starts the search for its studio photo; the answer says so", async () => {
  const wine = { producer: "P", color: "red" };
  const cases: [string, Record<string, unknown>, Record<string, unknown>][] = [
    ["add_bottles", { quantity: 1, wine }, { status: "created", wine_id: "w9" }],
    ["add_to_wishlist", { wine }, { wine_id: "w9", created_wine: true }],
    ["log_tasting", { wine }, { wine_id: "w9", created_wine: true }],
  ];
  for (const [name, input, answer] of cases) {
    const { ctx, searched } = ctxWith(ok(answer));
    const r = await runTool(ctx, tool(name), input);
    assertEquals(searched, ["w9"], name);
    assertEquals((r.structuredContent as { studio_photo?: string }).studio_photo, "searching", name);
  }
});

Deno.test("no search for a known wine, a possible duplicate, or when the server can't search", async () => {
  for (const answer of [{ status: "added", wine_id: "w1" }, { status: "possible_duplicates", candidates: [] }]) {
    const { ctx, searched } = ctxWith(ok(answer));
    await runTool(ctx, tool("add_bottles"), { quantity: 1, wine_id: "w1" });
    assertEquals(searched, []);
  }
  const known = ctxWith(ok({ wine_id: "w1", created_wine: false }));
  await runTool(known.ctx, tool("add_to_wishlist"), { wine_id: "w1" });
  assertEquals(known.searched, []);
  const off = ctxWith(ok({ status: "created", wine_id: "w9" }));
  off.ctx.findPhoto = () => Promise.resolve(false);
  const r = await runTool(off.ctx, tool("add_bottles"), { quantity: 1, wine: { producer: "P", color: "red" } });
  assertEquals("studio_photo" in r.structuredContent!, false);
});

Deno.test("set_photo_from_url stores the studio photo and shows it", async () => {
  const jpeg = new Uint8Array(64);
  jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  const fetchFn = (() =>
    Promise.resolve(new Response(jpeg, { headers: { "content-type": "image/jpeg" } }))) as typeof fetch;
  const { ctx, admin } = ctxWith(ok("tok"), fetchFn);
  ctx.studio = () => Promise.resolve({ webp: new Uint8Array([1, 2, 3]), preview: new Uint8Array([9]) });
  const r = await runTool(ctx, tool("set_photo_from_url"), { wine_id: "w1", url: "https://shop.example/b.jpg" });
  assert(/^w1-\d+\.webp$/.test(admin.uploads[0]), admin.uploads[0]);
  assertEquals(r.content.filter((c) => c.type === "image"), [{ type: "image", data: "AQID", mimeType: "image/webp" }]);
  assertEquals((r.structuredContent as { studio?: boolean }).studio, true);
});

Deno.test("set_photo_from_url saves a photo it can't cut out as it is, and says so", async () => {
  const png = new Uint8Array(2048);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const fetchFn = ((input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://shop.example/w") {
      return Promise.resolve(
        new Response(
          '<meta property="og:image" content="https://cdn.example/b.png">',
          {
            headers: { "content-type": "text/html" },
          },
        ),
      );
    }
    if (url === "https://cdn.example/b.png") {
      return Promise.resolve(
        new Response(png, { headers: { "content-type": "image/png" } }),
      );
    }
    return Promise.resolve(new Response("x", { status: 404 }));
  }) as typeof fetch;
  const { ctx, admin } = ctxWith(ok("tok"), fetchFn);
  const r = await runTool(ctx, tool("set_photo_from_url"), {
    wine_id: "w1",
    url: "https://shop.example/w",
  });
  assertEquals(r.isError, undefined);
  const images = r.content.filter((c) => c.type === "image");
  assertEquals(images.length, 1);
  assertEquals((images[0] as { mimeType: string }).mimeType, "image/png");
  assertEquals(admin.calls.map((c) => c.fn), [
    "consume_photo_upload_token",
    "set_label_photo",
  ]);
  // a new file per upload (never overwritten), stored as a web photo
  assertEquals(admin.uploads.length, 1);
  assert(/^w1-\d+\.png$/.test(admin.uploads[0]), admin.uploads[0]);
  const set = admin.calls.find((c) => c.fn === "set_label_photo")!;
  assertEquals(set.args?.p_kind, "web");
  assertEquals(set.args?.p_path, admin.uploads[0]);
  const json = r.structuredContent as { studio?: boolean; not_cut_out?: string };
  assertEquals([json.studio, json.not_cut_out], [false, "not_plain"]);
});

Deno.test("set_photo_from_url refuses local addresses and stores nothing", async () => {
  const { ctx, admin } = ctxWith(ok("tok"));
  const r = await runTool(ctx, tool("set_photo_from_url"), {
    wine_id: "w1",
    url: "http://127.0.0.1/",
  });
  assertEquals(r.isError, true);
  assertEquals(r.content[0], {
    type: "text",
    text: friendlyError("url_not_allowed"),
  });
  assertEquals(admin.calls.length, 0);
  assertEquals(admin.uploads.length, 0);
});

Deno.test("update_wine rejects a grapes value that isn't a list, before the database", async () => {
  const { ctx, db } = ctxWith(ok({ changed: [] }));
  const r = await runTool(ctx, tool("update_wine"), {
    wine_id: "w1",
    changes: { grapes: "Merlot 80%" },
  });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
});

Deno.test("update_wine rejects an unknown price source, before the database", async () => {
  const { ctx, db } = ctxWith(ok({ changed: [] }));
  const r = await runTool(ctx, tool("update_wine"), {
    wine_id: "w1",
    changes: { ref_price_source: "vivino" },
  });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
});

Deno.test("update_wine passes the price's vintage on, and rejects one that is no year", async () => {
  const { ctx, db } = ctxWith(ok({ changed: ["ref_price_vintage"] }));
  const changes = { ref_price: 27.9, ref_price_source: "alko", ref_price_vintage: 2022 };
  await runTool(ctx, tool("update_wine"), { wine_id: "w1", changes });
  assertEquals(db.calls[0].args.p_changes, changes);
  for (const bad of [22, 2022.5, "2022"]) {
    const r = await runTool(ctx, tool("update_wine"), {
      wine_id: "w1",
      changes: { ref_price_vintage: bad },
    });
    assertEquals(r.isError, true);
  }
  assertEquals(db.calls.length, 1);
});

Deno.test("update_wine accepts a known price source and reaches the database", async () => {
  const { ctx, db } = ctxWith(ok({ changed: ["ref_price_source"] }));
  const r = await runTool(ctx, tool("update_wine"), {
    wine_id: "w1",
    changes: { ref_price_source: "alko" },
  });
  assertEquals(r.isError ?? false, false);
  assertEquals(db.calls.length, 1);
  assertEquals(db.calls[0].fn, "update_wine");
  assertEquals(
    (db.calls[0].args.p_changes as Record<string, unknown>).ref_price_source,
    "alko",
  );
});

Deno.test("update_wine names an unknown field", async () => {
  const { ctx, db } = ctxWith(ok({ changed: [] }));
  const r = await runTool(ctx, tool("update_wine"), {
    wine_id: "w1",
    changes: { location: "rack 2" },
  });
  assertEquals(r.isError, true);
  assertEquals(db.calls.length, 0);
  assertEquals(
    (r.content[0] as { text: string }).text.includes("location"),
    true,
  );
});

Deno.test("database error details (the field name) reach the assistant", async () => {
  const { ctx } = ctxWith(() => ({
    data: null,
    error: { message: "unknown_field", details: "colour" },
  }));
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1" });
  assertEquals(
    (r.content[0] as { text: string }).text.includes("colour"),
    true,
  );
});

Deno.test("an AVIF photo is saved but sent as a link, not inline", async () => {
  const avif = new Uint8Array(64);
  avif.set([0, 0, 0, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
  const fetchFn = (() =>
    Promise.resolve(
      new Response(avif, { headers: { "content-type": "image/avif" } }),
    )) as typeof fetch;
  const { ctx, admin } = ctxWith(ok("tok"), fetchFn);
  const r = await runTool(ctx, tool("set_photo_from_url"), {
    wine_id: "w1",
    url: "https://cdn.example/b.avif",
  });
  assertEquals(r.isError, undefined);
  assertEquals(r.content.filter((c) => c.type === "image").length, 0);
  assertEquals(
    r.content.some((c) =>
      c.type === "text" && c.text.includes("https://signed/")
    ),
    true,
  );
  assertEquals(admin.uploads.length, 1);
  assert(/^w1-\d+\.avif$/.test(admin.uploads[0]), admin.uploads[0]);
});

const WINE = {
  wine: {
    id: "w1",
    producer: "Château Laroque",
    name: "",
    vintage: 2019,
    color: "red",
    label_photo_path: null,
  },
  in_stock: 1,
  events: [{ type: "consume", qty_delta: -1, by: "Momo" }],
  reviews: [{ by: "Momo", rating: 4, note: "great with lamb" }],
  edits: [],
};

Deno.test("drink_bottle sends the wine card data for the view, not to the model", async () => {
  const { ctx } = ctxWith((fn) =>
    fn === "get_wine"
      ? { data: WINE, error: null }
      : { data: { event_id: "e1", in_stock: 1 }, error: null }
  );
  const r = await runTool(ctx, tool("drink_bottle"), {
    wine_id: "w1",
    rating: 4,
  });
  const card = (r.structuredContent as {
    card?: { wine: { producer: string }; action: string };
  }).card;
  assertEquals(card?.wine.producer, "Château Laroque");
  assertEquals(card?.action, "drink_bottle");
  assertEquals(
    (r.content[0] as { text: string }).text.includes("Laroque"),
    false,
  );
});

Deno.test("possible duplicates show the candidates and fetch no wine", async () => {
  const { ctx, db } = ctxWith(
    ok({
      status: "possible_duplicates",
      candidates: [{ wine_id: "w1", producer: "Château Laroque" }],
    }),
  );
  const r = await runTool(ctx, tool("add_bottles"), {
    quantity: 1,
    wine: { producer: "Chateau Laroque", color: "red" },
  });
  const card = (r.structuredContent as {
    card?: { candidates?: unknown[]; wine?: unknown };
  }).card;
  assertEquals(card?.candidates?.length, 1);
  assertEquals(card?.wine, undefined);
  assertEquals(db.calls.map((c) => c.fn), ["add_bottles"]);
});

Deno.test("a failing card lookup never fails the tool", async () => {
  const { ctx } = ctxWith((fn) =>
    fn === "get_wine"
      ? { data: null, error: { message: "boom" } }
      : { data: { event_id: "e1", in_stock: 1 }, error: null }
  );
  const r = await runTool(ctx, tool("drink_bottle"), { wine_id: "w1" });
  assertEquals(r.isError, undefined);
});

Deno.test("add_to_wishlist saves a wish for a wine id", async () => {
  const { ctx, db } = ctxWith(
    ok({ wine_id: "w1", wish_id: "s1", created_wine: false }),
  );
  const r = await runTool(ctx, tool("add_to_wishlist"), { wine_id: "w1" });
  assert(!r.isError);
  assertEquals(db.calls, [{
    fn: "save_scan",
    args: { p_kind: "wish", p_wine_id: "w1" },
  }]);
});

Deno.test("add_to_wishlist with a new wine and a note passes the note to save_scan", async () => {
  const { ctx, db } = ctxWith(
    ok({ wine_id: "w2", wish_id: "s2", created_wine: true }),
  );
  const wine = { producer: "Domaine X", color: "red" };
  const r = await runTool(ctx, tool("add_to_wishlist"), {
    wine,
    note: "for Christmas",
  });
  assert(!r.isError);
  assertEquals(db.calls, [
    {
      fn: "save_scan",
      args: { p_kind: "wish", p_wine: wine, p_note: "for Christmas" },
    },
  ]);
  assertEquals(r.structuredContent?.wish_id, "s2");
});

Deno.test("wishlist and tasting tools need exactly one of wine_id and wine", async () => {
  for (const name of ["add_to_wishlist", "log_tasting"]) {
    for (
      const input of [
        {},
        { wine_id: "w1", wine: { producer: "X", color: "red" } },
      ]
    ) {
      const { ctx, db } = ctxWith(ok({}));
      const r = await runTool(ctx, tool(name), input);
      assert(r.isError, name);
      assert(
        r.content[0].type === "text" &&
          r.content[0].text.startsWith("Invalid input"),
        name,
      );
      assertEquals(db.calls.length, 0);
    }
  }
});

Deno.test("list_wishlist calls list_wishes", async () => {
  const { ctx, db } = ctxWith(ok([{ wish_id: "s1" }]));
  const r = await runTool(ctx, tool("list_wishlist"), {});
  assertEquals(db.calls, [{ fn: "list_wishes", args: {} }]);
  assertEquals(r.structuredContent, { wishes: [{ wish_id: "s1" }] });
});

Deno.test("remove_from_wishlist finds the open wish of the wine and removes it", async () => {
  const { ctx, db } = ctxWith((fn) =>
    fn === "list_wishes"
      ? {
        data: [{ wish_id: "s0", wine_id: "w9" }, {
          wish_id: "s1",
          wine_id: "w1",
        }],
        error: null,
      }
      : { data: { wish_id: "s1", wine_id: "w1" }, error: null }
  );
  const r = await runTool(ctx, tool("remove_from_wishlist"), { wine_id: "w1" });
  assert(!r.isError);
  assertEquals(db.calls.map((c) => c.fn), ["list_wishes", "remove_wish"]);
  assertEquals(db.calls[1].args, { p_wish_id: "s1" });
});

Deno.test("remove_from_wishlist without an open wish says wish_not_found", async () => {
  const { ctx, db } = ctxWith(ok([{ wish_id: "s0", wine_id: "w9" }]));
  const r = await runTool(ctx, tool("remove_from_wishlist"), { wine_id: "w1" });
  assert(r.isError);
  assertEquals(r.content[0], {
    type: "text",
    text: friendlyError("wish_not_found"),
  });
  assertEquals(db.calls.map((c) => c.fn), ["list_wishes"]);
});

Deno.test("log_tasting saves a tasting and leaves the stock alone", async () => {
  const { ctx, db } = ctxWith(
    ok({ wine_id: "w1", tasting_id: "t1", created_wine: false }),
  );
  const r = await runTool(ctx, tool("log_tasting"), { wine_id: "w1" });
  assert(!r.isError);
  assertEquals(db.calls, [{
    fn: "save_scan",
    args: { p_kind: "tasting", p_wine_id: "w1" },
  }]);
  assertEquals(r.structuredContent?.tasting_id, "t1");
});

Deno.test("log_tasting passes the note to save_scan", async () => {
  const { ctx, db } = ctxWith(
    ok({ wine_id: "w1", tasting_id: "t1", created_wine: false }),
  );
  await runTool(ctx, tool("log_tasting"), {
    wine_id: "w1",
    note: "at Chez Louis",
  });
  assertEquals(db.calls, [
    {
      fn: "save_scan",
      args: { p_kind: "tasting", p_wine_id: "w1", p_note: "at Chez Louis" },
    },
  ]);
});

Deno.test("list_drunk passes the limit", async () => {
  const { ctx, db } = ctxWith(ok([{ id: "e1" }]));
  const r = await runTool(ctx, tool("list_drunk"), { limit: 5 });
  assertEquals(db.calls, [{ fn: "list_drunk", args: { p_limit: 5 } }]);
  assertEquals(r.structuredContent, { drunk: [{ id: "e1" }] });
});

Deno.test("remove_tasting calls undo_tasting", async () => {
  const id = "0b7e6a0e-6b43-4a47-8d0e-3f1c2d4e5a6b";
  const { ctx, db } = ctxWith(ok({ tasting_id: id, wine_id: "w1" }));
  const r = await runTool(ctx, tool("remove_tasting"), { tasting_id: id });
  assert(!r.isError);
  assertEquals(db.calls, [{ fn: "undo_tasting", args: { p_tasting_id: id } }]);
});

Deno.test("remove_tasting refuses an id that is not a uuid before touching the database", async () => {
  const { ctx, db } = ctxWith(ok({}));
  const r = await runTool(ctx, tool("remove_tasting"), { tasting_id: "t1" });
  assert(r.isError);
  assertEquals(db.calls, []);
});

Deno.test("add_to_wishlist passes created_wish through unchanged", async () => {
  const { ctx } = ctxWith(
    ok({
      wine_id: "w1",
      wish_id: "s1",
      created_wine: false,
      created_wish: false,
    }),
  );
  const r = await runTool(ctx, tool("add_to_wishlist"), { wine_id: "w1" });
  assertEquals(r.structuredContent?.created_wish, false);
});

Deno.test("the wishlist and tasting error codes have their own texts", () => {
  for (
    const code of [
      "wish_not_found",
      "tasting_not_found",
      "note_too_long",
      "invalid_kind",
    ]
  ) {
    assert(!friendlyError(code).startsWith("Something went wrong"), code);
  }
});

Deno.test("update_wine on a wine another household uses says shared_identity", async () => {
  const { ctx } = ctxWith(() => ({
    data: null,
    error: { message: "shared_identity" },
  }));
  const r = await runTool(ctx, tool("update_wine"), {
    wine_id: "w1",
    changes: { vintage: 2019 },
  });
  assertEquals(r.isError, true);
  assertEquals(r.content[0], {
    type: "text",
    text:
      "Another household also uses this wine, so its producer, name and vintage can't be changed. Nothing was changed.",
  });
});
