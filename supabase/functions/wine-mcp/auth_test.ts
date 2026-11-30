import { assertEquals, assertStringIncludes } from "@std/assert";
import { authenticate, protectedResourceMetadata, unauthorized } from "./auth.ts";
import type { Env } from "./env.ts";

const env: Env = {
  supabaseUrl: "http://kong:8000",
  publicSupabaseUrl: "https://x.supabase.co",
  anonKey: "anon",
  serviceRoleKey: "service",
  functionUrl: "https://x.supabase.co/functions/v1/wine-mcp",
  uploadPageUrl: "https://u.example/upload/",
  webOrigin: "https://u.example",
  webOrigins: ["https://u.example"],
};

Deno.test("metadata points at the Supabase auth server", () => {
  const m = protectedResourceMetadata(env);
  assertEquals(m.resource, "https://x.supabase.co/functions/v1/wine-mcp");
  assertEquals(m.authorization_servers, ["https://x.supabase.co/auth/v1"]);
});

Deno.test("unauthorized response tells the client where the metadata is", () => {
  const r = unauthorized(env);
  assertEquals(r.status, 401);
  assertStringIncludes(
    r.headers.get("WWW-Authenticate") ?? "",
    'resource_metadata="https://x.supabase.co/functions/v1/wine-mcp/.well-known/oauth-protected-resource"',
  );
});

Deno.test("authenticate: no header → null", async () => {
  assertEquals(await authenticate(new Request("https://a/"), () => Promise.resolve("u1")), null);
});

Deno.test("authenticate: token the verifier rejects → null", async () => {
  const req = new Request("https://a/", { headers: { Authorization: "Bearer bad" } });
  assertEquals(await authenticate(req, () => Promise.resolve(null)), null);
});

Deno.test("authenticate: accepted token → token and user id", async () => {
  const req = new Request("https://a/", { headers: { Authorization: "Bearer bad" } });
  assertEquals(await authenticate(req, () => Promise.resolve("u1")), { token: "bad", userId: "u1" });
});
