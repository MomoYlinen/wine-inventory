import { authenticate } from "./auth.ts";
import { corsHeaders } from "./cors.ts";
import type { Env } from "./env.ts";
import type { readLabel } from "./label_reader.ts";
import type { Db } from "./tools.ts";

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

const MSG = {
  badImage: "Kuva ei kelpaa. Kokeile uudelleen.",
  tooBig: "Kuva on liian suuri.",
  disabled: "Etiketin lukeminen ei ole käytössä.",
  limit: "Päivän lukuraja on täynnä. Täytä tiedot itse tai kokeile huomenna.",
  expired: "Kirjautuminen on vanhentunut. Kirjaudu uudelleen.",
  generic: "Jokin meni vikaan. Yritä uudelleen.",
  failed: "Etiketin lukeminen ei onnistunut. Yritä uudelleen.",
};

export interface ReadLabelDeps {
  verify: (token: string) => Promise<string | null>;
  dbFor: (token: string) => Db;
  read: typeof readLabel;
  today: () => string;
}

/** Reads the body, giving up as soon as more than MAX_BYTES has arrived. Returns null when too big. */
async function readBounded(req: Request): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = req.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The database error code only (never the message, which can carry values). */
const errCode = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && e.code
    ? String(e.code)
    : "unknown";

export async function handleReadLabel(
  req: Request,
  env: Env,
  deps: ReadLabelDeps,
): Promise<Response> {
  const cors = corsHeaders(req, env, "POST, OPTIONS");
  const reply = (
    body: unknown,
    status: number,
    extra: Record<string, string> = {},
  ) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json", ...extra },
    });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== "POST") return reply({ error: MSG.generic }, 405);

  const auth = await authenticate(req, deps.verify);
  if (!auth) return reply({ error: MSG.expired }, 401);

  const contentType = (req.headers.get("content-type") ?? "").split(";")[0]
    .trim().toLowerCase();
  if (!TYPES.includes(contentType)) return reply({ error: MSG.badImage }, 400);
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BYTES) {
    return reply({ error: MSG.tooBig }, 413);
  }
  const bytes = await readBounded(req);
  if (!bytes) return reply({ error: MSG.tooBig }, 413);
  if (bytes.length === 0) return reply({ error: MSG.badImage }, 400);

  if (!env.anthropicApiKey) return reply({ error: MSG.disabled }, 503);

  const db = deps.dbFor(auth.token);
  const counted = await db.rpc("count_label_read");
  if (counted.error) {
    if (counted.error.message.includes("read_limit")) {
      return reply({ error: MSG.limit }, 429);
    }
    console.error(
      `read-label: count_label_read failed, code ${errCode(counted.error)}`,
    );
    return reply({ error: MSG.failed }, 502);
  }

  let result;
  try {
    result = await deps.read(bytes, contentType, {
      apiKey: env.anthropicApiKey,
      fetchFn: fetch,
      today: deps.today(),
    });
  } catch {
    return reply({ error: MSG.failed }, 502);
  }
  if (result.status === "unreadable") {
    return reply({ status: "unreadable" }, 200);
  }

  const { wine, price } = result;
  const found = await db.rpc("find_wines", {
    p_query: `${wine.producer} ${wine.name ?? ""}`.trim(),
    p_vintage: wine.vintage ?? null,
    p_limit: 3,
  });
  type Row = {
    wine_id: string;
    producer: string;
    name: string;
    vintage: number | null;
    color: string;
    in_stock: number;
  };
  if (found.error) {
    console.error(
      `read-label: find_wines failed, code ${errCode(found.error)}`,
    );
  }
  const rows = found.error ? [] : (found.data as Row[] | null) ?? [];
  const candidates = rows
    .filter((r) =>
      r.vintage == null || wine.vintage == null || r.vintage === wine.vintage
    )
    .map((r) => ({
      wine_id: r.wine_id,
      producer: r.producer,
      name: r.name,
      vintage: r.vintage,
      color: r.color,
      in_stock: r.in_stock,
    }));
  const scanned = await db.rpc("scan_match", { p_wine: wine });
  if (scanned.error) {
    console.error(
      `read-label: scan_match failed, code ${errCode(scanned.error)}`,
    );
  }
  const match = scanned.error ? null : scanned.data ?? null;
  return reply({
    status: "read",
    wine,
    price,
    candidates,
    match,
    photo_page_url: result.photoPageUrl,
    label_box: result.labelBox,
  }, 200);
}
