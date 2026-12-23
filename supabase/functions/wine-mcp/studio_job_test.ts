import type Anthropic from "@anthropic-ai/sdk";
import { assert, assertEquals } from "@std/assert";
import type { Create } from "./photo_search.ts";
import { type JobDeps, runStudioJob, startStudioJob } from "./studio_job.ts";
import type { Db } from "./tools.ts";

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
  photo?: string | null;
  limit?: boolean;
  missing?: boolean;
  /** The wine's photo was changed while the job ran. */
  changed?: boolean;
  noKey?: boolean;
  modelFails?: Error;
  timeoutMs?: number;
}
function setup(w: World = {}) {
  const log = { rpc: [] as string[], fetched: [] as string[], studio: 0, searches: 0, checks: 0, stored: [] as unknown[][] };
  const db = {
    rpc(fn: string) {
      log.rpc.push(fn);
      if (fn === "count_photo_fetch") {
        return Promise.resolve(w.limit ? { data: null, error: { message: "fetch_limit" } } : { data: 1, error: null });
      }
      if (fn === "get_wine") {
        return Promise.resolve(
          w.missing ? { data: null, error: { message: "wine_not_found" } } : {
            data: {
              wine: {
                id: WINE, producer: "Pfaff", name: "Black Tie", vintage: null, color: "sparkling",
                label_photo_path: w.photo ?? null, description: "private notes",
              },
            },
            error: null,
          },
        );
      }
      return Promise.resolve({ data: "token", error: null });
    },
  } as unknown as Db;
  const admin = {
    rpc: (fn: string) =>
      Promise.resolve({
        data: fn === "label_photo_version" ? "v1" : [{ wine_id: WINE, member_id: "m1" }],
        error: null,
      }),
  } as unknown as Db;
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
  const deps: JobDeps = {
    db,
    admin,
    create: w.noKey ? null : create,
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
const from = (pageUrl: string | null = null, replaces: string | null = null) => ({ pageUrl, replaces });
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

Deno.test("job: the page the label reader found is tried first, without a search", async () => {
  const { deps, log } = setup({ pages: { [p(1)]: "ok" }, photo: "label.jpg" });
  assertEquals(await runStudioJob(WINE, from(p(1), "label.jpg"), deps), "stored");
  assertEquals(log.searches, 0);
  assertEquals(log.checks, 1);
  assertEquals(log.stored, [[WINE, "m1", new Uint8Array([1]), "image/webp", "web", "v1"]]);
});

Deno.test("job: a photo that isn't the app's own label stays, and nothing is searched, counted or paid", async () => {
  for (const [photo, replaces] of [["chosen.jpg", null], ["chosen.jpg", "label.jpg"], [null, "label.jpg"]] as const) {
    const { deps, log } = setup({ pages: { [p(1)]: "ok" }, reports: [[p(1)]], photo });
    assertEquals(await logged(() => runStudioJob(WINE, from(p(1), replaces), deps)), ["studio-photo: none (has_photo)"]);
    assertEquals([log.fetched, log.searches, log.stored], [[], 0, []]);
    assertEquals(log.rpc, ["get_wine"]);
  }
});

Deno.test("job: a slow or broken site doesn't end the search", async () => {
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
  assertEquals(await runStudioJob(WINE, from(), deps), "stored");
  assertEquals(log.stored.length, 1);
});

Deno.test("start: says whether a search began, and leaves it running", async () => {
  const good = setup({ pages: { [p(1)]: "ok" }, reports: [[p(1)]] });
  const kept: Promise<unknown>[] = [];
  assertEquals(await startStudioJob(WINE, good.deps, (j) => void kept.push(j)), true);
  assertEquals(await Promise.all(kept), ["stored"]);
  for (const w of [{ limit: true }, { missing: true }, { noKey: true }, { photo: "chosen.jpg" }]) {
    const { deps, log } = setup({ ...w, reports: [[p(1)]] });
    assertEquals(await startStudioJob(WINE, deps, () => assert(false, "nothing to keep running")), false);
    assertEquals(log.searches, 0);
  }
});

Deno.test("job: without a page, or when it doesn't work, Claude searches", async () => {
  for (const [first, tried] of [[null, [p(2)]], [p(1), [p(1), p(2)]]] as const) {
    const { deps, log, prompts } = setup({ pages: { [p(1)]: "not_plain", [p(2)]: "ok" }, reports: [[p(2)]] });
    assertEquals(await runStudioJob(WINE, from(first), deps), "stored");
    assertEquals(log.fetched, [...tried]);
    assert(prompts[0].includes("Black Tie") && !prompts[0].includes("private notes"), "only what the label says");
  }
});

Deno.test("job: a photo of another wine is not stored; at most three are checked", async () => {
  const pages = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [p(n), "ok"]));
  const { deps, log } = setup({ pages, reports: [[1, 2, 3, 4, 5].map(p), [p(6)]], verdicts: [false, false, false, true] });
  assertEquals(await runStudioJob(WINE, from(), deps), "none");
  assertEquals([log.checks, log.studio], [3, 3]);
  assertEquals(log.stored, []);
  assertEquals(log.searches, 1, "nothing more to try: no second search is paid for");
});

Deno.test("job: a photo the member chose meanwhile stays, and the search ends there", async () => {
  const { deps, log } = setup({ pages: { [p(1)]: "ok", [p(2)]: "ok" }, reports: [[p(1), p(2)]], changed: true });
  assertEquals(await runStudioJob(WINE, from(), deps), "none");
  assertEquals(log.stored.length, 1);
});

Deno.test("job: does nothing over the daily limit, for an unknown wine, or without a key", async () => {
  for (const w of [{ limit: true }, { missing: true }, { noKey: true }]) {
    const { deps, log } = setup({ ...w, pages: { [p(1)]: "ok" }, reports: [[p(1)]] });
    assertEquals(await runStudioJob(WINE, from(p(1)), deps), "none");
    assertEquals([log.fetched, log.searches, log.stored], [[], 0, []]);
  }
});

Deno.test("job: gives up at its deadline and never throws", async () => {
  const slow = setup({ pages: { [p(1)]: "hang" }, reports: [[p(1)], [p(2)]], timeoutMs: 50 });
  assertEquals(await runStudioJob(WINE, from(), slow.deps), "none");
  assertEquals(slow.log.searches, 1, "nothing new begins after the deadline");
});

Deno.test("job: the log says that it began and how each page went", async () => {
  const { deps } = setup({ pages: { [p(1)]: "not_plain", [p(3)]: "ok" }, reports: [[p(1), p(2), p(3)]] });
  const [start, end] = await logged(() => runStudioJob(WINE, from(), deps));
  assertEquals(start, "studio-photo: started");
  assert(end.startsWith("studio-photo: stored pages=not_plain,fetch_failed,ok checks=1 calls=2 "), end);
});

Deno.test("job: when the model can't be reached the log says why", async () => {
  const refused = Object.assign(new Error("400 {…}"), {
    status: 400,
    error: { error: { type: "invalid_request_error", message: "that setting is not allowed" } },
  });
  const lines = await logged(() => runStudioJob(WINE, from(), setup({ modelFails: refused }).deps));
  assert(lines[1].includes("none (HTTP 400 invalid_request_error: that setting is not allowed) pages=- "), lines[1]);
});
