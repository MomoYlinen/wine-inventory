// Asks the `studio` function to make a studio photo from a shop photo (see ../studio/handler.ts).
import type { Env } from "./env.ts";

export type StudioResult =
  | { webp: Uint8Array; preview: Uint8Array }
  /** Why not: a StudioCode from ../studio/studio.ts, or "failed" when the function gave up. */
  | { error: string };

export type MakeStudio = (bytes: Uint8Array, signal?: AbortSignal) => Promise<StudioResult>;

const TIMEOUT_MS = 20_000;

export function studioClient(env: Env, fetchFn: typeof fetch = fetch): MakeStudio {
  return async (bytes, signal) => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const res = await fetchFn(`${env.supabaseUrl}/functions/v1/studio`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.serviceRoleKey}`, "content-type": "application/octet-stream" },
        body: bytes as Uint8Array<ArrayBuffer>,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (res.status === 422) {
        const { error } = await res.json() as { error?: unknown };
        return { error: typeof error === "string" ? error : "failed" };
      }
      if (!res.ok) {
        await res.body?.cancel();
        console.error(`studio: HTTP ${res.status}`);
        return { error: "failed" };
      }
      const b = new Uint8Array(await res.arrayBuffer());
      const n = b.length > 4 ? new DataView(b.buffer).getUint32(0) : 0;
      if (n === 0 || b.length <= 4 + n) return { error: "failed" };
      return { preview: b.slice(4, 4 + n), webp: b.slice(4 + n) };
    } catch (e) {
      console.error(`studio: ${e instanceof Error ? e.name : "error"}`);
      return { error: "failed" };
    }
  };
}
