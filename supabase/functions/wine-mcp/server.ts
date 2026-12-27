import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { runTool, type ToolCtx, tools } from "./tools.ts";
import { CARD_HTML } from "./card_html.ts";

export const CARD_URI = "ui://wine-inventory/wine-card";
const CARD_MIME = "text/html;profile=mcp-app";

export const SERVER_INSTRUCTIONS = `Home wine inventory for one household. Wine only, counted in whole bottles.
1. Before adding a wine, always call find_wines with what you read on the label. If it matches, pass its wine_id to add_bottles. Only send new wine details if nothing matches.
2. If add_bottles returns possible_duplicates, show the candidates and ask the user. Call again with confirm_new only after they say it is a different wine.
3. For a new wine, fill every spec you can from the label and your own wine knowledge: grapes, region, appellation, style, abv, drinking window, pairings, a short description. Write style, pairings, the description and country in Finnish. Keep grape, producer and place names in their original form.
4. After drink_bottle, ask "How was it?" and save the answer with review_wine. The other person can add their own review too.
5. For a photo of several bottles, list what you see with counts and get the user's confirmation before adding anything.
6. "Do we have this?" is find_wines only. Never change stock for a question.
7. A new wine gets its bottle photo by itself: studio_photo "searching" in the answer means the server is looking for one, which takes a minute or two. Don't search for a photo then. If the answer doesn't say so, or the user asks for a photo or another photo, use your web search to find the wine's page (a wine shop or the producer's site) and call set_photo_from_url with it. Look at the photo it returns. If it is not this wine, try another page. If you can't search the web or find nothing, offer get_photo_upload_link instead.
8. After creating a new wine, search the web for its current price on alko.fi and in Tallink Silja's shop. Each shop's price is kept, so save each one you find with its own update_wine call: ref_price, ref_price_currency "EUR", ref_price_source "alko" or "tallink_silja", ref_price_url, ref_price_checked_at (today, YYYY-MM-DD) and ref_price_vintage. The page must clearly show this producer, wine and bottle size. Prefer the same vintage; another vintage may be saved, because the app marks it. ref_price_vintage is the year the page states: leave it out if the page states none. A bottle picture does not prove the vintage. If you are not sure it is this wine, save nothing. Never guess a price.`;

export function buildServer(ctx: ToolCtx): McpServer {
  const server = new McpServer(
    { name: "wine-inventory", version: "1.1.0" },
    { instructions: SERVER_INSTRUCTIONS },
  );
  const cardMeta = { ui: { csp: { resourceDomains: [ctx.env.publicSupabaseUrl.replace(/\/+$/, "")] } } };
  server.registerResource(
    "wine-card",
    CARD_URI,
    { mimeType: CARD_MIME, description: "Wine card: what was just saved or found, with photo, specs and stock.", _meta: cardMeta },
    () => Promise.resolve({ contents: [{ uri: CARD_URI, mimeType: CARD_MIME, text: CARD_HTML, _meta: cardMeta }] }),
  );
  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.input,
        ...(tool.card ? { _meta: { ui: { resourceUri: CARD_URI } } } : {}),
      },
      // deno-lint-ignore no-explicit-any
      async (args: any) => (await runTool(ctx, tool, args)) as any,
    );
  }
  return server;
}

export async function handleMcp(req: Request, ctx: ToolCtx): Promise<Response> {
  const server = buildServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
