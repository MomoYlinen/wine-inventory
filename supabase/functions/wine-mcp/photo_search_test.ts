import type Anthropic from "@anthropic-ai/sdk";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { checkPhoto, type Create, noUsage, searchPhotos, type WineFacts } from "./photo_search.ts";

const WINE: WineFacts = { producer: "Pfaff", name: "Black Tie", vintage: 2021, color: "sparkling" };
type Params = Anthropic.MessageCreateParamsNonStreaming;
type Answer = { stop_reason: string; content?: unknown[]; container?: { id: string } };

/** A model that gives these answers in turn and keeps what it was asked. */
function model(...answers: (Answer | Error)[]) {
  const asked: Params[] = [];
  const create = ((p: Params) => {
    asked.push(structuredClone(p));
    const a = answers.shift();
    if (!a) throw new Error("asked too many times");
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve({
      content: [],
      container: null,
      usage: { input_tokens: 10, output_tokens: 2, server_tool_use: { web_search_requests: 1 } },
      ...a,
    });
  }) as unknown as Create;
  return { create, asked, signal: new AbortController().signal, usage: noUsage() };
}
let ids = 0;
const report = (...pages: string[]): Answer => ({
  stop_reason: "tool_use",
  content: [
    { type: "thinking", thinking: "", signature: "s" },
    { type: "tool_use", id: `t${++ids}`, name: "report_photos", input: { pages } },
  ],
});
const page = (n: number) => `https://shop${n}.example/w`;
/** Tries pages with these outcomes, "fetch_failed" for any other. */
function trier(outcomes: Record<string, string> = {}) {
  const tried: string[] = [];
  return {
    tried,
    tryPage: (u: string) => {
      tried.push(u);
      return Promise.resolve(outcomes[u] ?? "fetch_failed");
    },
  };
}

Deno.test("search: the first page that works ends it", async () => {
  const m = model(report(page(1), page(2), page(3)));
  const t = trier({ [page(2)]: "ok" });
  assertEquals(await searchPhotos(WINE, t.tryPage, m), true);
  assertEquals(t.tried, [page(1), page(2)]);
  assertEquals(m.asked.length, 1);
  assert(JSON.stringify(m.asked[0].messages[0]).includes("Black Tie"));
  assertEquals(m.usage, { calls: 1, searches: 1, input: 10, output: 2 });
});

Deno.test("search: when nothing works the model hears why and may report once more", async () => {
  const m = model(report(page(1), page(2)), report(page(1), page(3)));
  const t = trier({ [page(2)]: "too_small", [page(3)]: "ok" });
  assertEquals(await searchPhotos(WINE, t.tryPage, m), true);
  assertEquals(t.tried, [page(1), page(2), page(3)], "a page is never tried twice");
  const [, assistant, user] = m.asked[1].messages;
  assertEquals(assistant.role, "assistant");
  assertEquals((assistant.content as unknown[]).length, 2, "sent back whole, thinking included");
  const result = JSON.stringify(user.content);
  assert(result.includes("tool_result") && result.includes(page(2)) && result.includes("too small"), result);
  assertEquals(m.asked[1].tools, m.asked[0].tools);
});

Deno.test("search: at most two reports, five pages each and eight in all", async () => {
  const m = model(report(...[1, 2, 3, 4, 5, 6, 7].map(page)), report(...[11, 12, 13, 14, 15].map(page)));
  const t = trier();
  assertEquals(await searchPhotos(WINE, t.tryPage, m), false);
  assertEquals(t.tried, [1, 2, 3, 4, 5, 11, 12, 13].map(page));
  assertEquals(m.asked.length, 2);
});

Deno.test("search: two reports in one answer count as one, and both are answered", async () => {
  const two = report(page(1));
  two.content!.push(...report(page(2)).content!.slice(1));
  const m = model(two, report(page(3)));
  const t = trier({ [page(3)]: "ok" });
  assertEquals(await searchPhotos(WINE, t.tryPage, m), true);
  assertEquals(t.tried, [1, 2, 3].map(page));
  const results = m.asked[1].messages.at(-1)!.content as { type: string; tool_use_id: string }[];
  const calls = (two.content as { type: string; id: string }[]).filter((b) => b.type === "tool_use");
  assertEquals(results.map((r) => [r.type, r.tool_use_id]), calls.map((c) => ["tool_result", c.id]));
  // the API refuses this setting together with web search's dynamic filtering
  assertEquals(m.asked[0].tool_choice, undefined);
});

