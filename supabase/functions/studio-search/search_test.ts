import type Anthropic from "@anthropic-ai/sdk";
import { assert, assertEquals } from "@std/assert";
import type { Db } from "../wine-mcp/db.ts";
import type { SearchJob } from "../wine-mcp/studio_job.ts";
import type { Create } from "./photo_search.ts";
import { type SearchDeps, searchStudioPhoto } from "./search.ts";

const WINE = "11111111-2222-3333-4444-555555555555";
const JPEG = new Uint8Array(16);
JPEG.set([0xff, 0xd8, 0xff, 0xe0]);

interface World {
  /** What each page's picture becomes: a studio photo ("ok"), or a code from the studio function. */
  pages?: Record<string, string>;
  /** Pages Claude reports, one list per report. */
  reports?: string[][];
  /** Claude's verdict on each photo in turn; yes when there are no more. */
  verdicts?: boolean[];
  /** The wine or its photo was changed while the search ran. */
  changed?: boolean;
  modelFails?: Error;
  timeoutMs?: number;
}
function setup(w: World = {}) {
  const log = { fetched: [] as string[], studio: 0, searches: 0, checks: 0, stored: [] as unknown[][] };
  const prompts: string[] = [];
  const reports = [...(w.reports ?? [])], verdicts = [...(w.verdicts ?? [])];
  const create = ((p: Anthropic.MessageCreateParamsNonStreaming) => {
    if (w.modelFails) return Promise.reject(w.modelFails);
    const usage = { input_tokens: 1, output_tokens: 1 };
    if (p.tools) {
      log.searches++;
      prompts.push(JSON.stringify(p.messages[0]));
      return Promise.resolve({
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: `t${log.searches}`, name: "report_photos", input: { pages: reports.shift() ?? [] } }],
        usage,
      });
    }
    log.checks++;
    const y = verdicts.shift() ?? true;
    const text = JSON.stringify({ same_wine: y, whole_bottle: true, clean_cut: true });
    return Promise.resolve({ stop_reason: "end_turn", content: [{ type: "text", text }], usage });
  }) as unknown as Create;
  let current = "";
  const deps: SearchDeps = {
    admin: {} as Db,
    create,
    fetchFn: ((u: string, init?: RequestInit) => {
      log.fetched.push(u);
      current = u;
      const kind = w.pages?.[u];
      if (kind === "hang") {
        return new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("aborted"))));
      }
      return Promise.resolve(
        kind ? new Response(JPEG, { headers: { "content-type": "image/jpeg" } }) : new Response("", { status: 404 }),
      );
    }) as unknown as typeof fetch,
    studio: () => {
      log.studio++;
      const kind = w.pages![current];
      return Promise.resolve(kind === "ok" ? { webp: new Uint8Array([1]), preview: new Uint8Array([2]) } : { error: kind });
    },
    store: (...a: unknown[]) => {
      log.stored.push(a.slice(1));
      return Promise.resolve(!w.changed);
    },
    timeoutMs: w.timeoutMs,
  };
  return { deps, log, prompts };
}
const p = (n: number) => `https://shop${n}.example/w`;
const job = (pageUrl: string | null = null): SearchJob => ({
  wineId: WINE,
  memberId: "m1",
  about: { producer: "Pfaff", name: "Black Tie", color: "sparkling" },
  version: "v1",
  pageUrl,
});
/** What `f` writes to the log, which must not name the wine or a page. */
async function logged(f: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    await f();
  } finally {
    console.log = orig;
  }
  for (const l of lines) assert(!/Pfaff|Black Tie|example|11111111/.test(l), l);
  return lines;
}

Deno.test("search job: the page the label reader found is tried first, without a search", async () => {
  const { deps, log } = setup({ pages: { [p(1)]: "ok" } });
  assertEquals(await searchStudioPhoto(job(p(1)), deps), "stored");
  assertEquals(log.searches, 0);
  assertEquals(log.checks, 1);
  assertEquals(log.stored, [[WINE, "m1", new Uint8Array([1]), "image/webp", "web", "v1"]]);
});

Deno.test("search job: a slow or broken site doesn't end the search", async () => {
  const { deps, log } = setup({ pages: { [p(2)]: "ok" }, reports: [[p(1), p(2)]] });
  const fetchFn = deps.fetchFn;
  deps.fetchFn = ((u: string, init?: RequestInit) =>
    u === p(1)
      ? Promise.resolve(
        new Response(new ReadableStream({ pull: (c) => c.error(new DOMException("slow", "TimeoutError")) }), {
          headers: { "content-type": "text/html" },
        }),
      )
      : fetchFn(u, init)) as typeof fetch;
  assertEquals(await searchStudioPhoto(job(), deps), "stored");
  assertEquals(log.stored.length, 1);
});

Deno.test("search job: without a page, or when it doesn't work, Claude searches", async () => {
  for (const [first, tried] of [[null, [p(2)]], [p(1), [p(1), p(2)]]] as const) {
    const { deps, log, prompts } = setup({ pages: { [p(1)]: "not_plain", [p(2)]: "ok" }, reports: [[p(2)]] });
    assertEquals(await searchStudioPhoto(job(first), deps), "stored");
    assertEquals(log.fetched, [...tried]);
    assert(prompts[0].includes("Black Tie"));
  }
});

Deno.test("search job: a photo of another wine is not stored; at most three are checked", async () => {
  const pages = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [p(n), "ok"]));
  const { deps, log } = setup({ pages, reports: [[1, 2, 3, 4, 5].map(p), [p(6)]], verdicts: [false, false, false, true] });
  assertEquals(await searchStudioPhoto(job(), deps), "none");
  assertEquals([log.checks, log.studio], [3, 3]);
  assertEquals(log.stored, []);
  assertEquals(log.searches, 1, "nothing more to try: no second search is paid for");
});

Deno.test("search job: a photo the member chose meanwhile stays, and the search ends there", async () => {
  const { deps, log } = setup({ pages: { [p(1)]: "ok", [p(2)]: "ok" }, reports: [[p(1), p(2)]], changed: true });
  assertEquals(await searchStudioPhoto(job(), deps), "none");
  assertEquals(log.stored.length, 1);
});

Deno.test("search job: gives up at its deadline and never throws", async () => {
  const slow = setup({ pages: { [p(1)]: "hang" }, reports: [[p(1)], [p(2)]], timeoutMs: 50 });
  assertEquals(await searchStudioPhoto(job(), slow.deps), "none");
  assertEquals(slow.log.searches, 1, "nothing new begins after the deadline");
});

Deno.test("search job: the log says that it began and how each page went", async () => {
  const { deps } = setup({ pages: { [p(1)]: "not_plain", [p(3)]: "ok" }, reports: [[p(1), p(2), p(3)]] });
  const [start, end] = await logged(() => searchStudioPhoto(job(), deps));
  assertEquals(start, "studio-photo: started");
  assert(end.startsWith("studio-photo: stored pages=not_plain,fetch_failed,ok checks=1 calls=2 "), end);
});

Deno.test("search job: when the model can't be reached the log says why", async () => {
  const refused = Object.assign(new Error("400 {…}"), {
    status: 400,
    error: { error: { type: "invalid_request_error", message: "that setting is not allowed" } },
  });
  const lines = await logged(() => searchStudioPhoto(job(), setup({ modelFails: refused }).deps));
  assert(lines[1].includes("none (HTTP 400 invalid_request_error: that setting is not allowed) pages=- "), lines[1]);
});
