import { createClient } from '@supabase/supabase-js';
import { getConfig } from './config';
import { createApi, type ApiClient } from './api';

// The app's single wired instances. Tests build their own with fakes and never import this file.
export const config = getConfig(location.hostname);
export const supabase = createClient(config.supabaseUrl, config.publishableKey);
export const api = createApi(supabase as unknown as ApiClient, config);
