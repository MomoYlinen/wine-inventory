// Finds a studio photo for one wine: Claude searches, the `studio` function cuts the bottle out, Claude checks,
// and the photo is stored. Every failure just leaves the photo the wine has.
// Design: docs/superpowers/specs/2026-12-23-auto-studio-photos-design.md
import { fetchPhotos } from "../wine-mcp/photo_fetch.ts";
import type { MakeStudio } from "../wine-mcp/studio_client.ts";
import { report, type SearchJob, why } from "../wine-mcp/studio_job.ts";
import type { Db } from "../wine-mcp/db.ts";
import type { storeLabelPhotoIfUnchanged } from "../wine-mcp/upload.ts";
import { checkPhoto, type Create, noUsage, searchPhotos } from "./photo_search.ts";

/** The function may run for 150 s; the job stops well before that. */
const TIMEOUT_MS = 110_000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_CHECKS = 3;
/** What `fetchPhotos` throws about a page; anything else ends the job. */
const FETCH_CODES = new Set([
  "url_not_allowed",
  "no_image_found",
  "not_an_image",
  "image_too_large",
  "fetch_failed",
]);

export interface SearchDeps {
  admin: Db;
  fetchFn: typeof fetch;
  create: Create;
  studio: MakeStudio;
  store: typeof storeLabelPhotoIfUnchanged;
  timeoutMs?: number;
}

/**
 * Looks for a photo, gives it the studio look and stores it if nobody has touched the wine's photo, or
 * corrected which wine it is, since the job was made. Never throws.
 */
export async function searchStudioPhoto(job: SearchJob, deps: SearchDeps): Promise<"stored" | "none"> {
  const { about, pageUrl } = job;
  const began = Date.now();
  // A line at the start too: a worker that is stopped can't write one at the end.
  report("started");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("deadline")), deps.timeoutMs ?? TIMEOUT_MS);
  const { signal } = ctrl;
  const usage = noUsage();
  const model = { create: deps.create, signal, usage };
  const fetchFn = ((u: string | URL | Request, init?: RequestInit) =>
    deps.fetchFn(u, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
    })) as typeof fetch;
  const outcomes: string[] = [];
  let checks = 0, stored = false, problem = "";

  const tryPictures = async (url: string): Promise<string> => {
    signal.throwIfAborted();
    let code = "no_image_found";
    try {
      for await (const photo of fetchPhotos(url, fetchFn, MAX_BYTES)) {
        const made = await deps.studio(photo.bytes, signal);
        signal.throwIfAborted();
        if ("error" in made) {
          code = made.error;
          continue;
        }
        checks++;
        if (!(await checkPhoto(about, photo, made.preview, model))) {
          if (checks >= MAX_CHECKS) throw new Error("enough_checks");
          return "wrong"; // the page's other pictures are of the same bottle
        }
        stored = await deps.store(deps.admin, job.wineId, job.memberId, made.webp, "image/webp", "web", job.version);
        if (!stored) problem = "changed_meanwhile";
        return "ok";
      }
    } catch (e) {
      if (signal.aborted || !(e instanceof Error) || !FETCH_CODES.has(e.message)) throw e;
      return e.message;
    }
    return code;
  };
  /** "ok" ends the search: the photo was stored, or a member changed the wine meanwhile. */
  const tryPage = async (url: string): Promise<string> => {
    const outcome = await tryPictures(url);
    outcomes.push(outcome);
    return outcome;
  };

  try {
    const first = pageUrl ? await tryPage(pageUrl) : null;
    if (first !== "ok") {
      await searchPhotos(about, tryPage, model, pageUrl && first ? { url: pageUrl, outcome: first } : undefined);
    }
  } catch (e) {
    problem = signal.aborted ? "deadline" : why(e);
  } finally {
    clearTimeout(timer);
  }
  const result = stored ? "stored" : "none";
  report(
    result,
    problem,
    `pages=${outcomes.join(",") || "-"} checks=${checks} calls=${usage.calls} searches=${usage.searches} ` +
      `in=${usage.input} out=${usage.output} ms=${Date.now() - began}`,
  );
  return result;
}
