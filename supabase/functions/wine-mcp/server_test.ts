import { assert, assertEquals } from "@std/assert";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer, CARD_URI, SERVER_INSTRUCTIONS } from "./server.ts";
import type { ToolCtx } from "./tools.ts";
import type { Env } from "./env.ts";

const env: Env = {
  supabaseUrl: "http://kong:8000",
  publicSupabaseUrl: "https://x.supabase.co",
  anonKey: "anon",
  serviceRoleKey: "service",
  functionUrl: "https://x.supabase.co/functions/v1/wine-mcp",
  uploadPageUrl: "https://u.example/upload/",
  webOrigins: ["https://u.example"],
};
const noDb = { rpc: () => Promise.resolve({ data: null, error: null }), storage: { from: () => ({}) } };
// deno-lint-ignore no-explicit-any
const ctx = { db: noDb, admin: noDb, env, fetchFn: fetch } as any as ToolCtx;

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const server = buildServer(ctx);
  await server.connect(a);
  const client = new Client({ name: "t", version: "1" });
  await client.connect(b);
  return client;
}

Deno.test("tools that save or look up a wine point at the wine card", async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  type T = { name: string; _meta?: { ui?: { resourceUri?: string } } };
  const withCard = (tools as T[]).filter((t) => t._meta?.ui?.resourceUri === CARD_URI).map((t) => t.name).sort();
  assertEquals(withCard, ["add_bottles", "drink_bottle", "find_wines", "get_wine", "review_wine", "set_photo_from_url"]);
  await client.close();
});

Deno.test("the wine card is an MCP Apps HTML view that may load photos from Supabase", async () => {
  const client = await connect();
  const res = await client.readResource({ uri: CARD_URI });
  const c = res.contents[0] as { mimeType: string; text: string; _meta?: { ui?: { csp?: { resourceDomains?: string[] } } } };
  assertEquals(c.mimeType, "text/html;profile=mcp-app");
  assert(c.text.includes("ui/initialize"), "card performs the MCP Apps handshake");
  assert(c.text.includes("ui/notifications/tool-result"), "card listens for tool results");
  assertEquals(c._meta?.ui?.csp?.resourceDomains, ["https://x.supabase.co"]);
  await client.close();
});

Deno.test("instructions ask for Finnish specs and forbid guessed prices", () => {
  assert(SERVER_INSTRUCTIONS.includes("in Finnish"));
  assert(SERVER_INSTRUCTIONS.includes("Never guess a price"));
});

Deno.test("instructions ask for both shops' prices with the vintage the page states", () => {
  const rule = SERVER_INSTRUCTIONS.split("\n").find((l) => l.startsWith("8."))!;
  assert(rule.includes("alko.fi and in Tallink Silja's shop"));
  assert(rule.includes("ref_price_vintage"));
  assert(rule.includes("bottle size"));
  assert(rule.includes("A bottle picture does not prove the vintage"));
});

Deno.test("instructions leave a new wine's photo to the server", () => {
  assert(SERVER_INSTRUCTIONS.includes('studio_photo "searching"'));
  assert(!SERVER_INSTRUCTIONS.includes("After creating a new wine, use your web search"));
});
