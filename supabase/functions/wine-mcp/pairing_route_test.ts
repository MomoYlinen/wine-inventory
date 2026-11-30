import { assert, assertEquals, assertMatch } from "@std/assert";
import type Anthropic from "@anthropic-ai/sdk";
import { handlePairing } from "./pairing_route.ts";
import {
  type AgentDeps,
  buildSystem,
  PairingError,
  type PairingEvent,
  type PairingInput,
  type PairingResult,
} from "./pairing_agent.ts";
import {
  type CellarRow,
  cellarText,
  freeze,
  shortIds,
} from "./pairing_cellar.ts";
import type { Env } from "./env.ts";
import type { Db } from "./tools.ts";

// ---------------------------------------------------------------- fixtures

const env = {
  webOrigins: ["http://localhost:8080", "http://localhost:5173"],
  anthropicApiKey: "test-key",
} as Env;

const CHAT = "99999999-8888-4777-8666-555555555555";
const MEMBER = "11111111-2222-4333-8444-555555555555";
const MESSAGE = "Mitä avataan lammaspaistin kanssa?";

/** A JPEG-start base64 string that decodes to `bytes` bytes (a multiple of three). */
const jpegOf = (bytes: number) => "/9j/" + "A".repeat((bytes / 3) * 4 - 4);
const BAD = { error: "Vastausta ei saatu. Yritä uudelleen." };

function row(o: Partial<CellarRow> & { wine_id: string }): CellarRow {
  return {
    producer: "",
    name: "",
    vintage: null,
    color: "red",
    country: null,
    region: null,
    appellation: null,
    grapes: null,
    drink_from: null,
    drink_until: null,
    in_stock: 1,
    label_photo_path: null,
    label_photo_kind: null,
    style: null,
    pairings: null,
    ratings: null,
    ...o,
  };
}

const A = row({
  wine_id: "aaaaaaaa-0000-4000-8000-000000000001",
  producer: "Domaine Arnoux",
  name: "Cuvée Rouge",
  in_stock: 3,
});
const B = row({
  wine_id: "bbbbbbbb-0000-4000-8000-000000000002",
  producer: "Weingut Brenner",
  name: "Riesling",
  color: "white",
  in_stock: 2,
});
const C = row({
  wine_id: "cccccccc-0000-4000-8000-000000000003",
  producer: "Château Cantemerle",
  name: "Grand Vin",
});
const D = row({
  wine_id: "dddddddd-0000-4000-8000-000000000004",
  producer: "Bodega Dorada",
  name: "Reserva",
});
const ROWS = [A, B, C];
const WINE_NAMES = [A, B, C, D].flatMap((r) => [r.producer, r.name]);

const HISTORY_OUT: Anthropic.MessageParam[] = [
  { role: "user", content: [{ type: "text", text: MESSAGE }] },
  { role: "assistant", content: [{ type: "text", text: "vastaus" }] },
];

function result(o: Partial<PairingResult> = {}): PairingResult {
  return {
    history: HISTORY_OUT,
    calls: 2,
    looked: 1,
    cards: 1,
    outcome: "proposals",
    usage: { input: 1200, output: 340, cacheRead: 900, cacheWrite: 4100 },
    ...o,
  };
}

/** A run that answers like the real loop: the done status, some text, one card. */
const answering: RunFn = (_deps, input, emit) => {
  emit({ type: "status", phase: "done", total: input.total, looked: 1 });
  emit({ type: "text", delta: "Lammas " });
  emit({ type: "text", delta: "kaipaa punaviiniä." });
  emit({
    type: "proposals",
    cards: [{ wine_id: A.wine_id, label: "Varma valinta" }] as never,
    follow_ups: ["Entä halvempi?"],
  });
  return Promise.resolve(result());
};

type RunFn = (
  deps: AgentDeps,
  input: PairingInput,
  emit: (e: PairingEvent) => void,
  signal: AbortSignal,
) => Promise<PairingResult>;

