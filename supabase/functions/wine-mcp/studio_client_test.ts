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

Deno.test("a call the runtime stopped is made once more: a fresh worker has all its computing time", async () => {
  const good = () => new Response(new Uint8Array([0, 0, 0, 1, 7, 8]));
  const results = [() => new Response("limit", { status: 546 }), good];
  const once = answer(() => results.shift()!());
  assertEquals(await once.make(new Uint8Array([5])), { preview: new Uint8Array([7]), webp: new Uint8Array([8]) });
  assertEquals(once.sent.length, 2);
  // stopped while it was sending the answer
  const cut = () => new Response(new ReadableStream({ pull: (c) => c.error(new TypeError("cut off")) }));
  const halves = [cut, good];
  assertEquals(await answer(() => halves.shift()!()).make(new Uint8Array([5])), {
    preview: new Uint8Array([7]),
    webp: new Uint8Array([8]),
  });
  const always = answer(() => new Response("limit", { status: 546 }));
  assertEquals(await always.make(new Uint8Array([5])), { error: "failed" });
  assertEquals(always.sent.length, 2);
  const refused = answer(() => Response.json({ error: "not_plain" }, { status: 422 }));
  await refused.make(new Uint8Array([5]));
  assertEquals(refused.sent.length, 1, "an answer is not asked for again");
  const late = answer(() => Promise.reject(new Error("aborted")));
  assertEquals(await late.make(new Uint8Array([5]), AbortSignal.abort()), { error: "failed" });
  assertEquals(late.sent.length, 1, "nothing is asked again after the job's deadline");
});
