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

/** Store a label photo for a wine. Returns the object key inside the `labels` bucket. */
export async function storeLabelPhoto(
  admin: Db,
  wineId: string,
  memberId: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<string> {
  const ext = EXT[contentType];
  if (!ext) throw new Error("not_an_image");
  const key = `${wineId}.${ext}`;
  const bucket = admin.storage.from("labels");
  const { error } = await bucket.upload(key, bytes, {
    contentType,
    upsert: true,
  });
  if (error) throw new Error(error.message);
  // Drop the same wine's photo under another extension, if any.
  const others = Object.values(EXT).filter((e) => e !== ext).map((e) =>
    `${wineId}.${e}`
  );
  await bucket.remove(others).catch(() => {});
  const res = await admin.rpc("set_label_photo", {
    p_wine_id: wineId,
    p_path: key,
    p_member_id: memberId,
  });
  if (res.error) throw new Error(res.error.message);
  return key;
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

  const token = new URL(req.url).searchParams.get("t") ?? "";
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
    await storeLabelPhoto(
      admin as unknown as Db,
      row.wine_id,
      row.member_id,
      bytes,
      contentType,
    );
    return reply({ ok: true }, 200);
  } catch (e) {
    return reply({ error: friendlyError((e as Error).message) }, 400);
  }
}
