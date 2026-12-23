import { createClient } from "@supabase/supabase-js";
import type { Env } from "./env.ts";
import type { Db } from "./tools.ts";
import { corsHeaders } from "./cors.ts";
import { friendlyError } from "./errors.ts";

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/heic": "heic",
};
const MAX_BYTES = 10 * 1024 * 1024;

export type PhotoKind = "web" | "own";

/** When the photo may be stored: always, only on a wine without one, or only while the wine is at `version`. */
type When = "always" | "if_empty" | { version: string };

/**
 * Uploads the file and points the wine at it. Every upload gets its own file: a replaced photo stays
 * in storage (so it can be put back), and a cached copy of the old picture is never served for the
 * new one. Answers null when the wine kept the photo it has (see `When`).
 */
async function put(
  admin: Db,
  wineId: string,
  memberId: string,
  bytes: Uint8Array,
  contentType: string,
  kind: PhotoKind,
  when: When,
): Promise<string | null> {
  const ext = EXT[contentType];
  if (!ext) throw new Error("not_an_image");
  const key = `${wineId}-${Date.now()}.${ext}`;
  const bucket = admin.storage.from("labels");
  const { error } = await bucket.upload(key, bytes, {
    contentType,
    upsert: false,
  });
  if (error) throw new Error(error.message);
  const photo = {
    p_wine_id: wineId,
    p_path: key,
    p_member_id: memberId,
    p_kind: kind,
  };
  const res = typeof when === "object"
    ? await admin.rpc("replace_label_photo", {
      ...photo,
      p_version: when.version,
    })
    : await admin.rpc("set_label_photo", {
      ...photo,
      ...(when === "if_empty" ? { p_only_if_empty: true } : {}),
    });
  if (res.error) throw new Error(res.error.message);
  if (when !== "always" && res.data === false) {
    // The wine got a photo in the meantime. This file was never shown anywhere: take it away again.
    try {
      await bucket.remove([key]);
    } catch { /* an unused file is harmless */ }
    return null;
  }
  return key;
}

/** Store a photo for a wine, replacing the one it had. Returns the object key inside the `labels` bucket. */
export async function storeLabelPhoto(
  admin: Db,
  wineId: string,
  memberId: string,
  bytes: Uint8Array,
  contentType: string,
  kind: PhotoKind,
): Promise<string> {
  return (await put(admin, wineId, memberId, bytes, contentType, kind, "always"))!;
}

/**
 * Store a photo only for a wine that has none (the automatic photo after adding a wine must not
 * replace one the member chose meanwhile). Returns its object key, or null when the wine kept the one it has.
 */
export async function storeLabelPhotoIfEmpty(
  admin: Db,
  wineId: string,
  memberId: string,
  bytes: Uint8Array,
  contentType: string,
  kind: PhotoKind,
): Promise<string | null> {
  return await put(admin, wineId, memberId, bytes, contentType, kind, "if_empty");
}

/**
 * Store a photo only while the wine is still at `version` (from `label_photo_version`): the studio photo that
 * was searched for in the background must not replace one a member chose, removed or put back meanwhile, nor
 * land on a wine that was corrected to another one. Answers whether it was stored.
 */
export async function storeLabelPhotoIfUnchanged(
  admin: Db,
  wineId: string,
  memberId: string,
  bytes: Uint8Array,
  contentType: string,
  kind: PhotoKind,
  version: string,
): Promise<boolean> {
  return (await put(admin, wineId, memberId, bytes, contentType, kind, { version })) !== null;
}

export async function handleUpload(req: Request, env: Env): Promise<Response> {
  const cors = corsHeaders(req, env, "POST, OPTIONS");
  const reply = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);

  const query = new URL(req.url).searchParams;
  const token = query.get("t") ?? "";
  // The app's automatic photo after adding a wine: never over a photo the wine already has.
  const onlyIfEmpty = query.get("only_if_empty") === "1";
  const contentType = (req.headers.get("content-type") ?? "").split(";")[0]
    .trim().toLowerCase();
  if (!EXT[contentType]) {
    return reply({ error: friendlyError("not_an_image") }, 400);
  }
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BYTES) {
    return reply({ error: friendlyError("image_too_large") }, 400);
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length === 0) {
    return reply({ error: friendlyError("not_an_image") }, 400);
  }
  if (bytes.length > MAX_BYTES) {
    return reply({ error: friendlyError("image_too_large") }, 400);
  }

  const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false },
  });
  try {
    const { data, error } = await admin.rpc("consume_photo_upload_token", {
      p_token: token,
    });
    if (error) throw new Error(error.message);
    const row = (data as { wine_id: string; member_id: string }[])[0];
    const path = await (onlyIfEmpty ? storeLabelPhotoIfEmpty : storeLabelPhoto)(
      admin as unknown as Db,
      row.wine_id,
      row.member_id,
      bytes,
      contentType,
      "own",
    );
    // null: the wine kept the photo it has (only_if_empty)
    return reply({ ok: true, path }, 200);
  } catch (e) {
    return reply({ error: friendlyError((e as Error).message) }, 400);
  }
}
