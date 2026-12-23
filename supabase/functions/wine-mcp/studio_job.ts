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

/**
 * Looks for a photo (first on `pageUrl`, the page the label reader found, if any), gives it the studio look
 * and stores it if the wine's photo is still the one it had when the job began. Never throws.
 */
export async function runStudioJob(
  wineId: string,
  pageUrl: string | null,
  deps: JobDeps,
): Promise<"stored" | "none"> {
  const { create } = deps;
  if (!create) return "none";
  const began = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("deadline")), deps.timeoutMs ?? TIMEOUT_MS);
  const { signal } = ctrl;
  const usage = noUsage();
  const outcomes: string[] = [];
  let checks = 0, stored = false, problem = "";
  try {
    const call = async (db: Db, fn: string, args?: Record<string, unknown>) => {
      const { data, error } = await db.rpc(fn, args);
      if (error) throw new Error(error.message);
      return data;
    };
    await call(deps.db, "count_photo_fetch");
    const { wine } = await call(deps.db, "get_wine", { p_wine_id: wineId }) as { wine: Record<string, unknown> };
    const about = facts(wine);
    const before = (wine.label_photo_path ?? null) as string | null;
    // Proves the caller is a member and gives the member's id for the edit history.
    const token = await call(deps.db, "create_photo_upload_token", { p_wine_id: wineId });
    const [{ member_id }] = await call(deps.admin, "consume_photo_upload_token", { p_token: token }) as {
      member_id: string;
    }[];

    const model = { create, signal, usage };
    const fetchFn = ((u: string | URL | Request, init?: RequestInit) =>
      deps.fetchFn(u, {
        ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
      })) as typeof fetch;

    /** "ok" ends the search: the photo was stored, or a member changed it meanwhile. */
    const tryPage = async (url: string): Promise<string> => {
      const outcome = await tryPictures(url);
      outcomes.push(outcome);
      return outcome;
    };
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
          stored = await deps.store(deps.admin, wineId, member_id, made.webp, "image/webp", "web", before);
          if (!stored) problem = "changed_meanwhile";
          return "ok";
        }
      } catch (e) {
        if (signal.aborted || !(e instanceof Error) || !FETCH_CODES.has(e.message)) throw e;
        return e.message;
      }
      return code;
    };

    if (!(pageUrl && await tryPage(pageUrl) === "ok")) {
      await searchPhotos(about, tryPage, model);
    }
  } catch (e) {
    problem = signal.aborted ? "deadline" : why(e);
  } finally {
    clearTimeout(timer);
  }
  console.log(
    `studio-photo: ${stored ? "stored" : "none"}${problem ? ` (${problem})` : ""} pages=${outcomes.join(",") || "-"} checks=${checks} ` +
      `calls=${usage.calls} searches=${usage.searches} in=${usage.input} out=${usage.output} ms=${Date.now() - began}`,
  );
  return stored ? "stored" : "none";
}
