// POST /pairing: one message of the wine-pairing chat. The member and the message are checked first
// (plain JSON errors); after that the answer is a stream of server-sent events while the model loop
// runs, and the conversation is stored at the end. Nothing is stored when the member goes away.
import type Anthropic from "@anthropic-ai/sdk";
import { authenticate } from "./auth.ts";
import { corsHeaders } from "./cors.ts";
import type { Env } from "./env.ts";
import {
  type AgentDeps,
  buildSystem,
  PairingError,
  type PairingEvent,
  type runPairing,
} from "./pairing_agent.ts";
import {
  type CellarRow,
  displayName,
  freeze,
  type Frozen,
  shortIds,
  stockNote,
} from "./pairing_cellar.ts";
import { checkPhoto } from "./pairing_photo.ts";
import type { Db } from "./tools.ts";

const MAX_BODY = 700_000;
const MAX_MESSAGE = 500;
const TIMEOUT_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MSG = {
  generic: "Jokin meni vikaan. Yritä uudelleen.",
  expired: "Kirjautuminen on vanhentunut. Kirjaudu uudelleen.",
  disabled: "Viiniapuri ei ole käytössä.",
  bad: "Vastausta ei saatu. Yritä uudelleen.",
};

export interface PairingRouteDeps {
  verify: (token: string) => Promise<string | null>;
  dbFor: (token: string) => Db;
  /** Service role: only for storing the conversation. */
  admin: Db;
  run: typeof runPairing;
  stream: AgentDeps["stream"];
  now: () => number;
  timeoutMs?: number;
}

type ErrorCode = "limit" | "too_long" | "failed";

/** Ends the message with `error { code }`; `why` is the log word. */
class Stop extends Error {
  constructor(readonly why: string, readonly code: ErrorCode = "failed") {
    super(why);
  }
}

/** A failed database call, as a log word holding only the error code. */
const dbStop = (e: unknown) => {
  const code = typeof e === "object" && e !== null && "code" in e && e.code
    ? String(e.code).replace(/[^A-Za-z0-9]/g, "")
    : "";
  return new Stop(`db_${code || "unknown"}`);
};

/**
 * The request body as text, or null once it is longer than MAX_BODY or when it cannot be read to the end
 * (the member went away mid-upload).
 */
async function readSmall(req: Request): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_BODY) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return new TextDecoder().decode(all);
}

/**
 * The trimmed message, the conversation id and the photo (null when none), or null when the body is not
 * what we expect. The message may be empty only when a photo came with it.
 */
function parseBody(
  text: string | null,
):
  | { message: string; conversationId: string | null; photo: string | null }
  | null {
  if (!text) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const { message, conversation_id, photo: rawPhoto } = v as Record<
    string,
    unknown
  >;
  if (typeof message !== "string") return null;
  const photo = checkPhoto(rawPhoto);
  if (photo === undefined) return null;
  const trimmed = message.trim();
  const length = [...trimmed].length;
  if (length < (photo ? 0 : 1) || length > MAX_MESSAGE) return null;
  if (conversation_id == null) {
    return { message: trimmed, conversationId: null, photo };
  }
  if (typeof conversation_id !== "string" || !UUID.test(conversation_id)) {
    return null;
  }
  return { message: trimmed, conversationId: conversation_id, photo };
}

interface Chat {
  id: string;
  memberId: string;
  member: string;
  others: string[];
  cellar: Frozen | null;
  history: Anthropic.MessageParam[];
}

/** What `pairing_chat_open` returned, or null when it is not that shape. */
function parseChat(v: unknown): Chat | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.member_id !== "string") return null;
  const c = o.cellar as Frozen | null;
  const stored = c && typeof c === "object" && typeof c.text === "string" &&
      typeof c.stock === "object" && typeof c.names === "object"
    ? c
    : null;
  return {
    id: o.id,
    memberId: o.member_id,
    member: typeof o.member === "string" ? o.member : "",
    others: Array.isArray(o.others)
      ? o.others.filter((n): n is string => typeof n === "string")
      : [],
    cellar: stored,
    history: Array.isArray(o.history)
      ? o.history as Anthropic.MessageParam[]
      : [],
  };
}

