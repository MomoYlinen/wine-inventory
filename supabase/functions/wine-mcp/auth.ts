import { createClient } from "@supabase/supabase-js";
import type { Env } from "./env.ts";

export function protectedResourceMetadata(env: Env) {
  return {
    resource: env.functionUrl,
    authorization_servers: [`${env.publicSupabaseUrl.replace(/\/+$/, "")}/auth/v1`],
    bearer_methods_supported: ["header"],
  };
}

export function unauthorized(env: Env): Response {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: {
      "Content-Type": "application/json",
      "WWW-Authenticate":
        `Bearer resource_metadata="${env.functionUrl}/.well-known/oauth-protected-resource"`,
    },
  });
}

export async function authenticate(
  req: Request,
  verify: (token: string) => Promise<string | null>,
): Promise<{ token: string; userId: string } | null> {
  const header = req.headers.get("Authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  const userId = await verify(token);
  return userId ? { token, userId } : null;
}

export function supabaseVerifier(env: Env): (token: string) => Promise<string | null> {
  const client = createClient(env.supabaseUrl, env.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return async (token) => {
    try {
      const { data, error } = await client.auth.getClaims(token);
      if (error || !data?.claims?.sub) return null;
      return data.claims.sub as string;
    } catch {
      return null;
    }
  };
}