interface Opts {
  verified?: boolean;
  openError?: string;
  open?: Record<string, unknown>;
  cellarError?: boolean;
  /** The save fails with this message. */
  saveError?: string;
  run?: RunFn;
  stream?: AgentDeps["stream"];
  timeoutMs?: number;
}

function setup(o: Opts = {}) {
  const calls = {
    rpc: [] as [string, unknown][],
    admin: [] as [string, unknown][],
    runs: [] as { deps: AgentDeps; input: PairingInput; signal: AbortSignal }[],
    streamed: 0,
  };
  const state = { rows: ROWS };
  const db = {
    rpc(fn: string, args?: Record<string, unknown>) {
      calls.rpc.push([fn, args]);
      if (fn === "pairing_chat_open") {
        if (o.openError) {
          return Promise.resolve({
            data: null,
            error: { message: o.openError, code: "P0001" },
          });
        }
        return Promise.resolve({
          data: {
            id: CHAT,
            cellar: null,
            history: [],
            user_messages: 0,
            member_id: MEMBER,
            member: "Momo",
            others: ["Anna"],
            ...o.open,
          },
          error: null,
        });
      }
      if (fn === "pairing_cellar") {
        return Promise.resolve(
          o.cellarError
            ? { data: null, error: { message: "boom", code: "XX000" } }
            : { data: state.rows, error: null },
        );
      }
      if (fn === "pairing_wine_details") {
        return Promise.resolve({
          data: (args?.p_ids as string[]).map((id) => ({ wine_id: id })),
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
  } as unknown as Db;
  const admin = {
    rpc(fn: string, args?: Record<string, unknown>) {
      calls.admin.push([fn, args]);
      return Promise.resolve(
        o.saveError
          ? { data: null, error: { message: o.saveError, code: "P0001" } }
          : { data: null, error: null },
      );
    },
  } as unknown as Db;
  let clock = 1000;
  const deps = {
    verify: (t: string) =>
      Promise.resolve(o.verified === false ? null : t ? "user-1" : null),
    dbFor: () => db,
    admin,
    run: ((d, input, emit, signal) => {
      calls.runs.push({ deps: d, input, signal });
      return (o.run ?? answering)(d, input, emit, signal);
    }) as RunFn,
    stream: ((p, opts) => {
      calls.streamed++;
      if (o.stream) return o.stream(p, opts);
      throw new Error("no model in tests");
    }) as AgentDeps["stream"],
    now: () => (clock += 10),
    timeoutMs: o.timeoutMs,
  };
  const call = (
    body: unknown = { message: MESSAGE },
    init: RequestInit & { headers?: Record<string, string> } = {},
    e: Env = env,
  ) =>
    handlePairing(
      new Request("http://x/pairing", {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
        ...init,
        headers: {
          Authorization: "Bearer tok",
          "Content-Type": "application/json",
          Origin: "http://localhost:5173",
          ...init.headers,
        },
      }),
      e,
      // deno-lint-ignore no-explicit-any
      deps as any,
    );
  return { call, calls, state };
}

type Sse = { event: string; data: unknown };

function parseSse(text: string): Sse[] {
  return text.split("\n\n").filter(Boolean).map((block) => {
    const lines = block.split("\n");
    assertEquals(lines.length, 2, `one event and one data line: ${block}`);
    assert(lines[0].startsWith("event: "));
    assert(lines[1].startsWith("data: "));
    return {
      event: lines[0].slice(7),
      data: JSON.parse(lines[1].slice(6)),
    };
  });
}

const events = async (r: Response) => parseSse(await r.text());

/** Runs `fn` with console.log and console.error captured, so the test output stays clean. */
function test(
  name: string,
  fn: (lines: string[]) => Promise<void>,
) {
  Deno.test(name, async () => {
    const lines: string[] = [];
    const log = console.log, err = console.error;
    console.log = (...a: unknown[]) => void lines.push(a.join(" "));
    console.error = (...a: unknown[]) => void lines.push(a.join(" "));
    try {
      await fn(lines);
    } finally {
      console.log = log;
      console.error = err;
    }
  });
}

// ---------------------------------------------------------------- before the stream

test("OPTIONS is 204 with CORS", async () => {
  const { call } = setup();
  const r = await call(null, { method: "OPTIONS", body: null });
  assertEquals(r.status, 204);
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );
  await r.body?.cancel();
});

test("GET is 405 in Finnish", async () => {
  const { call, calls } = setup();
  const r = await call(null, { method: "GET", body: null });
  assertEquals(r.status, 405);
  assertEquals(await r.json(), {
    error: "Jokin meni vikaan. Yritä uudelleen.",
  });
  assertEquals(calls.rpc, []);
});

test("no valid bearer is 401 in Finnish, and nothing is counted", async () => {
  for (const o of [{ verified: false }, {}]) {
    const { call, calls } = setup(o);
    const r = await call(
      undefined,
      o.verified === false ? {} : { headers: { Authorization: "" } },
    );
    assertEquals(r.status, 401);
    assertEquals(await r.json(), {
      error: "Kirjautuminen on vanhentunut. Kirjaudu uudelleen.",
    });
    assertEquals(
      r.headers.get("Access-Control-Allow-Origin"),
      "http://localhost:5173",
    );
    assertEquals(calls.rpc, []);
  }
});

test("no key configured is 503, and nothing is counted", async () => {
  const { call, calls } = setup();
  const r = await call(undefined, {}, { ...env, anthropicApiKey: undefined });
  assertEquals(r.status, 503);
  assertEquals(await r.json(), { error: "Viiniapuri ei ole käytössä." });
  assertEquals(calls.rpc, []);
  assertEquals(calls.runs, []);
});

test("a bad body is 400, and nothing is counted", async () => {
  for (
    const body of [
      "not json",
      "",
      [],
      null,
      {},
      { message: 42 },
      { message: "" },
      { message: "   \n " },
      { message: "a".repeat(501) },
      { message: MESSAGE, conversation_id: "nope" },
      { message: MESSAGE, conversation_id: 42 },
      { message: "a".repeat(5000) },
    ]
  ) {
    const { call, calls } = setup();
    const r = await call(body);
    assertEquals(r.status, 400, JSON.stringify(body)?.slice(0, 60));
    assertEquals(await r.json(), BAD);
    assertEquals(calls.rpc, []);
    assertEquals(calls.runs, []);
  }
});

test("a body over 700,000 bytes is refused", async () => {
  const { call, calls } = setup();
  const r = await call({ message: "a", padding: "x".repeat(700_000) });
  assertEquals(r.status, 400);
  assertEquals(await r.json(), BAD);
  assertEquals(calls.rpc, []);
});

test("a body cut off mid-upload is a plain 400, and nothing is counted or logged", async (lines) => {
  const { call, calls } = setup();
  const cut = new ReadableStream<Uint8Array>({
    pull(c) {
      c.enqueue(new TextEncoder().encode(`{"message":"x","photo":"/9j/AAAA`));
      c.error(new Error("connection reset"));
    },
  });
  const r = await call(undefined, { body: cut });
  assertEquals(r.status, 400);
  assertEquals(await r.json(), BAD);
  assertEquals(calls.rpc, []);
  assertEquals(calls.runs, []);
  assertEquals(lines, []);
});

test("a body of a 480 kB photo is read", async () => {
  const { call } = setup();
  const r = await call({ message: MESSAGE, photo: jpegOf(480_000) });
  assertEquals(r.status, 200);
  assertEquals((await events(r)).at(-1)?.event, "done");
});

test("an empty message without a photo is refused", async () => {
  const { call, calls } = setup();
  for (const body of [{ message: "" }, { message: "  ", photo: null }]) {
    const r = await call(body);
    assertEquals(r.status, 400);
    assertEquals(await r.json(), BAD);
  }
  assertEquals(calls.rpc, []);
});

test("a refused photo is a plain 400 before anything is counted", async () => {
  const { call, calls } = setup();
  for (const photo of ["iVBORw0KGgo=", 42, "", jpegOf(500_001)]) {
    const r = await call({ message: MESSAGE, photo });
    assertEquals(r.status, 400);
    assertEquals(await r.json(), BAD);
  }
  assertEquals(calls.rpc, []);
  assertEquals(calls.runs, []);
});

// ---------------------------------------------------------------- the stream

test("a photo with text reaches the run and both rpcs", async () => {
  const photo = jpegOf(3000);
  const { call, calls } = setup();
  const r = await call({ message: MESSAGE, photo });
  assertEquals((await events(r)).at(-1)?.event, "done");
  assertEquals(calls.runs[0].input.photo, photo);
  assertEquals(calls.runs[0].input.userText, MESSAGE);
  assertEquals(calls.rpc[0], [
    "pairing_chat_open",
    { p_id: null, p_photo: true },
  ]);
  assertEquals(calls.admin[0][0], "pairing_chat_save");
  assertEquals((calls.admin[0][1] as Record<string, unknown>).p_photo, true);
});

test("a photo alone is a message", async () => {
  const { call, calls } = setup();
  const r = await call({ message: "", photo: jpegOf(3000) });
  assertEquals(r.status, 200);
  assertEquals((await events(r)).at(-1)?.event, "done");
  assertEquals(calls.runs[0].input.userText, "");
});

test("a photo alone after a cellar change sends the note only", async () => {
  const stored = freeze(ROWS, shortIds(ROWS.map((r) => r.wine_id)));
  const { call, calls, state } = setup({ open: { cellar: stored } });
  state.rows = [{ ...A, in_stock: 2 }, C, D];
  await (await call({
    message: "",
    photo: jpegOf(3000),
    conversation_id: CHAT,
  })).text();
  const { userText } = calls.runs[0].input;
  assert(
    userText.startsWith("Cellar changes since this conversation started:\n"),
  );
  assertEquals(userText, userText.trimEnd());
});

test("no photo: both rpcs get p_photo false and the run gets no photo", async () => {
  const { call, calls } = setup();
  await (await call()).text();
  assertEquals((calls.rpc[0][1] as Record<string, unknown>).p_photo, false);
  assertEquals((calls.admin[0][1] as Record<string, unknown>).p_photo, false);
  assertEquals(calls.runs[0].input.photo ?? null, null);
});

test("four photos already: too_long, no model call", async () => {
  const { call, calls } = setup({ openError: "chat_too_long" });
  const r = await call({
    message: MESSAGE,
    photo: jpegOf(3000),
    conversation_id: CHAT,
  });
  assertEquals(await events(r), [{
    event: "error",
    data: { code: "too_long" },
  }]);
  assertEquals(calls.runs, []);
  assertEquals(calls.admin, []);
});

test("the log line ends with photo=1 or photo=0 and carries nothing of the photo", async (lines) => {
  for (const photo of [true, false]) {
    lines.length = 0;
    const { call } = setup();
    await (await call(
      photo ? { message: MESSAGE, photo: jpegOf(3000) } : { message: MESSAGE },
    )).text();
    assertEquals(lines.length, 1);
    assertMatch(lines[0], LOG);
    assertMatch(lines[0], photo ? / photo=1$/ : / photo=0$/);
    assertEquals(lines[0].includes("/9j/"), false);
  }
});

test("a first message streams status scan, status done, text, proposals, done, and stores the cellar it froze", async () => {
  const { call, calls } = setup();
  const r = await call({ message: `  ${MESSAGE}\n` });
  assertEquals(r.status, 200);
  assertEquals(
    r.headers.get("Content-Type"),
    "text/event-stream; charset=utf-8",
  );
  assertEquals(r.headers.get("Cache-Control"), "no-store");
  assertEquals(
    r.headers.get("Access-Control-Allow-Origin"),
    "http://localhost:5173",
  );

  assertEquals(await events(r), [
    { event: "status", data: { phase: "scan", total: 3 } },
    { event: "status", data: { phase: "done", total: 3, looked: 1 } },
    { event: "text", data: { delta: "Lammas " } },
    { event: "text", data: { delta: "kaipaa punaviiniä." } },
    {
      event: "proposals",
      data: {
        cards: [{ wine_id: A.wine_id, label: "Varma valinta" }],
        follow_ups: ["Entä halvempi?"],
      },
    },
    { event: "done", data: { conversation_id: CHAT } },
  ]);

  assertEquals(calls.rpc.map(([fn]) => fn), [
    "pairing_chat_open",
    "pairing_cellar",
  ]);
  assertEquals(calls.rpc[0][1], { p_id: null, p_photo: false });

  const ids = shortIds(ROWS.map((r) => r.wine_id));
  const frozen = freeze(ROWS, ids);
  assertEquals(calls.runs.length, 1);
  const { input } = calls.runs[0];
  assertEquals(input.userText, MESSAGE);
  assertEquals(input.history, []);
  assertEquals(input.system, buildSystem("Momo", ["Anna"], frozen.text));
  assertEquals(input.ids, ids);
  assertEquals(input.names, frozen.names);
  assertEquals(input.total, 3);

  assertEquals(calls.admin, [[
    "pairing_chat_save",
    {
      p_id: CHAT,
      p_member_id: MEMBER,
      p_cellar: frozen,
      p_history: HISTORY_OUT,
      p_photo: false,
    },
  ]]);
  assertEquals(calls.streamed, 0, "the fake run calls no model");
});

test("a message of exactly 500 characters is taken", async () => {
  const { call, calls } = setup();
  const r = await call({ message: `  ${"ä".repeat(500)}  ` });
  assertEquals(r.status, 200);
  await r.text();
  assertEquals(calls.runs[0].input.userText, "ä".repeat(500));
});

test("the status scan is written before the model answers", async () => {
  let release = () => {};
  const { call } = setup({
    run: (_d, input, emit) =>
      new Promise((resolve) => {
        release = () => {
          emit({
            type: "status",
            phase: "done",
            total: input.total,
            looked: 0,
          });
          resolve(result({ cards: 0, outcome: "text" }));
        };
      }),
  });
  const r = await call();
  const reader = r.body!.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assertEquals(first, 'event: status\ndata: {"phase":"scan","total":3}\n\n');
  release();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    rest += new TextDecoder().decode(value);
  }
  assertEquals(parseSse(rest).map((e) => e.event), ["status", "done"]);
});

test("the daily limit and a too long conversation end the stream without a model call", async () => {
  for (
    const [message, code] of [
      ["chat_limit", "limit"],
      ["chat_too_long", "too_long"],
      ["something else", "failed"],
    ]
  ) {
    const { call, calls } = setup({ openError: message });
    const r = await call({ message: MESSAGE, conversation_id: CHAT });
    assertEquals(r.status, 200);
    assertEquals(await events(r), [{ event: "error", data: { code } }]);
    assertEquals(calls.rpc, [[
      "pairing_chat_open",
      { p_id: CHAT, p_photo: false },
    ]]);
    assertEquals(calls.runs, []);
    assertEquals(calls.admin, []);
  }
});

test("a cellar that cannot be read is error failed and no model call", async () => {
  const { call, calls } = setup({ cellarError: true });
  const r = await call();
  assertEquals(await events(r), [
    { event: "error", data: { code: "failed" } },
  ]);
  assertEquals(calls.runs, []);
  assertEquals(calls.admin, []);
});

test("a later message after the stock changed carries a note and keeps the stored cellar", async () => {
  const stored = freeze(ROWS, shortIds(ROWS.map((r) => r.wine_id)));
  const earlier: Anthropic.MessageParam[] = [
    { role: "user", content: [{ type: "text", text: "aiempi" }] },
    { role: "assistant", content: [{ type: "text", text: "vastaus" }] },
  ];
  const { call, calls, state } = setup({
    open: { cellar: stored, history: earlier, user_messages: 1 },
  });
  // B was finished, A was drunk from, D was bought.
  state.rows = [{ ...A, in_stock: 2 }, C, D];
  const r = await call({ message: MESSAGE, conversation_id: CHAT });
  const got = await events(r);
  assertEquals(got[0], { event: "status", data: { phase: "scan", total: 3 } });
  assertEquals(got.at(-1), { event: "done", data: { conversation_id: CHAT } });

  const { input } = calls.runs[0];
  assert(
    input.userText.startsWith(
      "Cellar changes since this conversation started:\n",
    ),
    input.userText,
  );
  assert(input.userText.endsWith(`\n\n${MESSAGE}`), input.userText);
  assert(input.userText.includes("finished: bbbbbbbb"));
  assert(input.userText.includes("now 2 bottles: aaaaaaaa"));
  assert(input.userText.includes("new: dddddddd"));
  assertEquals(input.history, earlier);
  assertEquals(input.system, buildSystem("Momo", ["Anna"], stored.text));
  assert(
    stored.text !==
      cellarText(state.rows, shortIds(state.rows.map((r) => r.wine_id))),
  );
  assertEquals(input.ids.get(D.wine_id), "dddddddd");
  assertEquals(input.names, {
    ...stored.names,
    dddddddd: "Bodega Dorada Reserva",
  });
  assertEquals(input.total, 3);

  const [fn, args] = calls.admin[0];
  assertEquals(fn, "pairing_chat_save");
  assertEquals((args as Record<string, unknown>).p_cellar, stored);
  assertEquals((args as Record<string, unknown>).p_id, CHAT);
});

test("an unchanged cellar adds no note", async () => {
  const stored = freeze(ROWS, shortIds(ROWS.map((r) => r.wine_id)));
  const { call, calls } = setup({ open: { cellar: stored } });
  await (await call({ message: MESSAGE, conversation_id: CHAT })).text();
  assertEquals(calls.runs[0].input.userText, MESSAGE);
});

test("short ids stay as stored when a wine sharing a prefix has finished", async () => {
  const twin1 = row({
    wine_id: "eeeeeeee-0000-4000-8000-000000000001",
    producer: "Twin",
    name: "One",
  });
  const twin2 = row({
    wine_id: "eeeeeeee-0000-4000-8000-000000000002",
    producer: "Twin",
    name: "Two",
  });
  const start = [A, twin1, twin2];
  const stored = freeze(start, shortIds(start.map((r) => r.wine_id)));
  const { call, calls, state } = setup({ open: { cellar: stored } });
  state.rows = [A, twin2];
  await (await call({ message: MESSAGE, conversation_id: CHAT })).text();
  const { input } = calls.runs[0];
  assertEquals(input.ids.get(twin2.wine_id), twin2.wine_id);
  assertEquals(
    input.userText.split("\n")[1],
    `finished: ${twin1.wine_id} Twin One`,
  );
});

test("the run reads details and the live cellar through the member's client, at the moment it asks", async () => {
  let live: CellarRow[] = [];
  let details: unknown;
  const { call, calls, state } = setup({
    run: async (deps, input, emit) => {
      details = await deps.details([A.wine_id]);
      // The member drinks the last bottle of B while the model is writing.
      state.rows = [A, C];
      live = await deps.live();
      emit({ type: "status", phase: "done", total: input.total, looked: 1 });
      return result();
    },
  });
  await (await call()).text();
  assertEquals(details, [{ wine_id: A.wine_id }]);
  assertEquals(live, [A, C]);
  assertEquals(calls.rpc.map(([fn]) => fn), [
    "pairing_chat_open",
    "pairing_cellar",
    "pairing_wine_details",
    "pairing_cellar",
  ]);
  assertEquals(calls.rpc[2][1], { p_ids: [A.wine_id] });
});

test("a run that throws is error failed and nothing is stored", async () => {
  for (
    const err of [new PairingError("refusal"), new Error("boom"), "odd"]
  ) {
    const { call, calls } = setup({
      run: (_d, _i, emit) => {
        emit({ type: "text", delta: "Alku" });
        return Promise.reject(err);
      },
    });
    const got = await events(await call());
    assertEquals(got, [
      { event: "status", data: { phase: "scan", total: 3 } },
      { event: "text", data: { delta: "Alku" } },
      { event: "error", data: { code: "failed" } },
    ]);
    assertEquals(calls.admin, []);
  }
});

test("a run that never ends is given up after the time limit, and nothing is stored", async () => {
  let late: (e: PairingEvent) => void = () => {};
  const { call, calls } = setup({
    timeoutMs: 20,
    run: (_d, _i, emit) => {
      late = emit;
      return new Promise<never>(() => {});
    },
  });
  const got = await events(await call());
  assertEquals(got.map((e) => e.event), ["status", "error"]);
  assertEquals(got[1].data, { code: "failed" });
  assert(calls.runs[0].signal.aborted, "the run's signal is aborted");
  late({ type: "text", delta: "liian myöhään" }); // dropped, no throw
  assertEquals(calls.admin, []);
});

test("a failed save is error failed instead of done", async () => {
  const { call, calls } = setup({ saveError: "boom" });
  const got = await events(await call());
  assertEquals(got.at(-1), { event: "error", data: { code: "failed" } });
  assertEquals(got.some((e) => e.event === "done"), false);
  assertEquals(calls.admin.length, 1);
});

test("a save refused as too long is error too_long, so the member starts a new conversation", async (lines) => {
  const { call, calls } = setup({ saveError: "chat_too_long" });
  const got = await events(await call());
  assertEquals(got.at(-1), { event: "error", data: { code: "too_long" } });
  assertEquals(got.some((e) => e.event === "done"), false);
  assertEquals(calls.admin.length, 1);
  assertMatch(lines[0], /^pairing: failed why=too_long /);
});

test("an API 400 on a conversation with stored history is error too_long", async (lines) => {
  const earlier: Anthropic.MessageParam[] = [
    { role: "user", content: [{ type: "text", text: "aiempi" }] },
    { role: "assistant", content: [{ type: "text", text: "vastaus" }] },
  ];
  const { call, calls } = setup({
    open: { history: earlier, user_messages: 1 },
    run: () => Promise.reject(new PairingError("api", 400)),
  });
  const got = await events(
    await call({ message: MESSAGE, conversation_id: CHAT }),
  );
  assertEquals(got.at(-1), { event: "error", data: { code: "too_long" } });
  assertEquals(calls.admin, []);
  assertMatch(lines[0], /^pairing: failed why=api_400 /);
});

test("an API 400 on a first message, or another API status, is error failed", async (lines) => {
  const earlier: Anthropic.MessageParam[] = [
    { role: "user", content: [{ type: "text", text: "aiempi" }] },
  ];
  const cases: [Opts, string][] = [
    [{ run: () => Promise.reject(new PairingError("api", 400)) }, "api_400"],
    [{
      open: { history: earlier },
      run: () => Promise.reject(new PairingError("api", 529)),
    }, "api_529"],
    [{
      open: { history: earlier },
      run: () => Promise.reject(new PairingError("api")),
    }, "api"],
  ];
  for (const [o, why] of cases) {
    lines.length = 0;
    const { call } = setup(o);
    const got = await events(await call());
    assertEquals(got.at(-1), { event: "error", data: { code: "failed" } });
    assertMatch(lines[0], new RegExp(`^pairing: failed why=${why} `));
  }
});

test("the client going away aborts the run and nothing is stored", async (lines) => {
  let settled = false;
  const { call, calls } = setup({
    run: (_d, _i, _e, signal) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          settled = true;
          reject(new PairingError("timeout"));
        });
      }),
  });
  const r = await call();
  const reader = r.body!.getReader();
  await reader.read(); // status scan
  await reader.cancel();
  for (let i = 0; i < 50 && lines.length === 0; i++) {
    await new Promise((res) => setTimeout(res, 1));
  }
  assert(settled, "the run saw the abort");
  assert(calls.runs[0].signal.aborted);
  assertEquals(calls.admin, []);
  assertEquals(lines.length, 1);
  assertMatch(lines[0], /^pairing: failed why=cancelled /);
});

