// Server-only configuration for extension accounts and billing. Every value comes from the environment
// (Vercel → Settings → Environment Variables, or .env.local); see docs/BILLING.md.
// Server only: import it from route handlers, never from components.

import type { Currency, Interval } from '@/lib/plans';

const env = (name: string) => process.env[name]?.trim() || undefined;

export const supabase = {
  url: env('SUPABASE_URL')?.replace(/\/$/, ''),
  serviceKey: env('SUPABASE_SERVICE_ROLE_KEY'),
};

export const razorpay = {
  keyId: env('RAZORPAY_KEY_ID'),
  keySecret: env('RAZORPAY_KEY_SECRET'),
  webhookSecret: env('RAZORPAY_WEBHOOK_SECRET'),
  plans: {
    USD: { monthly: env('RAZORPAY_PLAN_USD_MONTHLY'), yearly: env('RAZORPAY_PLAN_USD_YEARLY') },
    INR: { monthly: env('RAZORPAY_PLAN_INR_MONTHLY'), yearly: env('RAZORPAY_PLAN_INR_YEARLY') },
  } as Record<Currency, Record<Interval, string | undefined>>,
};

export const siteUrl = (env('SITE_URL') ?? 'https://sniff-test-nine.vercel.app').replace(/\/$/, '');

/** Comma-separated Chrome extension ids allowed to call the API. Empty: any extension may call it. */
export const extensionIds = (env('EXTENSION_IDS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

/**
 * Local development without Supabase: tokens like "dev-you@example.com" are accepted and accounts live in
 * memory. Never active in production builds.
 */
export const devAuth = env('EXT_DEV_AUTH') === '1' && process.env.NODE_ENV !== 'production';

export const accountsConfigured = Boolean(supabase.url && supabase.serviceKey) || devAuth;
export const billingConfigured = Boolean(razorpay.keyId && razorpay.keySecret);
