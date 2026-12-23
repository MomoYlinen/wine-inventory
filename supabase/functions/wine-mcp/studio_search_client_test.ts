import { assertEquals } from "@std/assert";
import type { Env } from "./env.ts";
import type { SearchJob } from "./studio_job.ts";
import { studioSearchClient } from "./studio_search_client.ts";

const env = { supabaseUrl: "http://kong:8000", serviceRoleKey: "service" } as Env;
const JOB: SearchJob = { wineId: "w1", memberId: "m1", about: { producer: "P" }, version: "v1", pageUrl: null };
/** Answers with these in turn, the last one for good. */
function answering(...answers: (() => Response | Promise<Response>)[]) {
  const sent: { url: string; init: RequestInit }[] = [];
  const f = ((url: string, init: RequestInit) => {
    sent.push({ url, init });
    return Promise.resolve().then(answers.length > 1 ? answers.shift()! : answers[0]);
  }) as unknown as typeof fetch;
  return { sent, search: studioSearchClient(env, f) };
}
const stopped = () => new Response("limit", { status: 546 });

Deno.test("hands the job over with the service key and passes on the result", async () => {
  const { sent, search } = answering(() => Response.json({ stored: true }));
  assertEquals(await search(JOB), "stored");
  assertEquals(sent[0].url, "http://kong:8000/functions/v1/studio-search");
  assertEquals(new Headers(sent[0].init.headers).get("authorization"), "Bearer service");
  assertEquals(JSON.parse(sent[0].init.body as string), JOB);
  assertEquals(await answering(() => Response.json({ stored: false })).search(JOB), "none");
});

Deno.test("a search the runtime stopped is handed over once more, no other", async () => {
  const again = answering(stopped, () => Response.json({ stored: true }));
  assertEquals([await again.search(JOB), again.sent.length], ["stored", 2]);
  const cut = answering(() => Promise.reject(new TypeError("cut off")), () => Response.json({ stored: true }));
  assertEquals([await cut.search(JOB), cut.sent.length], ["stored", 2]);
  const always = answering(stopped);
  assertEquals([await always.search(JOB), always.sent.length], ["none", 2]);
  const finished = answering(() => Response.json({ stored: false }));
  assertEquals([await finished.search(JOB), finished.sent.length], ["none", 1]);
  const refused = answering(() => Response.json({ error: "no_key" }, { status: 400 }));
  assertEquals([await refused.search(JOB), refused.sent.length], ["none", 1]);
});