Deno.test("search: a page that was tried before is named, counted and not tried again", async () => {
  const m = model(report(page(9), ...[1, 2, 3, 4].map(page)), report(...[5, 6, 7, 8].map(page)));
  const t = trier();
  assertEquals(await searchPhotos(WINE, t.tryPage, m, { url: page(9), outcome: "too_small" }), false);
  assertEquals(t.tried, [1, 2, 3, 4, 5, 6, 7].map(page), "eight with the first one");
  const first = m.asked[0].messages[0].content as string;
  assert(first.includes(`${page(9)}: the picture is too small`), first);
});

Deno.test("search: addresses that aren't public https are dropped", async () => {
  const m = model(report("http://shop.example/w", "https://10.0.0.1/w", "nonsense", page(1)), report());
  const t = trier();
  assertEquals(await searchPhotos(WINE, t.tryPage, m), false);
  assertEquals(t.tried, [page(1)]);
});

Deno.test("search: a paused turn goes on in the same container", async () => {
  const paused = [{ type: "server_tool_use", id: "s1", name: "web_search", input: {} }];
  const m = model(
    { stop_reason: "pause_turn", content: paused, container: { id: "c1" } },
    report(page(1)),
  );
  assertEquals(await searchPhotos(WINE, trier({ [page(1)]: "ok" }).tryPage, m), true);
  assertEquals(m.asked[1].messages.at(-1), { role: "assistant", content: paused } as unknown as Anthropic.MessageParam);
  assertEquals((m.asked[1] as { container?: string }).container, "c1");
});

Deno.test("search: no more than six model calls, whatever it does", async () => {
  const pause: Answer = { stop_reason: "pause_turn", content: [{ type: "server_tool_use" }] };
  const m = model(...Array(6).fill(pause));
  assertEquals(await searchPhotos(WINE, trier().tryPage, m), false);
  assertEquals(m.asked.length, 6);
});

Deno.test("search: a refusal, a cut-off answer or plain text finds nothing", async () => {
  for (const stop_reason of ["refusal", "max_tokens", "end_turn"]) {
    const t = trier({ [page(1)]: "ok" });
    assertEquals(await searchPhotos(WINE, t.tryPage, model({ ...report(page(1)), stop_reason })), false);
    assertEquals(t.tried, []);
  }
});

const PHOTO = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" };
const verdict = (v: unknown, stop_reason = "end_turn"): Answer => ({
  stop_reason,
  content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }],
});
const yes = { same_wine: true, whole_bottle: true, clean_cut: true };

Deno.test("check: the photo is right only when all three answers are yes", async () => {
  const m = model(verdict(yes));
  assertEquals(await checkPhoto(WINE, PHOTO, new Uint8Array([9]), m), true);
  const sent = m.asked[0].messages[0].content as { type: string; source?: { media_type: string; data: string } }[];
  assertEquals(sent.filter((b) => b.type === "image").map((b) => [b.source!.media_type, b.source!.data]), [
    ["image/jpeg", "AQID"],
    ["image/webp", "CQ=="],
  ]);
  for (const k of Object.keys(yes)) {
    assertEquals(await checkPhoto(WINE, PHOTO, new Uint8Array([9]), model(verdict({ ...yes, [k]: false }))), false, k);
  }
});

Deno.test("check: anything but a clear yes is a no; a failed call is an error", async () => {
  const check = (a: Answer | Error) => checkPhoto(WINE, PHOTO, new Uint8Array([9]), model(a));
  assertEquals(await check(verdict("{oops")), false);
  assertEquals(await check(verdict({ same_wine: "true", whole_bottle: 1, clean_cut: true })), false);
  assertEquals(await check(verdict(yes, "refusal")), false);
  assertEquals(await check({ stop_reason: "end_turn", content: [] }), false);
  await assertRejects(() => check(new Error("529")));
});
