import type { Env } from "./env.ts";

/** CORS headers for the browser-facing routes: echo the request's Origin when it is allowed, else the first allowed one. */
export function corsHeaders(
  req: Request,
  env: Env,
  methods: string,
): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  return {
    "Access-Control-Allow-Origin": env.webOrigins.includes(origin)
      ? origin
      : env.webOrigins[0],
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Vary": "Origin",
  };
}
