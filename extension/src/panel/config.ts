// Build-time settings, injected by build.mjs from environment variables or extension/.env.
// The Supabase anon key is public by design (row-level security protects the data).

declare const __SNIFF_CONFIG__: { apiUrl: string; supabaseUrl: string; supabaseAnonKey: string; devAuth: boolean } | undefined;

export const CONFIG =
  typeof __SNIFF_CONFIG__ !== 'undefined' && __SNIFF_CONFIG__
    ? __SNIFF_CONFIG__
    : { apiUrl: 'https://sniff-test-nine.vercel.app', supabaseUrl: '', supabaseAnonKey: '', devAuth: false };
