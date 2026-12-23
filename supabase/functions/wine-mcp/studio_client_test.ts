import { assertEquals } from "@std/assert";
import type { Env } from "./env.ts";
import { studioClient } from "./studio_client.ts";

const env = { supabaseUrl: "http://kong:8000", serviceRoleKey: "service" } as Env;
const answer = (res: () => Response | Promise<Response>) => {
  const sent: { url: string; init: RequestInit }[] = [];
  const f = ((url: string, init: RequestInit) => {
    sent.push({ url, init });
    return Promise.resolve().then(res);
  }) as unknown as typeof fetch;
  return { sent, make: studioClient(env, f) };
};

Deno.test("sends the picture with the service key and splits the answer", async () => {
  const { sent, make } = answer(() => new Response(new Uint8Array([0, 0, 0, 2, 7, 8, 1, 2, 3])));
  assertEquals(await make(new Uint8Array([5])), { preview: new Uint8Array([7, 8]), webp: new Uint8Array([1, 2, 3]) });
  assertEquals(sent[0].url, "http://kong:8000/functions/v1/studio");
  assertEquals(new Headers(sent[0].init.headers).get("authorization"), "Bearer service");
});

Deno.test("passes on why a picture can't be used, and never throws", async () => {
  const run = async (res: () => Response | Promise<Response>) => await answer(res).make(new Uint8Array([5]));
  assertEquals(await run(() => Response.json({ error: "not_plain" }, { status: 422 })), { error: "not_plain" });
  assertEquals(await run(() => new Response("limit", { status: 546 })), { error: "failed" });
  assertEquals(await run(() => new Response(new Uint8Array([0, 0, 0, 9, 1]))), { error: "failed" });
  assertEquals(await run(() => new Response(new Uint8Array())), { error: "failed" });
  assertEquals(await run(() => Promise.reject(new TypeError("refused"))), { error: "failed" });
});
