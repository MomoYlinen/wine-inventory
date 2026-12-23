// POST a SearchJob, get `{ stored }` when the search is over, up to two minutes later. Only for our own functions:
// the caller sends the service role key. A function of its own, because a search can use much of the 2 s of
// computing time a worker has: it must not stop the chat, the label reader or a wine being saved.
import { isServiceCall } from "../wine-mcp/service_call.ts";
import type { SearchJob } from "../wine-mcp/studio_job.ts";

export interface HandlerDeps {
  serviceKey: string;
  /** Null without an ANTHROPIC_API_KEY. */
  search: ((job: SearchJob) => Promise<"stored" | "none">) | null;
  /** Keeps the function running until the promise settles, also when the caller has gone. */
  keepAlive: (job: Promise<unknown>) => void;
}

export async function handleSearch(req: Request, deps: HandlerDeps): Promise<Response> {
  const no = (error: string, status: number) => Response.json({ error }, { status });
  if (req.method !== "POST") return no("method", 405);
  if (!isServiceCall(req, deps.serviceKey)) return no("unauthorized", 401);
  if (!deps.search) return no("no_key", 400);
  let job: SearchJob;
  try {
    job = await req.json();
  } catch {
    return no("body", 400);
  }
  if (!job?.wineId || !job.memberId || !job.about || !job.version) return no("body", 400);
  const search = deps.search(job);
  deps.keepAlive(search);
  return Response.json({ stored: (await search) === "stored" });
}
