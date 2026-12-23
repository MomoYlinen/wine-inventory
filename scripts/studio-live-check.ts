// Paid check of the automatic studio photos (about $0.10–0.20 per wine): adds each wine of a JSON list to the
// local stack as a throwaway member, asks for its studio photo exactly as the app does, and saves what was stored.
// The local stack must be running and both functions served with an ANTHROPIC_API_KEY:
//
//   supabase functions serve --env-file supabase/.env.local
//
//   deno run --allow-net --allow-env --allow-run=supabase --allow-read --allow-write \
//     --config supabase/functions/wine-mcp/deno.json scripts/studio-live-check.ts wines.json out/
//
// wines.json: [{ "producer": "…", "name": "…", "vintage": 2020, "color": "red", … }]. FUNCTION_URL overrides where
// the functions are (default: the local stack). What each search used is in the function's own log lines.
import { createClient } from "@supabase/supabase-js";

const [listPath, outDir] = Deno.args;
if (!listPath || !outDir) {
  console.error("usage: studio-live-check.ts <wines.json> <out dir>");
  Deno.exit(1);
}
const wines = JSON.parse(await Deno.readTextFile(listPath)) as { producer: string; name?: string }[];
await Deno.mkdir(outDir, { recursive: true });

const status = new TextDecoder().decode(
  (await new Deno.Command("supabase", { args: ["status", "-o", "env"], stderr: "null" }).output()).stdout,
);
const key = (k: string) => new RegExp(`^${k}="?([^"\\n]+)"?$`, "m").exec(status)?.[1] ?? "";
const url = key("API_URL");
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url)) throw new Error("runs against the local stack only");
const fnUrl = Deno.env.get("FUNCTION_URL") ?? `${url}/functions/v1/wine-mcp`;
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(fnUrl)) throw new Error("runs against local functions only");

const noSession = { auth: { persistSession: false } };
const admin = createClient(url, key("SERVICE_ROLE_KEY"), noSession);
const must = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error || r.data === null) throw new Error(r.error?.message ?? "no data");
  return r.data as NonNullable<T>;
};

const tag = crypto.randomUUID().slice(0, 8);
const email = `studio-${tag}@test.local`, password = crypto.randomUUID() + "Aa1!";
const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
if (created.error) throw created.error;
const user = created.data.user;
const household = must(await admin.from("households").insert({ name: `studio ${tag}` }).select().single());
must(
  await admin.from("members").insert({ user_id: user.id, name: "Testaaja", household_id: household.id }).select().single(),
);
const member = createClient(url, key("ANON_KEY"), noSession);
const signedIn = await member.auth.signInWithPassword({ email, password });
if (signedIn.error) throw signedIn.error;
const session = signedIn.data.session;

let stored = 0;
for (const [i, wine] of wines.entries()) {
  const label = `${String(i + 1).padStart(2)} ${wine.producer} ${wine.name ?? ""}`;
  const added = must(await member.rpc("add_bottles", { p_quantity: 1, p_wine: wine, p_confirm_new: true })) as {
    wine_id: string;
  };
  const began = performance.now();
  const res = await fetch(`${fnUrl}/studio-photo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ wine_id: added.wine_id }),
  });
  const seconds = ((performance.now() - began) / 1000).toFixed(0);
  const answer = await res.text();
  const { wine: now } = must(await member.rpc("get_wine", { p_wine_id: added.wine_id })) as {
    wine: { label_photo_path: string | null; label_photo_kind: string | null };
  };
  if (now.label_photo_path) {
    stored++;
    const photo = must(await admin.storage.from("labels").download(now.label_photo_path));
    await Deno.writeFile(`${outDir}/${String(i + 1).padStart(2, "0")}.webp`, new Uint8Array(await photo.arrayBuffer()));
  }
  console.log(`${label}: ${res.status} ${answer} ${now.label_photo_kind ?? "no photo"} in ${seconds} s`);
  await member.rpc("undo_last");
}
console.log(`${stored} of ${wines.length} got a studio photo`);
