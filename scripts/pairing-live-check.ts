// Paid checks against the real Claude API. Both print timings and counts only; never the key,
// a token or the text of an answer.
//
// spike: does the answer written inside a tool call stream out as it is generated?
//
//   deno run --allow-net --allow-env \
//     --env-file=/path/to/supabase/.env.local \
//     --config supabase/functions/wine-mcp/deno.json \
//     scripts/pairing-live-check.ts spike
//
// timing: ten fixed Finnish questions (five first questions, then a follow-up in each of those
// conversations) against the locally served /pairing, as a throwaway local member. The local stack and
// `supabase functions serve wine-mcp --env-file ...` must be running; the function holds the key.
// Model calls come from the function's own log lines, so serve it with its output in a file and name
// that file in PAIRING_FUNCTION_LOG (without it the calls column shows "-").
//
//   deno run --allow-net --allow-env --allow-run=supabase --allow-read \
//     --config supabase/functions/wine-mcp/deno.json \
//     scripts/pairing-live-check.ts timing
//
// photos: every *.jpg in PAIRING_PHOTOS_DIR (default scripts/pairing-photos/, in name order; gitignored) is
// sent as the first message of its own conversation, with the text of the .txt file of the same name as the
// message when there is one, then one follow-up ("Entä jotain muuta?") in the same conversation. With at least
// four photos, one more conversation sends the first four as four messages, then the follow-up. Same local
// guard and setup as timing; PAIRING_FUNCTION_LOG is required here (the tokens come from the function's log).
// It prints timings, the answer text and the proposed wines' names (the photos are your own test photos), and
// deletes the conversations it made.
//
// timing and photos print each message's model calls and tokens (in, out, cache read, cache write) from the
// function's log line, and their medians for first messages and for follow-ups. A cost is printed only when
// all four prices are given, in USD per million tokens: PAIRING_PRICE_IN, PAIRING_PRICE_OUT,
// PAIRING_PRICE_CACHE_READ and PAIRING_PRICE_CACHE_WRITE (take them from the current price list).
//
//   deno run --allow-net --allow-env --allow-run=supabase --allow-read \
//     --config supabase/functions/wine-mcp/deno.json \
//     scripts/pairing-live-check.ts photos
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { encodeBase64 } from "@std/encoding/base64";

const MODEL = "claude-opus-5-5";
const MIN_DELTAS = 5;
const MIN_SPREAD_MS = 300;

const SYSTEM =
  `Olet kotitalouden viinikellarin pariutusavustaja. Vastaa suomeksi ja kutsu aina työkalua show_proposals.
Kellarissa on nyt nämä viinit:
1. Château Marlowe Reserve 2016, Bordeaux, punainen, 3 pulloa
2. Valle Alta Malbec 2019, Mendoza, punainen, 6 pulloa
3. Domaine des Brumes Chablis 2021, Chablis, valkoinen, 2 pulloa
4. Cantina Rossa Barolo 2015, Piemonte, punainen, 1 pullo
5. Weingut Lindner Riesling Kabinett 2022, Mosel, valkoinen, 4 pulloa
6. Maison Étoile Brut NV, Champagne, kupliva, 2 pulloa`;

const TOOL = {
  name: "show_proposals",
  description:
    "Näytä vastaus ja enintään kolme ehdotusta kellarista. Kirjoita vastaus kenttään answer.",
  eager_input_streaming: true,
  input_schema: {
    type: "object",
    properties: {
      answer: { type: "string", description: "Vastaus jäsenelle" },
      proposals: {
        type: "array",
        items: {
          type: "object",
          properties: {
            wine: { type: "string" },
            label: { type: "string" },
            reason: { type: "string" },
          },
          required: ["wine", "label", "reason"],
        },
      },
      follow_ups: { type: "array", items: { type: "string" } },
    },
    required: ["answer", "proposals", "follow_ups"],
  },
};

