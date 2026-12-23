// Asks the `studio` function to make a studio photo from a shop photo (see ../studio/handler.ts).
import type { Env } from "./env.ts";

export type StudioResult =
  | { webp: Uint8Array; preview: Uint8Array }
  /** Why not: a StudioCode from ../studio/studio.ts, or "failed" when the function gave up. */
  | { error: string };

export type MakeStudio = (bytes: Uint8Array, signal?: AbortSignal) => Promise<StudioResult>;

const TIMEOUT_MS = 20_000;

/**
 * Never throws. A call that fails is made once more: the runtime gives a worker 2 s of computing time for all
 * the pictures it handles and stops it after that (546, or a connection cut in the middle of the answer); the
 * next call gets a new worker.
 */
export function studioClient(env: Env, fetchFn: typeof fetch = fetch): MakeStudio {
  return async (bytes, signal) => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const either = signal ? AbortSignal.any([signal, timeout]) : timeout;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchFn(`${env.supabaseUrl}/functions/v1/studio`, {
          method: "POST",
          headers: { authorization: `Bearer ${env.serviceRoleKey}`, "content-type": "application/octet-stream" },
          body: bytes as Uint8Array<ArrayBuffer>,
          signal: either,
        });
        if (res.status === 422) {
          const { error } = await res.json() as { error?: unknown };
          return { error: typeof error === "string" ? error : "failed" };
        }
        if (res.ok) {
          const b = new Uint8Array(await res.arrayBuffer());
          const n = b.length > 4 ? new DataView(b.buffer).getUint32(0) : 0;
          if (n > 0 && b.length > 4 + n) return { preview: b.slice(4, 4 + n), webp: b.slice(4 + n) };
        }
        await res.body?.cancel();
        console.error(`studio: HTTP ${res.status}${res.ok ? ", unreadable answer" : ""}`);
      } catch (e) {
        console.error(`studio: ${e instanceof Error ? e.name : "error"}`);
      }
      if (either.aborted) break;
    }
    return { error: "failed" };
  };
}
