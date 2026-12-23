import { handleStudio } from "./handler.ts";

const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
Deno.serve((req) => handleStudio(req, serviceKey));
