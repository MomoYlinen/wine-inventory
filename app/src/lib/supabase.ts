import { createClient } from '@supabase/supabase-js';
import { getConfig } from './config';
import { createApi, RPC_TIMEOUT_MS, withTimeout, type ApiClient } from './api';

// The app's single wired instances. Tests build their own with fakes and never import this file.
export const config = getConfig(location.hostname);
// Every database, auth and storage request gives up after 20 s (as `network`).
export const supabase = createClient(config.supabaseUrl, config.publishableKey, {
  global: { fetch: withTimeout((...a) => fetch(...a), RPC_TIMEOUT_MS) },
});
export const api = createApi(supabase as unknown as ApiClient, config);
