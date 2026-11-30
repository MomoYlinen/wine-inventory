// Public values only. The publishable key is meant to be public.
// Mirrors web/config.js; never add a service or secret key here.
export interface AppConfig {
  supabaseUrl: string;
  publishableKey: string;
  functionUrl: string;
}

const local: AppConfig = {
  supabaseUrl: 'http://127.0.0.1:54321',
  publishableKey: 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH',
  functionUrl: 'http://127.0.0.1:54321/functions/v1/wine-mcp',
};

const production: AppConfig = {
  supabaseUrl: 'https://mavnjqkekhfvzpwdupmc.supabase.co',
  publishableKey: 'sb_publishable__0SqPomJK29v6c5G_mwzRg_kWYcEIqS',
  functionUrl: 'https://mavnjqkekhfvzpwdupmc.supabase.co/functions/v1/wine-mcp',
};

export function getConfig(hostname: string): AppConfig {
  return hostname === 'localhost' || hostname === '127.0.0.1' ? { ...local } : { ...production };
}
