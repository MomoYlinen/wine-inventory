// POST a shop photo (the bytes of a JPEG, PNG or WebP), get the studio photo back. Only for our own
// functions: the caller sends the service role key. A function of its own, so that every picture gets
// its own 2 s of computing and one that is too much for it cannot stop the job that asked.
import { isServiceCall } from "../wine-mcp/service_call.ts";
import { makeStudio, StudioError } from "./studio.ts";

const MAX_BYTES = 3 * 1024 * 1024;

/**
 * 200: four bytes with the preview's length, the preview, then the finished photo (both WebP).
 * 422: `{ error }` with why this picture can't become a studio photo (see StudioCode).
 */
export async function handleStudio(
  req: Request,
  serviceKey: string,
): Promise<Response> {
  const no = (error: string, status: number) =>
    Response.json({ error }, { status });
  if (req.method !== "POST") return no("method", 405);
  if (!isServiceCall(req, serviceKey)) return no("unauthorized", 401);
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BYTES) {
    return no("too_big", 422);
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_BYTES) return no("too_big", 422);
  try {
    const studio = await makeStudio(bytes);
    const preview = await studio.preview();
    const webp = await studio.webp();
    const body = new Uint8Array(4 + preview.length + webp.length);
    new DataView(body.buffer).setUint32(0, preview.length);
    body.set(preview, 4);
    body.set(webp, 4 + preview.length);
    return new Response(body, {
      headers: { "content-type": "application/octet-stream" },
    });
  } catch (e) {
    if (e instanceof StudioError) return no(e.code, 422);
    console.error(`studio failed: ${e instanceof Error ? e.name : "unknown"}`);
    return no("failed", 500);
  }
}
