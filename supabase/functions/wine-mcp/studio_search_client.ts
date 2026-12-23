// Hands a search to the `studio-search` function and waits for it (see ../studio-search/handler.ts).
import type { Env } from "./env.ts";
import type { SearchJob } from "./studio_job.ts";

/** A little more than the search's own limit. */
const TIMEOUT_MS = 120_000;

/**
 * Never throws. The runtime gives a worker 2 s of computing time for all the searches it handles and stops it
 * after that; those searches are handed over once more, and get a new worker. A photo can't be stored twice:
 * the wine's version has changed when the first one was.
 */
export function studioSearchClient(
  env: Env,
  fetchFn: typeof fetch = fetch,
): (job: SearchJob) => Promise<"stored" | "none"> {
  return async (job) => {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
      try {
        const res = await fetchFn(`${env.supabaseUrl}/functions/v1/studio-search`, {
          method: "POST",
          headers: { authorization: `Bearer ${env.serviceRoleKey}`, "content-type": "application/json" },
          body: JSON.stringify(job),
          signal,
        });
        if (res.ok) return (await res.json() as { stored?: unknown }).stored === true ? "stored" : "none";
        await res.body?.cancel();
        console.error(`studio-search: HTTP ${res.status}`);
        if (res.status < 500) break;
      } catch (e) {
        console.error(`studio-search: ${e instanceof Error ? e.name : "error"}`);
      }
    }
    return "none";
  };
}