async function spike(apiKey: string) {
  const client = new Anthropic({ apiKey });
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);

  let firstEvent: number | null = null;
  const deltas: { at: number; len: number }[] = [];

  // deno-lint-ignore no-explicit-any
  const params: any = {
    model: MODEL,
    max_tokens: 4096,
    output_config: { effort: "low" },
    system: SYSTEM,
    tools: [TOOL],
    messages: [{
      role: "user",
      content: "Teen tänään picanhaa, mitä avataan?",
    }],
  };
  const stream = client.messages.stream(params);

  for await (const event of stream) {
    if (firstEvent === null) firstEvent = ms();
    if (
      event.type === "content_block_delta" &&
      event.delta.type === "input_json_delta"
    ) {
      deltas.push({ at: ms(), len: event.delta.partial_json.length });
    }
  }
  const final = await stream.finalMessage();
  const total = ms();

  const first = deltas.length ? deltas[0].at : null;
  const last = deltas.length ? deltas[deltas.length - 1].at : null;
  const spread = first !== null && last !== null ? last - first : 0;

  console.log(`ms to first event: ${firstEvent}`);
  console.log(`ms to first input_json_delta: ${first}`);
  console.log(`input_json_delta count: ${deltas.length}`);
  console.log(`ms between first and last delta: ${spread}`);
  console.log(`total ms: ${total}`);
  console.log(`stop_reason: ${final.stop_reason}`);
  console.log(`usage: ${JSON.stringify(final.usage)}`);
  console.log(
    `delta timeline (ms:len): ${
      deltas.map((d) => `${d.at}:${d.len}`).join(" ")
    }`,
  );
  const ok = deltas.length >= MIN_DELTAS && spread >= MIN_SPREAD_MS;
  console.log(`ANSWER STREAMS: ${ok ? "yes" : "no"}`);
}

// ---- timing ----

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
const FIRST_QUESTIONS = [
  "Teen tänään picanhaa grillissä, mitä avataan?",
  "Mikä viini sopii kalakeitolle?",
  "Tarvitsen jotain kevyttä alkuillaksi terassille.",
  "Mikä pitäisi juoda pian?",
  "Illalliseksi tulee lammasta ja uunijuureksia, ehdota jotain.",
];
const FOLLOW_UPS = [
  "Entä jos haluan jotain edullisempaa?",
  "Onko tähän kuohuvaa vaihtoehtoa?",
  "Mikä näistä on vanhin?",
  "Entä jos ruoka onkin kasvisruokaa?",
  "Mitä juotaisiin jälkiruoan kanssa?",
];
// Targets, in ms (medians): status, first words, done; follow-ups finish within followUpDone.
const TARGET = {
  status: 1000,
  firstText: 5000,
  done: 12000,
  followUpDone: 5000,
};

/** What the function's log line says one message used. */
interface Usage {
  calls: number;
  in: number;
  out: number;
  cache: number;
  cacheWrite: number;
}

interface Timing {
  kind: "first" | "follow-up";
  status: number | null;
  firstText: number | null;
  done: number | null;
  /** null when no function log is given or it has no line for this message. */
  usage: Usage | null;
  cards: boolean;
  text: string;
  wines: string[];
  outcome: string;
  conversationId: string | null;
}

