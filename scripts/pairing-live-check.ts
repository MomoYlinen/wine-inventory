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
import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";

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

interface Timing {
  kind: "first" | "follow-up";
  status: number | null;
  firstText: number | null;
  done: number | null;
  calls: number | null;
  cards: boolean;
  outcome: string;
  conversationId: string | null;
}

const median = (xs: (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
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

/** Model calls the function logged since `offset` of its log file; null when no log is given. */
async function callsSince(
  logPath: string | undefined,
  offset: number,
): Promise<number | null> {
  if (!logPath) return null;
  await new Promise((r) => setTimeout(r, 400)); // the function logs just after it closes the stream
  const text = new TextDecoder().decode(
    (await Deno.readFile(logPath)).subarray(offset),
  );
  const all = [...text.matchAll(/pairing: \w+ why=\S+ calls=(\d+)/g)];
  return all.length ? Number(all[all.length - 1][1]) : null;
}

async function ask(
  fnUrl: string,
  token: string,
  message: string,
  conversationId: string | null,
  kind: Timing["kind"],
  logPath: string | undefined,
): Promise<Timing> {
  const logOffset = logPath ? (await Deno.stat(logPath)).size : 0;
  const t0 = performance.now();
  const ms = () => Math.round(performance.now() - t0);
  const r: Timing = {
    kind,
    status: null,
    firstText: null,
    done: null,
    calls: null,
    cards: false,
    outcome: "cut",
    conversationId,
  };
  const res = await fetch(`${fnUrl}/pairing`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ message, conversation_id: conversationId }),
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
    else if (name === "text" && r.firstText === null) r.firstText = ms();
    else if (name === "proposals" && data) {
      r.cards = (JSON.parse(data).cards?.length ?? 0) > 0;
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
  r.calls = await callsSince(logPath, logOffset);
  return r;
}

async function timing() {
  const { url, anon, service } = await localStack();
  if (!LOCAL.test(url)) {
    console.error(
      "timing runs against the local stack only (http://127.0.0.1 or http://localhost)",
    );
    Deno.exit(1);
  }
  const fnUrl = `${url}/functions/v1/wine-mcp`;
  const logPath = Deno.env.get("PAIRING_FUNCTION_LOG");
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const suffix = crypto.randomUUID().slice(0, 8);
  const password = crypto.randomUUID() + "Aa1!";
  const email = `timing-${suffix}@test.local`;
  let userId: string | null = null;
  let memberId: string | null = null;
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
    if (userId) {
      const id = userId;
      steps.push(["auth user", () => admin.auth.admin.deleteUser(id)]);
    }
    for (const [name, run] of steps) {
      try {
        if ((await run()).error) console.error(`cleanup failed: ${name}`);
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

  const results: Timing[] = [];
  let stopped: string | null = null;
  try {
    const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (created.error) throw created.error;
    userId = created.data.user.id;
    const member = await admin.from("members").insert({
      user_id: userId,
      name: "Timing",
    }).select().single();
    if (member.error) throw member.error;
    memberId = member.data.id;

    const session = await createClient(url, anon, {
      auth: { persistSession: false },
    }).auth
      .signInWithPassword({ email, password });
    if (session.error) throw session.error;
    const token = session.data.session!.access_token;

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
  } finally {
    Deno.removeSignalListener("SIGINT", onInterrupt);
    await cleanup();
  }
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
      } ${cell(r.done)} ${cell(r.calls).padStart(6)}  ${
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
  console.log(`median model calls: ${median(results.map((r) => r.calls))}`);
}

const mode = Deno.args[0];
if (mode === "timing") {
  await timing();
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
  console.error("usage: pairing-live-check.ts spike | timing");
  Deno.exit(1);
}
