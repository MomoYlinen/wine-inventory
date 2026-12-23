// Finds a studio photo for one wine, in the background after the wine was added. Every failure just
// leaves the photo the wine has. Design: docs/superpowers/specs/2026-12-23-auto-studio-photos-design.md
import { fetchPhotos } from "./photo_fetch.ts";
import { checkPhoto, type Create, noUsage, searchPhotos, type WineFacts } from "./photo_search.ts";
import type { MakeStudio } from "./studio_client.ts";
import type { Db } from "./tools.ts";
import type { storeLabelPhotoIfUnchanged } from "./upload.ts";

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

export interface JobDeps {
  /** Acts as the member who added the wine. */
  db: Db;
  admin: Db;
  fetchFn: typeof fetch;
  /** Null without an ANTHROPIC_API_KEY: then nothing is searched, checked or stored. */
  create: Create | null;
  studio: MakeStudio;
  store: typeof storeLabelPhotoIfUnchanged;
  timeoutMs?: number;
}

/** The wine as the label says it, for the search and the check. */
function facts(wine: Record<string, unknown>): WineFacts {
  const out: Record<string, unknown> = {};
  for (const k of ["producer", "name", "vintage", "color", "country", "region", "appellation"]) {
    if (wine[k] !== null && wine[k] !== undefined) out[k] = wine[k];
  }
  return out as unknown as WineFacts;
}

/** Why it failed, for the log: a code, the error's class, or what the API said. Never an address or a name. */
function why(e: unknown): string {
  if (!(e instanceof Error)) return "unknown";
  const api = e as { status?: unknown; error?: { error?: { type?: unknown; message?: unknown } } };
  if (typeof api.status === "number") {
    const said = api.error?.error;
    return `HTTP ${api.status} ${said?.type ?? ""}: ${String(said?.message ?? "").slice(0, 200)}`;
  }
  return /^[a-z_]+$/.test(e.message) ? e.message : e.name;
}

/** Where the search starts, and the only photo it may replace. */
export interface Start {
  /** The page the label reader found, if any: tried before the web is searched. */
  pageUrl: string | null;
  /** The label the app stored by itself just now, or null when it stored none. Any other photo is a member's choice. */
  replaces: string | null;
}

interface Prepared {
  wineId: string;
  about: WineFacts;
  version: string;
  create: Create;
}

async function call(db: Db, fn: string, args?: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

const report = (result: string, problem = "", rest = "") =>
  console.log(`studio-photo: ${result}${problem && ` (${problem})`}${rest && ` ${rest}`}`);

/** Counts the search and reads the wine. Null when there is nothing to do: no key, over the limit, or a photo that stays. */
async function prepare(wineId: string, replaces: string | null, deps: JobDeps): Promise<Prepared | null> {
  const { create, db, admin } = deps;
  if (!create) return null;
  try {
    // read before the wine: a change in between makes this version old, and nothing is stored
    const version = await call(admin, "label_photo_version", { p_wine_id: wineId }) as string;
    const { wine } = await call(db, "get_wine", { p_wine_id: wineId }) as { wine: Record<string, unknown> };
    if ((wine.label_photo_path ?? null) !== replaces) throw new Error("has_photo");
    await call(db, "count_photo_fetch");
    return { wineId, about: facts(wine), version, create };
  } catch (e) {
    report("none", why(e));
    return null;
  }
}

/**
 * Looks for a photo, gives it the studio look and stores it if nobody has touched the wine's photo, or
 * corrected which wine it is, since `prepare`. Never throws.
 */
async function search(job: Prepared, pageUrl: string | null, deps: JobDeps): Promise<"stored" | "none"> {
  const { about } = job;
  const began = Date.now();
  // A line at the start too: a worker that is stopped can't write one at the end.
  report("started");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("deadline")), deps.timeoutMs ?? TIMEOUT_MS);
  const { signal } = ctrl;
  const usage = noUsage();
  const model = { create: job.create, signal, usage };
  const fetchFn = ((u: string | URL | Request, init?: RequestInit) =>
    deps.fetchFn(u, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
    })) as typeof fetch;
  const outcomes: string[] = [];
  let checks = 0, stored = false, problem = "", memberId = "";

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
        stored = await deps.store(deps.admin, job.wineId, memberId, made.webp, "image/webp", "web", job.version);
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
    // Proves the caller is a member and gives the member's id for the edit history.
    const token = await call(deps.db, "create_photo_upload_token", { p_wine_id: job.wineId });
    const used = await call(deps.admin, "consume_photo_upload_token", { p_token: token }) as { member_id: string }[];
    memberId = used[0].member_id;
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

/** The whole job, for a caller that waits for the result. Never throws. */
export async function runStudioJob(wineId: string, start: Start, deps: JobDeps): Promise<"stored" | "none"> {
  const job = await prepare(wineId, start.replaces, deps);
  return job ? await search(job, start.pageUrl, deps) : "none";
}

/**
 * Starts the job for a wine that has no photo and leaves it running (`keepAlive`). Answers whether a search
 * began, so that the chat only says so when it did. Never throws.
 */
export async function startStudioJob(
  wineId: string,
  deps: JobDeps,
  keepAlive: (job: Promise<unknown>) => void,
): Promise<boolean> {
  const job = await prepare(wineId, null, deps);
  if (job) keepAlive(search(job, null, deps));
  return job !== null;
}