// ---------------------------------------------------------------- the log line

const LOG =
  /^pairing: (ok|failed) why=[A-Za-z0-9_]+ calls=\d+ ms=\d+ first_text_ms=-?\d+ in=\d+ out=\d+ cache=\d+ cache_write=\d+ cards=\d+ photo=[01]$/;

test("one log line per message, with counts and timings only", async (lines) => {
  const { call } = setup();
  await (await call()).text();
  assertEquals(lines.length, 1);
  assertMatch(lines[0], LOG);
  assertMatch(lines[0], /^pairing: ok why=proposals /);
  assertMatch(
    lines[0],
    / in=1200 out=340 cache=900 cache_write=4100 cards=1 photo=0$/,
  );
  assertMatch(lines[0], / first_text_ms=\d+ /);
  assertEquals(lines[0].includes(MESSAGE), false, "no message text");
  for (const name of WINE_NAMES) {
    assertEquals(lines[0].includes(name), false, `no wine name: ${name}`);
  }
  assertEquals(lines[0].includes("Lammas"), false, "no answer text");
});

test("a failure logs one line with its reason word and nothing sensitive", async (lines) => {
  for (
    const o of [
      { openError: "chat_limit" },
      { cellarError: true },
      { run: () => Promise.reject(new PairingError("max_tokens")) },
      { run: () => Promise.reject(new Error(`${MESSAGE} ${A.producer}`)) },
      { saveError: "boom" },
    ] as Opts[]
  ) {
    lines.length = 0;
    const { call } = setup(o);
    await (await call()).text();
    assertEquals(lines.length, 1, JSON.stringify(o));
    assertMatch(lines[0], LOG);
    assertMatch(lines[0], /^pairing: failed /);
    assertEquals(lines[0].includes(MESSAGE), false);
    for (const name of WINE_NAMES) assertEquals(lines[0].includes(name), false);
  }
});

