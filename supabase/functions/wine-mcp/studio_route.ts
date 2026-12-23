// POST /studio-photo { wine_id, page_url?, replaces? }: find a studio photo for a wine the app just added.
// `replaces` is the label the app stored a moment ago; a wine with any other photo keeps it.
// It takes up to two minutes. The job goes on when the app is closed; an app that is still open hears
// whether a photo was stored, so that it can refresh.
import { authenticate } from "./auth.ts";
import { corsHeaders } from "./cors.ts";
import type { Env } from "./env.ts";
import { cleanPhotoPageUrl } from "./label_reader.ts";
import { readSmall, UUID } from "./photo_route.ts";
import type { Start } from "./studio_job.ts";

const MSG = {
  failed: "Kuvaa ei voitu hakea.",
  expired: "Kirjautuminen on vanhentunut. Kirjaudu uudelleen.",
  generic: "Jokin meni vikaan. Yritä uudelleen.",
};

export interface StudioRouteDeps {
  verify: (token: string) => Promise<string | null>;
  /** Runs the job as the member the token belongs to; never throws (see studio_job.ts). */
  run: (
    token: string,
    wineId: string,
    start: Start,
  ) => Promise<"stored" | "none">;
  /** Keeps the function running until the promise settles, also when the caller has gone. */
  keepAlive: (job: Promise<unknown>) => void;
}

/** The wine and where to start, or null when there is no usable wine id. */
function parse(text: string | null): { wineId: string; start: Start } | null {
  let v: unknown;
  try {
    v = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  const { wine_id, page_url, replaces } = (v ?? {}) as Record<string, unknown>;
  if (typeof wine_id !== "string" || !UUID.test(wine_id)) return null;
  return {
    wineId: wine_id,
    start: {
      pageUrl: cleanPhotoPageUrl(page_url),
      replaces: typeof replaces === "string" ? replaces : null,
    },
  };
}

export async function handleStudioPhoto(
  req: Request,
  env: Env,
  deps: StudioRouteDeps,
): Promise<Response> {
  const cors = corsHeaders(req, env, "POST, OPTIONS");
  const reply = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (req.method !== "POST") return reply({ error: MSG.generic }, 405);
  const auth = await authenticate(req, deps.verify);
  if (!auth) return reply({ error: MSG.expired }, 401);
  const input = parse(await readSmall(req));
  if (!input) return reply({ error: MSG.failed }, 400);

  const job = deps.run(auth.token, input.wineId, input.start);
  deps.keepAlive(job);
  return reply({ stored: (await job) === "stored" }, 200);
}
