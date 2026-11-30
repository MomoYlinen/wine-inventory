export interface Env {
  /** URL this function uses to reach Supabase (internal inside the local stack). */
  supabaseUrl: string;
  /** Public Supabase URL, used for the OAuth authorization server address. */
  publicSupabaseUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  /** Public URL of this function, e.g. https://<ref>.supabase.co/functions/v1/wine-mcp */
  functionUrl: string;
  uploadPageUrl: string;
  /** First allowed web origin (kept for single-origin callers). */
  webOrigin: string;
  /** All allowed web origins, from the comma-separated WEB_ORIGIN. */
  webOrigins: string[];
  /** Optional: label reading is off (503) without it. */
  anthropicApiKey?: string;
}

export function loadEnv(
  get: (k: string) => string | undefined = (k) => Deno.env.get(k),
): Env {
  const missing: string[] = [];
  const need = (...keys: string[]): string => {
    for (const k of keys) {
      const v = get(k);
      if (v) return v;
    }
    missing.push(keys[0]);
    return "";
  };
  const supabaseUrl = need("SUPABASE_URL");
  const webOrigins = need("WEB_ORIGIN").split(",").map((o) =>
    o.trim().replace(/\/+$/, "")
  ).filter(Boolean);
  const env: Env = {
    supabaseUrl,
    publicSupabaseUrl: get("PUBLIC_SUPABASE_URL") || supabaseUrl,
    anonKey: need("SUPABASE_ANON_KEY"),
    serviceRoleKey: need("SUPABASE_SERVICE_ROLE_KEY"),
    functionUrl: need("PUBLIC_FUNCTION_URL").replace(/\/+$/, ""),
    uploadPageUrl: need("UPLOAD_PAGE_URL"),
    webOrigin: webOrigins[0] ?? "",
    webOrigins,
    anthropicApiKey: get("ANTHROPIC_API_KEY") || undefined,
  };
  if (missing.length) {
    throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  }
  return env;
}
