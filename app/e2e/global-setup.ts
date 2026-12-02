import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const SUPABASE_URL = process.env.E2E_SUPABASE_URL ?? 'http://127.0.0.1:54321';

function stackKeys(): { anon: string; service: string } {
  let anon = process.env.E2E_ANON_KEY;
  let service = process.env.E2E_SERVICE_ROLE_KEY;
  if (!anon || !service) {
    const out = execSync('supabase status -o env', {
      cwd: join(process.cwd(), '..'),
      env: { ...process.env, PATH: `${process.env.HOME}/.docker/bin:${process.env.PATH}` },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const get = (k: string) => new RegExp(`^${k}="?([^"\\n]+)"?$`, 'm').exec(out)?.[1];
    anon ??= get('ANON_KEY');
    service ??= get('SERVICE_ROLE_KEY');
  }
  if (!anon || !service) throw new Error('Could not read the local Supabase keys (is the stack running?)');
  return { anon, service };
}

export default async function globalSetup() {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(SUPABASE_URL)) {
    throw new Error('The e2e suite creates users and runs against the local Supabase stack only.');
  }
  const { anon, service } = stackKeys();
  const runId = randomBytes(3).toString('hex');
  const email = `e2e-${runId}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };

  const admin = createClient(SUPABASE_URL, service, opts);
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error || !created.data.user) throw new Error(`createUser failed: ${created.error?.message}`);
  const household = await admin.from('households').insert({ name: `E2E ${runId}` }).select().single();
  if (household.error) throw new Error(`households insert failed: ${household.error.message}`);
  const member = await admin
    .from('members')
    .insert({ user_id: created.data.user.id, name: 'Testi', household_id: household.data.id });
  if (member.error) throw new Error(`members insert failed: ${member.error.message}`);

  const user = createClient(SUPABASE_URL, anon, opts);
  const signedIn = await user.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw new Error(`sign-in failed: ${signedIn.error.message}`);

  const red = { producer: `E2E${runId} Tila`, name: 'Rouge', vintage: 2019, color: 'red', country: 'Ranska', region: 'Rhône' };
  const spark = { producer: `E2E${runId} Maison`, name: 'Crémant de Loire', vintage: 2020, color: 'sparkling', country: 'Ranska', region: 'Loire' };
  for (const [wine, quantity] of [[red, 2], [spark, 1]] as const) {
    const r = await user.rpc('add_bottles', { p_quantity: quantity, p_wine: wine, p_confirm_new: true });
    if (r.error) throw new Error(`add_bottles failed: ${r.error.message}`);
  }

  // The red wine is a catalog wine with a photo and facts that a second household will reuse.
  const photoPath = `e2e/${runId}-red.png`;
  const png = await sharp({ create: { width: 60, height: 120, channels: 3, background: { r: 120, g: 20, b: 40 } } }).png().toBuffer();
  const uploaded = await admin.storage.from('labels').upload(photoPath, png, { contentType: 'image/png' });
  if (uploaded.error) throw new Error(`photo upload failed: ${uploaded.error.message}`);
  const facts = await admin.from('wines').update({
    label_photo_path: photoPath, label_photo_kind: 'web', description: `Katalogin kuvaus ${runId}`,
    grapes: [{ grape: 'Syrah', pct: 100 }], abv: 13.5,
  }).eq('producer', red.producer);
  if (facts.error) throw new Error(`wine facts update failed: ${facts.error.message}`);

  // A second household with one member and no wines.
  const email2 = `e2e-${runId}-b@example.test`;
  const password2 = randomBytes(18).toString('base64url');
  const created2 = await admin.auth.admin.createUser({ email: email2, password: password2, email_confirm: true });
  if (created2.error || !created2.data.user) throw new Error(`createUser (second) failed: ${created2.error?.message}`);
  const household2 = await admin.from('households').insert({ name: `E2E ${runId} B` }).select().single();
  if (household2.error) throw new Error(`households insert (second) failed: ${household2.error.message}`);
  const member2 = await admin
    .from('members')
    .insert({ user_id: created2.data.user.id, name: 'Toinen', household_id: household2.data.id });
  if (member2.error) throw new Error(`members insert (second) failed: ${member2.error.message}`);

  const dir = mkdtempSync(join(tmpdir(), 'viinikellari-e2e-'));
  const jpeg = join(dir, 'label.jpg');
  await sharp({ create: { width: 320, height: 480, channels: 3, background: { r: 140, g: 30, b: 60 } } }).jpeg().toFile(jpeg);

  Object.assign(process.env, {
    E2E_SUPABASE_URL: SUPABASE_URL,
    E2E_ANON_KEY: anon,
    E2E_RUN_ID: runId,
    E2E_EMAIL: email,
    E2E_PASSWORD: password,
    E2E_EMAIL2: email2,
    E2E_PASSWORD2: password2,
    E2E_RED: red.producer,
    E2E_SPARK: spark.producer,
    E2E_JPEG: jpeg,
  });
}
