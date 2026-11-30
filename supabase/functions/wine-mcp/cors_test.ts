import { assertEquals } from "@std/assert";
import { corsHeaders } from "./cors.ts";
import type { Env } from "./env.ts";

const env = {
  webOrigins: ["http://localhost:8080", "http://localhost:5173"],
} as Env;
const req = (origin?: string) =>
  new Request("http://x/", origin ? { headers: { Origin: origin } } : {});

Deno.test("an allowed origin is echoed", () => {
  const h = corsHeaders(req("http://localhost:5173"), env, "POST, OPTIONS");
  assertEquals(h["Access-Control-Allow-Origin"], "http://localhost:5173");
  assertEquals(h["Access-Control-Allow-Methods"], "POST, OPTIONS");
  assertEquals(
    h["Access-Control-Allow-Headers"],
    "authorization, content-type",
  );
  assertEquals(h["Vary"], "Origin");
});

Deno.test("an unknown or missing origin gets the first allowed origin", () => {
  assertEquals(
    corsHeaders(
      req("https://evil.example"),
      env,
      "POST",
    )["Access-Control-Allow-Origin"],
    "http://localhost:8080",
  );
  assertEquals(
    corsHeaders(req(), env, "POST")["Access-Control-Allow-Origin"],
    "http://localhost:8080",
  );
});
