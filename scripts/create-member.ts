// Create a household member: a Supabase Auth user (email + password) plus its `members` row.
// Run it yourself for each person; the password is typed at a hidden prompt and never stored.
//
//   SUPABASE_SERVICE_ROLE_KEY=... deno run -A scripts/create-member.ts \
//     --url https://<ref>.supabase.co --name Alex --email alex@example.com \
//     (--household-name "Home" | --household <uuid>)
//
// --household-name creates a new household; --household joins an existing one.
import { parseArgs } from "jsr:@std/cli@1/parse-args";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { householdChoice } from "./household_choice.ts";
import { typedText } from "./hidden_input.ts";

async function readHidden(label: string): Promise<string> {
  const enc = new TextEncoder();
  await Deno.stdout.write(enc.encode(label));
  Deno.stdin.setRaw(true);
  const buf = new Uint8Array(1);
  const typed: number[] = [];
  try {
    while (true) {
      const n = await Deno.stdin.read(buf);
      if (n === null) break;
      const c = buf[0];
      if (c === 3) Deno.exit(130); // Ctrl-C
      typed.push(c);
      if (c === 13 || c === 10) break;
    }
  } finally {
    Deno.stdin.setRaw(false);
    await Deno.stdout.write(enc.encode("\n"));
  }
  return typedText(new Uint8Array(typed));
}

const args = parseArgs(Deno.args, {
  string: ["url", "name", "email", "household-name", "household"],
});
const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const choice = householdChoice(args);
if (!args.url || !args.name || !args.email || !key || !choice) {
  console.error(
    "Usage: SUPABASE_SERVICE_ROLE_KEY=... deno run -A scripts/create-member.ts --url <SUPABASE_URL> --name <Name> --email <email>\n" +
      '       (--household-name "<name>" to create a household, or --household <uuid> to join one; exactly one)',
  );
  Deno.exit(1);
}

const password = await readHidden(`Password for ${args.email}: `);
const again = await readHidden("Repeat password: ");
if (password !== again) {
  console.error("Passwords don't match.");
  Deno.exit(1);
}
if (password.length < 10) {
  console.error("Use at least 10 characters.");
  Deno.exit(1);
}

const admin = createClient(args.url, key, { auth: { persistSession: false } });
if (choice.kind === "existing") {
  const { data: found, error: fErr } = await admin.from("households").select(
    "id",
  ).eq("id", choice.id).maybeSingle();
  if (fErr || !found) {
    console.error("No household with that id.");
    Deno.exit(1);
  }
}
const { data, error } = await admin.auth.admin.createUser({
  email: args.email,
  password,
  email_confirm: true,
});
if (error) {
  console.error(`Could not create the login: ${error.message}`);
  Deno.exit(1);
}
let householdId: string;
if (choice.kind === "new") {
  const { data: h, error: hErr } = await admin.from("households").insert({
    name: choice.name,
  }).select().single();
  if (hErr) {
    console.error(
      `Login created, but adding the household failed: ${hErr.message}`,
    );
    Deno.exit(1);
  }
  householdId = h.id;
  console.log(`Household ${choice.name}: ${householdId}`);
} else {
  householdId = choice.id;
}
const { error: mErr } = await admin.from("members").insert({
  user_id: data.user.id,
  name: args.name,
  household_id: householdId,
});
if (mErr) {
  console.error(`Login created, but adding the member failed: ${mErr.message}`);
  Deno.exit(1);
}
console.log(`Added ${args.name} (${args.email}) to the household.`);