/** The median without rounding (for money). */
const medianExact = (xs: (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** The median, rounded to a whole number (ms, tokens). */
const median = (xs: (number | null)[]): number | null => {
  const v = medianExact(xs);
  return v === null ? null : Math.round(v);
};

async function localStack(): Promise<
  { url: string; anon: string; service: string }
> {
  let anon = Deno.env.get("E2E_ANON_KEY");
  let service = Deno.env.get("E2E_SERVICE_ROLE_KEY");
  const url = Deno.env.get("E2E_SUPABASE_URL") ?? "http://127.0.0.1:54321";
  if (!anon || !service) {
    const out = await new Deno.Command("supabase", {
      args: ["status", "-o", "env"],
      env: {
        PATH: `${Deno.env.get("HOME")}/.docker/bin:${Deno.env.get("PATH")}`,
      },
      stdout: "piped",
      stderr: "null",
    }).output();
    const text = new TextDecoder().decode(out.stdout);
    const get = (k: string) =>
      new RegExp(`^${k}="?([^"\\n]+)"?$`, "m").exec(text)?.[1];
    anon ??= get("ANON_KEY");
    service ??= get("SERVICE_ROLE_KEY");
  }
  if (!anon || !service) {
    throw new Error("could not read the local stack keys (is it running?)");
  }
  return { url, anon, service };
}

const LOG_LINE =
  /pairing: \w+ why=\S+ calls=(\d+) .*?\bin=(\d+) out=(\d+) cache=(\d+) cache_write=(\d+)/g;

/** The last `pairing:` line the function logged since `offset` of its log file; null when there is none. */
async function usageSince(
  logPath: string | undefined,
  offset: number,
): Promise<Usage | null> {
  if (!logPath) return null;
  await new Promise((r) => setTimeout(r, 400)); // the function logs just after it closes the stream
  const text = new TextDecoder().decode(
    (await Deno.readFile(logPath)).subarray(offset),
  );
  const last = [...text.matchAll(LOG_LINE)].at(-1);
  if (!last) return null;
  const [calls, input, out, cache, cacheWrite] = last.slice(1).map(Number);
  return { calls, in: input, out, cache, cacheWrite };
}

/** USD per million tokens. */
interface Prices {
  in: number;
  out: number;
  cacheRead: number;
  cacheWrite: number;
}

const PRICE_VARS = {
  in: "PAIRING_PRICE_IN",
  out: "PAIRING_PRICE_OUT",
  cacheRead: "PAIRING_PRICE_CACHE_READ",
  cacheWrite: "PAIRING_PRICE_CACHE_WRITE",
} as const;

/** The four prices from the environment, or null unless all four are given as numbers of zero or more. */
function prices(): Prices | null {
  const out: Partial<Prices> = {};
  for (const [k, name] of Object.entries(PRICE_VARS)) {
    const raw = Deno.env.get(name)?.trim();
    const v = raw ? Number(raw) : NaN;
    if (!Number.isFinite(v) || v < 0) return null;
    out[k as keyof Prices] = v;
  }
  return out as Prices;
}

const cost = (u: Usage, p: Prices) =>
  (u.in * p.in + u.out * p.out + u.cache * p.cacheRead +
    u.cacheWrite * p.cacheWrite) / 1_000_000;

const usd = (v: number | null) => (v === null ? "-" : `$${v.toFixed(4)}`);

/** One message's model calls, tokens and (with prices) cost, on one line. */
function usageLine(u: Usage | null, p: Prices | null): string {
  if (!u) return "calls - (no log line)";
  return `calls ${u.calls}, in ${u.in}, out ${u.out}, cache ${u.cache}, cache_write ${u.cacheWrite}${
    p ? `, ${usd(cost(u, p))}` : ""
  }`;
}

/** Median tokens (and cost) per message, for first messages and for follow-ups. */
function printUsageMedians(results: Timing[], p: Prices | null) {
  for (const kind of ["first", "follow-up"] as const) {
    const us = results.filter((r) => r.kind === kind).flatMap((r) =>
      r.usage ? [r.usage] : []
    );
    const m = (f: (u: Usage) => number) => median(us.map(f));
    console.log(
      `median per ${kind} message (${us.length}): calls ${
        m((u) => u.calls) ?? "-"
      }, in ${m((u) => u.in) ?? "-"}, out ${m((u) => u.out) ?? "-"}, cache ${
        m((u) => u.cache) ?? "-"
      }, cache_write ${m((u) => u.cacheWrite) ?? "-"}${
        p
          ? `, ${
            usd(
              us.length ? medianExact(us.map((u) => cost(u, p))) : null,
            )
          }`
          : ""
      }`,
    );
  }
  if (!p) {
    console.log(
      `prices were not given (${
        Object.values(PRICE_VARS).join(", ")
      }, USD per million tokens), so no cost is shown`,
    );
  }
}

async function ask(
  fnUrl: string,
  token: string,
  message: string,
  conversationId: string | null,
  kind: Timing["kind"],
  logPath: string | undefined,
  photo?: string,
): Promise<Timing> {
  const logOffset = logPath ? (await Deno.stat(logPath)).size : 0;
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const r: Timing = {
    kind,
    status: null,
    firstText: null,
    done: null,
    usage: null,
    cards: false,
    text: "",
    wines: [],
    outcome: "cut",
    conversationId,
  };
  const res = await fetch(`${fnUrl}/pairing`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(
      photo === undefined
        ? { message, conversation_id: conversationId }
        : { message, conversation_id: conversationId, photo },
    ),
  });
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel();
    r.outcome = `http ${res.status}`;
    return r;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const seen = (block: string) => {
    const name = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    if (
      name === "status" && r.status === null && data &&
      JSON.parse(data).phase === "scan"
    ) r.status = ms();
    else if (name === "text") {
      if (r.firstText === null) r.firstText = ms();
      if (data) r.text += JSON.parse(data).delta ?? "";
    } else if (name === "proposals" && data) {
      const cards: {
        producer?: string;
        name?: string;
        vintage?: number | null;
      }[] = JSON.parse(data).cards ?? [];
      r.cards = cards.length > 0;
      r.wines = cards.map((c) =>
        [c.producer, c.name, c.vintage].filter((x) => x != null && x !== "")
          .join(" ")
      );
    } else if (name === "done" && data) {
      r.done = ms();
      r.outcome = "ok";
      r.conversationId = JSON.parse(data).conversation_id;
    } else if (name === "error") {
      r.outcome = `error ${data ? JSON.parse(data).code : ""}`;
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    for (
      let end = buffer.indexOf("\n\n");
      end !== -1;
      end = buffer.indexOf("\n\n")
    ) {
      seen(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
    }
  }
  r.usage = await usageSince(logPath, logOffset);
  return r;
}

/** The throwaway member's name: the model is told who is asking, so a person's name reads naturally. */
const MEMBER_NAME = "Testaaja";

/**
 * Runs `run` as a throwaway local member and removes everything it created afterwards. Refuses to start
 * against anything but the local stack. `label` names the mode in the refusal and in the member's e-mail.
 */
async function withLocalMember<T>(
  label: string,
  run: (
    ctx: { fnUrl: string; token: string; logPath: string | undefined },
  ) => Promise<T>,
): Promise<T> {
  const { url, anon, service } = await localStack();
  if (!LOCAL.test(url)) {
    console.error(
      `${label} runs against the local stack only (http://127.0.0.1 or http://localhost)`,
    );
    Deno.exit(1);
  }
  const fnUrl = `${url}/functions/v1/wine-mcp`;
  const logPath = Deno.env.get("PAIRING_FUNCTION_LOG");
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const suffix = crypto.randomUUID().slice(0, 8);
  const password = crypto.randomUUID() + "Aa1!";
  const email = `${label}-${suffix}@test.local`;
  let userId: string | null = null;
  let memberId: string | null = null;
  let householdId: string | null = null;
  let cleaned = false;
  // Removes everything the run created; each step is checked and a failure names only the step.
  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    const steps: [string, () => PromiseLike<{ error: unknown }>][] = [];
    if (memberId) {
      const id = memberId;
      steps.push(
        [
          "pairing_chats",
          () => admin.from("pairing_chats").delete().eq("member_id", id),
        ],
        [
          "label_reads",
          () => admin.from("label_reads").delete().eq("member_id", id),
        ],
        ["members", () => admin.from("members").delete().eq("id", id)],
      );
    }
    if (householdId) {
      const id = householdId;
      steps.push([
        "households",
        () => admin.from("households").delete().eq("id", id),
      ]);
    }
    if (userId) {
      const id = userId;
      steps.push(["auth user", () => admin.auth.admin.deleteUser(id)]);
    }
    for (const [name, step] of steps) {
      try {
        if ((await step()).error) console.error(`cleanup failed: ${name}`);
      } catch {
        console.error(`cleanup failed: ${name}`);
      }
    }
  };
  const onInterrupt = async () => {
    console.error("interrupted, cleaning up");
    await cleanup();
    Deno.exit(130);
  };
  Deno.addSignalListener("SIGINT", onInterrupt);
  try {
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (created.error) throw created.error;
    userId = created.data.user.id;
    const household = await admin.from("households").insert({
      name: `${label} ${suffix}`,
    }).select().single();
    if (household.error) throw household.error;
    householdId = household.data.id;
    const member = await admin.from("members").insert({
      user_id: userId,
      name: MEMBER_NAME,
      household_id: householdId,
    }).select().single();
    if (member.error) throw member.error;
    memberId = member.data.id;

    const session = await createClient(url, anon, {
      auth: { persistSession: false },
    }).auth
      .signInWithPassword({ email, password });
    if (session.error) throw session.error;
    return await run({
      fnUrl,
      token: session.data.session!.access_token,
      logPath,
    });
  } finally {
    Deno.removeSignalListener("SIGINT", onInterrupt);
    await cleanup();
  }
}

async function timing() {
  const results: Timing[] = [];
  let stopped: string | null = null;
  await withLocalMember("timing", async ({ fnUrl, token, logPath }) => {
    // A paid run stops at the first question that did not get a normal answer.
    const conversations: (string | null)[] = [];
    for (let i = 0; i < FIRST_QUESTIONS.length + FOLLOW_UPS.length; i++) {
      const follow = i >= FIRST_QUESTIONS.length;
      const k = i - FIRST_QUESTIONS.length;
      const r = await ask(
        fnUrl,
        token,
        follow ? FOLLOW_UPS[k] : FIRST_QUESTIONS[i],
        follow ? conversations[k] : null,
        follow ? "follow-up" : "first",
        logPath,
      );
      results.push(r);
      if (!follow) conversations.push(r.conversationId);
      if (r.outcome !== "ok") {
        stopped = `stopped at question ${i + 1} of 10: ${r.outcome}`;
        break;
      }
    }
  });
  if (stopped) {
    console.error(stopped);
    Deno.exit(1);
  }

  const cell = (n: number | null) => (n === null ? "-" : String(n)).padStart(7);
  console.log(
    "#  kind       status  1st text      done  calls  cards  outcome",
  );
  results.forEach((r, i) => {
    console.log(
      `${String(i + 1).padStart(2)} ${r.kind.padEnd(9)} ${cell(r.status)} ${
        cell(r.firstText)
      } ${cell(r.done)} ${cell(r.usage?.calls ?? null).padStart(6)}  ${
        r.cards ? "yes  " : "no   "
      }  ${r.outcome}`,
    );
  });
  const firsts = results.filter((r) => r.kind === "first");
  const follows = results.filter((r) => r.kind === "follow-up");
  const med = {
    status: median(results.map((r) => r.status)),
    firstText: median(results.map((r) => r.firstText)),
    done: median(firsts.map((r) => r.done)),
    followUpDone: median(follows.map((r) => r.done)),
  };
  const verdict = (
    v: number | null,
    limit: number,
  ) => (v !== null && v <= limit ? "ok" : "MISSED");
  console.log(
    `median ms to status scan (all ten): ${med.status} (target < ${TARGET.status}) ${
      verdict(med.status, TARGET.status - 1)
    }`,
  );
  console.log(
    `median ms to first text (all ten): ${med.firstText} (target <= ${TARGET.firstText}) ${
      verdict(med.firstText, TARGET.firstText)
    }`,
  );
  console.log(
    `median ms to done (first questions): ${med.done} (target <= ${TARGET.done}) ${
      verdict(med.done, TARGET.done)
    }`,
  );
  console.log(
    `median ms to done (follow-ups): ${med.followUpDone} (target <= ${TARGET.followUpDone}) ${
      verdict(med.followUpDone, TARGET.followUpDone)
    }`,
  );
  const p = prices();
  results.forEach((r, i) =>
    console.log(`${String(i + 1).padStart(2)} ${usageLine(r.usage, p)}`)
  );
  printUsageMedians(results, p);
}

// ---- photos ----

const PHOTO_FOLLOW_UP = "Entä jotain muuta?";
const MAX_PHOTO_BYTES = 500_000;

interface PhotoFile {
  name: string;
  base64: string;
  message: string;
}

/** Reads and checks every photo before any request is made; exits with a clear message when one is unusable. */
async function readPhotos(dir: string): Promise<PhotoFile[]> {
  const names: string[] = [];
  try {
    for await (const e of Deno.readDir(dir)) {
      if (e.isFile && /\.jpg$/i.test(e.name)) names.push(e.name);
    }
  } catch {
    console.error(`cannot read the photo folder ${dir}`);
    Deno.exit(1);
  }
  names.sort();
  if (names.length === 0) {
    console.error(`no .jpg files in ${dir}`);
    Deno.exit(1);
  }
  const files: PhotoFile[] = [];
  for (const name of names) {
    const bytes = await Deno.readFile(`${dir}/${name}`);
    if (
      bytes.length < 3 || bytes[0] !== 0xff || bytes[1] !== 0xd8 ||
      bytes[2] !== 0xff
    ) {
      console.error(`${name} is not a JPEG`);
      Deno.exit(1);
    }
    if (bytes.length > MAX_PHOTO_BYTES) {
      console.error(
        `${name} is ${bytes.length} bytes; the limit is ${MAX_PHOTO_BYTES}`,
      );
      Deno.exit(1);
    }
    let message = "";
    try {
      message =
        (await Deno.readTextFile(`${dir}/${name.replace(/\.jpg$/i, ".txt")}`))
          .trim();
    } catch { /* no text file: the photo goes alone */ }
    files.push({ name, base64: encodeBase64(bytes), message });
  }
  return files;
}

async function photos() {
  if (!Deno.env.get("PAIRING_FUNCTION_LOG")) {
    console.error(
      "photos needs PAIRING_FUNCTION_LOG: serve the function with its output in a file and name that file, so the run can report the tokens and cost of each message",
    );
    Deno.exit(1);
  }
  const dir = Deno.env.get("PAIRING_PHOTOS_DIR") ?? "scripts/pairing-photos";
  const files = await readPhotos(dir);
  /** `inMedians` is false for the four-photo conversation, whose later messages carry earlier photos. */
  const results: { label: string; t: Timing; inMedians: boolean }[] = [];
  let stopped: string | null = null;
  await withLocalMember("photos", async ({ fnUrl, token, logPath }) => {
    for (const f of files) {
      const first = await ask(
        fnUrl,
        token,
        f.message,
        null,
        "first",
        logPath,
        f.base64,
      );
      results.push({ label: `${f.name} (photo)`, t: first, inMedians: true });
      if (first.outcome !== "ok") {
        stopped = `stopped at ${f.name}: ${first.outcome}`;
        return;
      }
      const follow = await ask(
        fnUrl,
        token,
        PHOTO_FOLLOW_UP,
        first.conversationId,
        "follow-up",
        logPath,
      );
      results.push({
        label: `${f.name} (follow-up)`,
        t: follow,
        inMedians: true,
      });
      if (follow.outcome !== "ok") {
        stopped = `stopped at the follow-up of ${f.name}: ${follow.outcome}`;
        return;
      }
    }
    // A full conversation: four photos as four messages, then the follow-up.
    if (files.length < 4) return;
    let conversationId: string | null = null;
    for (const [i, f] of files.slice(0, 4).entries()) {
      const t = await ask(
        fnUrl,
        token,
        f.message,
        conversationId,
        i === 0 ? "first" : "follow-up",
        logPath,
        f.base64,
      );
      results.push({
        label: `four photos ${i + 1}/4: ${f.name} (photo)`,
        t,
        inMedians: false,
      });
      if (t.outcome !== "ok") {
        stopped = `stopped at photo ${
          i + 1
        } of the four-photo conversation: ${t.outcome}`;
        return;
      }
      conversationId = t.conversationId;
    }
    const t = await ask(
      fnUrl,
      token,
      PHOTO_FOLLOW_UP,
      conversationId,
      "follow-up",
      logPath,
    );
    results.push({ label: "four photos (follow-up)", t, inMedians: false });
    if (t.outcome !== "ok") {
      stopped =
        `stopped at the follow-up of the four-photo conversation: ${t.outcome}`;
    }
  });
  const p = prices();
  for (const { label, t } of results) {
    console.log(
      `${label}: 1st text ${t.firstText ?? "-"} ms, done ${
        t.done ?? "-"
      } ms, ${t.outcome}`,
    );
    console.log(`  ${usageLine(t.usage, p)}`);
    console.log(`  answer: ${t.text || "-"}`);
    console.log(`  wines: ${t.wines.length ? t.wines.join("; ") : "-"}`);
  }
  if (stopped) {
    console.error(stopped);
    Deno.exit(1);
  }
  const counted = results.filter((r) => r.inMedians).map((r) => r.t);
  console.log(
    `median ms to first text: ${median(counted.map((t) => t.firstText))}`,
  );
  console.log(`median ms to done: ${median(counted.map((t) => t.done))}`);
  printUsageMedians(counted, p);
  if (results.some((r) => !r.inMedians)) {
    console.log(
      "(the medians leave out the four-photo conversation: its later messages carry the earlier photos)",
    );
  }
}

const mode = Deno.args[0];
if (mode === "timing") {
  await timing();
  Deno.exit(0);
}
if (mode === "photos") {
  await photos();
  Deno.exit(0);
}
const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY is missing");
  Deno.exit(1);
}
if (mode === "spike") {
  await spike(apiKey);
} else {
  console.error("usage: pairing-live-check.ts spike | timing | photos");
  Deno.exit(1);
}
