import Anthropic from "@anthropic-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import { loadEnv } from "../wine-mcp/env.ts";
import { studioClient } from "../wine-mcp/studio_client.ts";
import type { Db } from "../wine-mcp/db.ts";
import { storeLabelPhotoIfUnchanged } from "../wine-mcp/upload.ts";
import { handleSearch } from "./handler.ts";
import { searchStudioPhoto } from "./search.ts";

const env = loadEnv();
const anthropic = env.anthropicApiKey ? new Anthropic({ apiKey: env.anthropicApiKey }) : null;
const studio = studioClient(env);

// deno-lint-ignore no-var
declare var EdgeRuntime: { waitUntil(job: Promise<unknown>): void } | undefined;

Deno.serve((req) =>
  handleSearch(req, {
    serviceKey: env.serviceRoleKey,
    search: anthropic && ((job) =>
      searchStudioPhoto(job, {
        admin: createClient(env.supabaseUrl, env.serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        }) as unknown as Db,
        fetchFn: fetch,
        create: (p, o) => anthropic.messages.create(p, o),
        studio,
        store: storeLabelPhotoIfUnchanged,
      })),
    keepAlive: (job) => {
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(job);
    },
  })
);