export async function handlePairing(
  req: Request,
  env: Env,
  deps: PairingRouteDeps,
): Promise<Response> {
  const start = deps.now();
  const cors = corsHeaders(req, env, "POST, OPTIONS");
  const reply = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== "POST") return reply({ error: MSG.generic }, 405);

  const auth = await authenticate(req, deps.verify);
  if (!auth) return reply({ error: MSG.expired }, 401);
  if (!env.anthropicApiKey) return reply({ error: MSG.disabled }, 503);

  const input = parseBody(await readSmall(req));
  if (!input) return reply({ error: MSG.bad }, 400);
  const { message, conversationId, photo } = input;

  const db = deps.dbFor(auth.token);
  const ctrl = new AbortController();
  let cancelled = false;
  let closed = false;
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const encoder = new TextEncoder();

  const write = (event: string, data: unknown) => {
    if (closed) return;
    out.enqueue(
      encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
    );
  };
  const close = () => {
    if (closed) return;
    closed = true;
    out.close();
  };

  /** Settles like `p`, or gives up once the time limit is reached or the member has gone. */
  const gaveUp = new Promise<never>((_, reject) =>
    ctrl.signal.addEventListener(
      "abort",
      () => reject(new Stop(cancelled ? "cancelled" : "timeout")),
      { once: true },
    )
  );
  gaveUp.catch(() => {});
  const within = <T>(p: PromiseLike<T>): Promise<T> =>
    Promise.race([p, gaveUp]);

  const cellar = async (): Promise<CellarRow[]> => {
    const r = await db.rpc("pairing_cellar");
    if (r.error) throw dbStop(r.error);
    return (r.data as CellarRow[] | null) ?? [];
  };

  /** Model calls and tokens, counted as they happen so a failed message is logged with its cost too. */
  const tally = { calls: 0, input: 0, output: 0, cache: 0, cacheWrite: 0 };
  const stream: AgentDeps["stream"] = (params, options) => {
    tally.calls++;
    const s = deps.stream(params, options);
    return {
      [Symbol.asyncIterator]: () => s[Symbol.asyncIterator](),
      finalMessage: async () => {
        const m = await s.finalMessage();
        tally.input += m.usage?.input_tokens ?? 0;
        tally.output += m.usage?.output_tokens ?? 0;
        tally.cache += m.usage?.cache_read_input_tokens ?? 0;
        tally.cacheWrite += m.usage?.cache_creation_input_tokens ?? 0;
        return m;
      },
    };
  };

  async function answer(): Promise<void> {
    const timer = setTimeout(() => ctrl.abort(), deps.timeoutMs ?? TIMEOUT_MS);
    let firstText = -1;
    let outcome = "failed";
    let why = "unknown";
    let cards = 0;
    let hadHistory = false;
    try {
      const open = await within(
        db.rpc("pairing_chat_open", {
          p_id: conversationId,
          p_photo: photo !== null,
        }),
      );
      if (open.error) {
        const m = open.error.message ?? "";
        if (m.includes("chat_limit")) throw new Stop("limit", "limit");
        if (m.includes("chat_too_long")) throw new Stop("too_long", "too_long");
        throw dbStop(open.error);
      }
      const chat = parseChat(open.data);
      if (!chat) throw new Stop("db_shape");
      hadHistory = chat.history.length > 0;

      const rows = await within(cellar());
      write("status", { phase: "scan", total: rows.length });

      // Short ids over the live rows and the stored ones, so an id the model has already seen keeps
      // its form when a wine sharing its prefix has finished since.
      const stored = chat.cellar;
      const ids = shortIds([
        ...rows.map((r) => r.wine_id),
        ...Object.keys(stored?.stock ?? {}).filter((k) => UUID.test(k)),
      ]);
      const frozen = stored ?? freeze(rows, ids);
      const names = { ...frozen.names };
      for (const r of rows) names[ids.get(r.wine_id)!] ??= displayName(r);
      const note = stored ? stockNote(stored, rows, ids) : null;

      const emit = (e: PairingEvent) => {
        if (e.type === "text" && firstText < 0) firstText = deps.now() - start;
        const { type, ...data } = e;
        write(type, data);
      };
      const result = await within(deps.run(
        {
          stream,
          details: async (wineIds) => {
            const r = await db.rpc("pairing_wine_details", { p_ids: wineIds });
            if (r.error) throw dbStop(r.error);
            return r.data;
          },
          live: cellar,
        },
        {
          system: buildSystem(chat.member, chat.others, frozen.text),
          history: chat.history,
          photo,
          userText: [note, message].filter(Boolean).join("\n\n"),
          ids,
          names,
          total: rows.length,
        },
        emit,
        ctrl.signal,
      ));
      cards = result.cards;
      // The loop's own count is the same as the tally; it is the one source when the run succeeds.
      Object.assign(tally, {
        calls: result.calls,
        input: result.usage.input,
        output: result.usage.output,
        cache: result.usage.cacheRead,
        cacheWrite: result.usage.cacheWrite,
      });
      if (cancelled) throw new Stop("cancelled");

      clearTimeout(timer);
      const saved = await deps.admin.rpc("pairing_chat_save", {
        p_id: chat.id,
        p_member_id: chat.memberId,
        p_cellar: frozen,
        p_history: result.history,
        p_photo: photo !== null,
      });
      if (saved.error) {
        // The conversation outgrew the save cap: a retry would fail the same way after another paid run.
        if ((saved.error.message ?? "").includes("chat_too_long")) {
          throw new Stop("too_long", "too_long");
        }
        throw dbStop(saved.error);
      }
      write("done", { conversation_id: chat.id });
      outcome = "ok";
      why = result.outcome;
    } catch (e) {
      const status = e instanceof PairingError && e.status !== undefined
        ? String(e.status).replace(/\D/g, "")
        : "";
      why = cancelled
        ? "cancelled"
        : e instanceof Stop
        ? e.why
        : e instanceof PairingError
        ? (status ? `${e.why}_${status}` : e.why)
        : "error";
      // The API refusing a stored conversation (say, after a deploy changed the instructions or the model)
      // would refuse it again on every retry: the member is told to start a new conversation.
      const code: ErrorCode = e instanceof Stop
        ? e.code
        : e instanceof PairingError && e.status === 400 && hadHistory
        ? "too_long"
        : "failed";
      write("error", { code });
    } finally {
      clearTimeout(timer);
      const line = `pairing: ${outcome} why=${why} calls=${tally.calls} ms=${
        deps.now() - start
      } first_text_ms=${firstText} in=${tally.input} out=${tally.output} cache=${tally.cache} cache_write=${tally.cacheWrite} cards=${cards} photo=${
        photo ? 1 : 0
      }`;
      if (outcome === "ok") console.log(line);
      else console.error(line);
      close();
    }
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      out = controller;
      answer();
    },
    cancel() {
      cancelled = true;
      closed = true;
      ctrl.abort();
    },
  });

  return new Response(body, {
    status: 200,
    headers: {
      ...cors,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