test("the failure reason words", async (lines) => {
  const cases: [Opts, string][] = [
    [{ openError: "chat_limit" }, "limit"],
    [{ openError: "chat_too_long" }, "too_long"],
    [{ openError: "boom" }, "db_P0001"],
    [{ cellarError: true }, "db_XX000"],
    [
      { run: () => Promise.reject(new PairingError("max_tokens")) },
      "max_tokens",
    ],
    [{ run: () => new Promise<never>(() => {}), timeoutMs: 20 }, "timeout"],
    [{ saveError: "boom" }, "db_P0001"],
  ];
  for (const [o, why] of cases) {
    lines.length = 0;
    const { call } = setup(o);
    await (await call()).text();
    assertMatch(lines[0], new RegExp(`^pairing: failed why=${why} `));
  }
});

test("a failed run still logs the model calls and tokens it used", async (lines) => {
  const fakeStream = (usage: Partial<Anthropic.Usage>) => ({
    async *[Symbol.asyncIterator]() {},
    finalMessage: () =>
      Promise.resolve({ usage } as unknown as Anthropic.Message),
  });
  const { call, calls } = setup({
    stream: () =>
      fakeStream({
        input_tokens: 700,
        output_tokens: 50,
        cache_read_input_tokens: 600,
        cache_creation_input_tokens: 300,
      }),
    run: async (deps, _i, _e, signal) => {
      for (let i = 0; i < 2; i++) {
        const s = deps.stream({} as Anthropic.MessageStreamParams, { signal });
        for await (const _ of s) { /* no events */ }
        await s.finalMessage();
      }
      throw new PairingError("refusal");
    },
  });
  await (await call()).text();
  assertEquals(calls.streamed, 2);
  assertMatch(
    lines[0],
    /^pairing: failed why=refusal calls=2 .* in=1400 out=100 cache=1200 cache_write=600 cards=0 photo=0$/,
  );
});

test("the model stream gets the run's abort signal", async () => {
  let seen: AbortSignal | undefined;
  const { call, calls } = setup({
    stream: (_p, opts) => {
      seen = opts?.signal;
      throw new Error("stop");
    },
    run: (deps, _i, _e, signal) => {
      try {
        deps.stream({} as Anthropic.MessageStreamParams, { signal });
      } catch { /* the fake stream throws */ }
      return Promise.reject(new PairingError("api"));
    },
  });
  await (await call()).text();
  assertEquals(seen, calls.runs[0].signal);
});
