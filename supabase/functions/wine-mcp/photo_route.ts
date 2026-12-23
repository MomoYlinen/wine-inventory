// POST /photo-from-url: a studio photo for a wine from a web page the label reader found.
// Only app versions from before /studio-photo call it. If the site refuses, is slow, or its picture can't
// get the studio look, the answer is 502 and the app falls back to its own cropped photo.
import { authenticate } from "./auth.ts";
import { corsHeaders } from "./cors.ts";
import type { Env } from "./env.ts";
import { cleanPhotoPageUrl } from "./label_reader.ts";
import type { fetchPhoto } from "./photo_fetch.ts";
import type { MakeStudio } from "./studio_client.ts";
import type { Db } from "./tools.ts";
import type { storeLabelPhotoIfEmpty } from "./upload.ts";

const MAX_BODY = 2048;
const FETCH_TIMEOUT_MS = 15_000;
/** Web photos are shown small on a phone: a bigger file is refused, and the app uses the member's own picture. */
const WEB_PHOTO_MAX_BYTES = 3 * 1024 * 1024;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MSG = {
  failed: "Kuvaa ei voitu hakea.",
  expired: "Kirjautuminen on vanhentunut. Kirjaudu uudelleen.",
  generic: "Jokin meni vikaan. Yritä uudelleen.",
};

export interface PhotoRouteDeps {
  verify: (token: string) => Promise<string | null>;
  dbFor: (token: string) => Db;
  admin: Db;
  fetchFn: typeof fetch;
  fetchPhoto: typeof fetchPhoto;
  studio: MakeStudio;
  store: typeof storeLabelPhotoIfEmpty;
  timeoutMs?: number;
}

/** The request body as text, or null once it is longer than MAX_BODY. */
export async function readSmall(req: Request): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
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
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return new TextDecoder().decode(all);
}

/** The wine id and a safe https URL, or null when the body is not what we expect. */
function parseBody(
  text: string | null,
): { wineId: string; url: string } | null {
  if (!text) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const { wine_id, url } = v as Record<string, unknown>;
  if (typeof wine_id !== "string" || !UUID.test(wine_id)) return null;
  const clean = cleanPhotoPageUrl(url);
  return clean ? { wineId: wine_id, url: clean } : null;
}

const TIMEOUT = new Error("timeout");

/** What went wrong, as a fixed word: a snake_case code or the error's class, never the URL. */
const why = (e: unknown) =>
  e === TIMEOUT
    ? "timeout"
    : e instanceof Error
    ? (/^[a-z_]+$/.test(e.message) ? e.message : e.name)
    : "unknown";

export async function handlePhotoFromUrl(
  req: Request,
  env: Env,
  deps: PhotoRouteDeps,
): Promise<Response> {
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

  const input = parseBody(await readSmall(req));
  if (!input) return reply({ error: MSG.failed }, 400);

  const db = deps.dbFor(auth.token);
  const counted = await db.rpc("count_photo_fetch");
  if (counted.error) {
    const limit = counted.error.message === "fetch_limit";
    if (!limit) console.error("photo-from-url: count_photo_fetch failed");
    return reply({ error: MSG.failed }, limit ? 429 : 502);
  }

  // The token proves the caller is a member and the wine exists; consuming it gives the member id.
  const token = await db.rpc("create_photo_upload_token", {
    p_wine_id: input.wineId,
  });
  if (token.error || typeof token.data !== "string") {
    return reply({ error: MSG.failed }, 400);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(
    () => ctrl.abort(),
    deps.timeoutMs ?? FETCH_TIMEOUT_MS,
  );
  const gaveUp = new Promise<never>((_, reject) =>
    ctrl.signal.addEventListener("abort", () => reject(TIMEOUT))
  );
  const fetchWithLimit =
    ((u: string | URL | Request, init?: RequestInit) =>
      deps.fetchFn(u, { ...init, signal: ctrl.signal })) as typeof fetch;
  try {
    const photo = await Promise.race([
      deps.fetchPhoto(input.url, fetchWithLimit, WEB_PHOTO_MAX_BYTES),
      gaveUp,
    ]);
    const made = await Promise.race([
      deps.studio(photo.bytes, ctrl.signal),
      gaveUp,
    ]);
    if ("error" in made) throw new Error(made.error);
    const used = await deps.admin.rpc("consume_photo_upload_token", {
      p_token: token.data,
    });
    const row = (used.data as { wine_id: string; member_id: string }[] | null)
      ?.[0];
    if (used.error || !row) throw new Error("token");
    await deps.store(
      deps.admin,
      row.wine_id,
      row.member_id,
      made.webp,
      "image/webp",
      "web",
    );
    return reply({ ok: true }, 200);
  } catch (e) {
    console.error(`photo-from-url failed: ${why(e)}`);
    return reply({ error: MSG.failed }, 502);
  } finally {
    clearTimeout(timer);
  }
}
