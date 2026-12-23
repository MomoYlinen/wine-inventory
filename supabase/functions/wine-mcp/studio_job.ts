// Starts the search for a wine's studio photo, in the background after the wine was added. The search itself is
// the `studio-search` function. Design: docs/superpowers/specs/2026-12-23-auto-studio-photos-design.md
import type { WineFacts } from "../studio-search/photo_search.ts";
import type { Db } from "./db.ts";

/** What the search needs to know; sent to the `studio-search` function as JSON. */
export interface SearchJob {
  wineId: string;
  /** Who added the wine, for the edit history. */
  memberId: string;
  about: WineFacts;
  /** The wine's `label_photo_version` when the job was made. */
  version: string;
  /** Tried before the web is searched. */
  pageUrl: string | null;
}

export interface JobDeps {
  /** Acts as the member who added the wine. */
  db: Db;
  admin: Db;
  /** Has the search done; never throws. Null without an ANTHROPIC_API_KEY: then nothing is searched or counted. */
  search: ((job: SearchJob) => Promise<"stored" | "none">) | null;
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
export function why(e: unknown): string {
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

async function call(db: Db, fn: string, args?: Record<string, unknown>) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

export const report = (result: string, problem = "", rest = "") =>
  console.log(`studio-photo: ${result}${problem && ` (${problem})`}${rest && ` ${rest}`}`);

type Finish = () => Promise<"stored" | "none">;

/**
 * Counts the search and reads the wine. Answers how to go on, or null when there is nothing to do: no key, over
 * the limit, or a photo that stays.
 */
async function prepare(wineId: string, start: Start, deps: JobDeps): Promise<Finish | null> {
  const { db, admin, search } = deps;
  if (!search) return null;
  try {
    // read before the wine: a change in between makes this version old, and nothing is stored
    const version = await call(admin, "label_photo_version", { p_wine_id: wineId }) as string;
    const { wine } = await call(db, "get_wine", { p_wine_id: wineId }) as { wine: Record<string, unknown> };
    if ((wine.label_photo_path ?? null) !== start.replaces) throw new Error("has_photo");
    await call(db, "count_photo_fetch");
    return async () => {
      try {
        // Proves the caller is a member and gives the member's id.
        const token = await call(db, "create_photo_upload_token", { p_wine_id: wineId });
        const used = await call(admin, "consume_photo_upload_token", { p_token: token }) as { member_id: string }[];
        const memberId = used[0].member_id;
        return await search({ wineId, memberId, about: facts(wine), version, pageUrl: start.pageUrl });
      } catch (e) {
        report("none", why(e));
        return "none";
      }
    };
  } catch (e) {
    report("none", why(e));
    return null;
  }
}

/** The whole job, for a caller that waits for the result. Never throws. */
export async function runStudioJob(wineId: string, start: Start, deps: JobDeps): Promise<"stored" | "none"> {
  const finish = await prepare(wineId, start, deps);
  return finish ? await finish() : "none";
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
  const finish = await prepare(wineId, { pageUrl: null, replaces: null }, deps);
  if (finish) keepAlive(finish());
  return finish !== null;
}
