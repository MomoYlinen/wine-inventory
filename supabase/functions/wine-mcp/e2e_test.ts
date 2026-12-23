// End-to-end against the local stack. Needs `supabase start` and
// `supabase functions serve wine-mcp --env-file supabase/.env.local` running, and env:
//   E2E_SUPABASE_URL, E2E_ANON_KEY, E2E_SERVICE_ROLE_KEY  (from `supabase status -o env`)
// Serve it with an env file without ANTHROPIC_API_KEY: this test adds a new wine, which starts a paid photo search.
// Creates a throwaway local user with a generated password and removes its data afterwards.
import { assert, assertEquals } from "@std/assert";
import { decodeBase64 } from "@std/encoding/base64";
import { createClient } from "@supabase/supabase-js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = Deno.env.get("E2E_SUPABASE_URL") ?? "http://127.0.0.1:54321";
const anonKey = Deno.env.get("E2E_ANON_KEY")!;
const serviceKey = Deno.env.get("E2E_SERVICE_ROLE_KEY")!;
const fnUrl = `${url}/functions/v1/wine-mcp`;
const PNG_1X1 = decodeBase64(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
);

Deno.test({
  name: "MCP end-to-end: add, find, drink, undo, upload photo",
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    assert(anonKey && serviceKey, "set E2E_ANON_KEY and E2E_SERVICE_ROLE_KEY");
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false },
    });
    const rand = crypto.randomUUID().slice(0, 8);
    const email = `e2e-${rand}@test.local`;
    const password = crypto.randomUUID() + "Aa1!";
    const { data: created, error: cErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (cErr) throw cErr;
    const userId = created.user.id;
    const { data: household, error: hErr } = await admin.from("households")
      .insert({ name: `E2E ${rand}` }).select().single();
    if (hErr) throw hErr;
    const { data: member, error: mErr } = await admin.from("members").insert({
      user_id: userId,
      name: "E2E",
      household_id: household.id,
    })
      .select().single();
    if (mErr) throw mErr;
    let wineId: string | undefined;

    try {
      const anon = createClient(url, anonKey, {
        auth: { persistSession: false },
      });
      const { data: session, error: sErr } = await anon.auth.signInWithPassword(
        { email, password },
      );
      if (sErr) throw sErr;
      const token = session.session!.access_token;

      // Without a token: 401 pointing at the metadata.
      const noAuth = await fetch(fnUrl, { method: "POST", body: "{}" });
      assertEquals(noAuth.status, 401);
      await noAuth.body?.cancel();

      const client = new Client({ name: "e2e", version: "1.0.0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(fnUrl), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      // deno-lint-ignore no-explicit-any
      const callTool = async (
        name: string,
        args: Record<string, unknown> = {},
      ): Promise<any> => {
        const r = await client.callTool({ name, arguments: args });
        assert(!r.isError, `${name} failed: ${JSON.stringify(r.content)}`);
        return r.structuredContent;
      };

      assertEquals((await client.listTools()).tools.length, 18);

      const producer = `E2E Producer ${rand}`;
      const add = await callTool("add_bottles", {
        quantity: 2,
        wine: { producer, color: "red", vintage: 2020 },
      });
      assertEquals(add.status, "created");
      wineId = add.wine_id;

      const found = await callTool("find_wines", { query: producer });
      assertEquals(found.matches[0].wine_id, wineId);
      assertEquals(found.matches[0].in_stock, 2);

      assertEquals(
        (await callTool("drink_bottle", { wine_id: wineId, rating: 4 }))
          .in_stock,
        1,
      );
      assertEquals((await callTool("undo_last")).in_stock, 2);

      const link = await callTool("get_photo_upload_link", { wine_id: wineId });
      const t = new URL(link.url).searchParams.get("t");
      const up = await fetch(`${fnUrl}/upload?t=${t}`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: PNG_1X1,
      });
      assertEquals(up.status, 200, await up.clone().text());
      await up.body?.cancel();

      const wine = await callTool("get_wine", { wine_id: wineId });
      const photoPath = wine.wine.label_photo_path as string;
      assert(new RegExp(`^${wineId}-\\d+\\.png$`).test(photoPath), photoPath);
      assertEquals(wine.wine.label_photo_kind, "own");
      assert(
        String(wine.label_photo_url).startsWith("http"),
        "signed photo URL returned",
      );

      // an upload marked "only if the wine has no photo" leaves the existing one in place
      const link2 = await callTool("get_photo_upload_link", {
        wine_id: wineId,
      });
      const t2 = new URL(link2.url).searchParams.get("t");
      const up2 = await fetch(`${fnUrl}/upload?t=${t2}&only_if_empty=1`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: PNG_1X1,
      });
      assertEquals(up2.status, 200, await up2.clone().text());
      await up2.body?.cancel();
      const after = await callTool("get_wine", { wine_id: wineId });
      assertEquals(after.wine.label_photo_path, photoPath);

      await client.close();
    } finally {
      if (wineId) {
        const { data: files } = await admin.storage.from("labels").list("", {
          search: wineId,
        });
        await admin.storage.from("labels").remove(
          (files ?? []).map((f) => f.name),
        );
        await admin.from("reviews").delete().eq("wine_id", wineId);
        await admin.from("photo_upload_tokens").delete().eq("wine_id", wineId);
        await admin.from("wine_edits").delete().eq("wine_id", wineId);
        await admin.from("events").delete().eq("wine_id", wineId);
        await admin.from("wines").delete().eq("id", wineId);
      }
      await admin.from("members").delete().eq("id", member.id);
      await admin.from("households").delete().eq("id", household.id);
      await admin.auth.admin.deleteUser(userId);
    }
  },
});
