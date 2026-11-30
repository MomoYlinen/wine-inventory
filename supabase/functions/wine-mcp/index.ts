import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { loadEnv } from "./env.ts";
import {
  authenticate,
  protectedResourceMetadata,
  supabaseVerifier,
  unauthorized,
} from "./auth.ts";
import { handleMcp } from "./server.ts";
import { handleReadLabel } from "./read_label_route.ts";
import { helsinkiDate, readLabel } from "./label_reader.ts";
import { handleUpload, storeLabelPhotoIfEmpty } from "./upload.ts";
import { handlePhotoFromUrl } from "./photo_route.ts";
import { fetchPhoto } from "./photo_fetch.ts";
import { handlePairing } from "./pairing_route.ts";
import { runPairing } from "./pairing_agent.ts";
import type { Db } from "./tools.ts";

const env = loadEnv();
const verify = supabaseVerifier(env);
/** Built only when the key is set; without it /pairing answers 503 before any model call. */
const anthropic = env.anthropicApiKey
  ? new Anthropic({ apiKey: env.anthropicApiKey })
  : null;

const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

/** Path after the function name: "/wine-mcp/health" → "/health", "/wine-mcp" → "/". */
export function subPath(url: string): string {
  const p = new URL(url).pathname;
  const i = p.indexOf("/wine-mcp");
  const rest = i >= 0 ? p.slice(i + "/wine-mcp".length) : p;
  return rest === "" ? "/" : rest.replace(/\/+$/, "") || "/";
}

Deno.serve(async (req) => {
  const path = subPath(req.url);

  if (req.method === "GET" && path === "/health") {
    const anon = createClient(env.supabaseUrl, env.anonKey, {
      auth: { persistSession: false },
    });
    const { error } = await anon.rpc("health_ping");
    return error ? json({ ok: false }, 503) : json({ ok: true });
  }

  if (
    req.method === "GET" && path === "/.well-known/oauth-protected-resource"
  ) {
    return json(protectedResourceMetadata(env), 200, {
      "Access-Control-Allow-Origin": "*",
    });
  }

  if (path === "/upload") return handleUpload(req, env);

  if (path === "/read-label") {
    return handleReadLabel(req, env, {
      verify,
      dbFor: (token) =>
        createClient(env.supabaseUrl, env.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { headers: { Authorization: `Bearer ${token}` } },
        }) as unknown as Db,
      read: readLabel,
      today: () => helsinkiDate(),
    });
  }

  if (path === "/photo-from-url") {
    return handlePhotoFromUrl(req, env, {
      verify,
      dbFor: (token) =>
        createClient(env.supabaseUrl, env.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { headers: { Authorization: `Bearer ${token}` } },
        }) as unknown as Db,
      admin: createClient(env.supabaseUrl, env.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      }) as unknown as Db,
      fetchFn: fetch,
      fetchPhoto,
      store: storeLabelPhotoIfEmpty,
    });
  }

  if (path === "/pairing") {
    return handlePairing(req, env, {
      verify,
      dbFor: (token) =>
        createClient(env.supabaseUrl, env.anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { headers: { Authorization: `Bearer ${token}` } },
        }) as unknown as Db,
      admin: createClient(env.supabaseUrl, env.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      }) as unknown as Db,
      run: runPairing,
      stream: (p, o) => {
        if (!anthropic) throw new Error("no_key");
        return anthropic.messages.stream(p, o);
      },
      now: () => Date.now(),
    });
  }

  if (path !== "/") return json({ error: "not_found" }, 404);

  const auth = await authenticate(req, verify);
  if (!auth) return unauthorized(env);

  const db = createClient(env.supabaseUrl, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${auth.token}` } },
  });
  const admin = createClient(env.supabaseUrl, env.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return handleMcp(req, {
    db: db as unknown as Db,
    admin: admin as unknown as Db,
    env,
    fetchFn: fetch,
  });
});
