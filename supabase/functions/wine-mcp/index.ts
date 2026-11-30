import { createClient } from "@supabase/supabase-js";
import { loadEnv } from "./env.ts";
import { authenticate, protectedResourceMetadata, supabaseVerifier, unauthorized } from "./auth.ts";

const env = loadEnv();
const verify = supabaseVerifier(env);

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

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
    const anon = createClient(env.supabaseUrl, env.anonKey, { auth: { persistSession: false } });
    const { error } = await anon.rpc("health_ping");
    return error ? json({ ok: false }, 503) : json({ ok: true });
  }

  if (req.method === "GET" && path === "/.well-known/oauth-protected-resource") {
    return json(protectedResourceMetadata(env), 200, { "Access-Control-Allow-Origin": "*" });
  }

  const auth = await authenticate(req, verify);
  if (!auth) return unauthorized(env);

  return json({ error: "not_found" }, 404);
});
