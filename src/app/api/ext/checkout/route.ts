// POST /api/ext/checkout  { kind: 'monthly' | 'yearly' | 'pack', currency: 'USD' | 'INR', scans? } → { url }
// Returns a Razorpay-hosted page (subscription or payment link) that the extension opens in a new tab.
// The purchase is applied by the webhook, never by this route.

import { type Currency, type Interval, clampPackSize, packPrice } from '@/lib/plans';
import { userFromRequest } from '@/lib/server/auth';
import { accountsConfigured, billingConfigured, razorpay, siteUrl } from '@/lib/server/env';
import { json, preflight } from '@/lib/server/http';
import { RazorpayError, createPaymentLink, createSubscription } from '@/lib/server/razorpay';
import { getStore, toView } from '@/lib/server/store';

export const OPTIONS = preflight;

export async function POST(request: Request) {
  if (!accountsConfigured || !billingConfigured) return json(request, { error: 'Payments aren’t set up yet. Please try again later.' }, 503);
  const user = await userFromRequest(request);
  if (!user) return json(request, { error: 'Please sign in again.' }, 401);

  const body = (await request.json().catch(() => null)) as { kind?: unknown; currency?: unknown; scans?: unknown } | null;
  const currency: Currency = body?.currency === 'INR' ? 'INR' : 'USD';
  const kind = body?.kind;

  try {
    if (kind === 'monthly' || kind === 'yearly') {
      const interval: Interval = kind;
      if (toView(await getStore().get(user)).plan === 'pro') return json(request, { error: 'You already have Pro.' }, 409);
      const planId = razorpay.plans[currency][interval];
      if (!planId) return json(request, { error: 'That plan isn’t available yet.' }, 503);
      // Razorpay needs a fixed number of billing cycles; 10 years either way.
      const sub = await createSubscription(planId, interval === 'monthly' ? 120 : 10, {
        user_id: user.id,
        email: user.email ?? '',
        interval,
        currency,
      });
      if (!sub.short_url) throw new RazorpayError('Razorpay didn’t return a payment page.');
      return json(request, { url: sub.short_url });
    }

    if (kind === 'pack') {
      const scans = clampPackSize(Number(body?.scans));
      const link = await createPaymentLink({
        amount: packPrice(scans, currency),
        currency,
        description: `Sniff Test: ${scans} scans`,
        email: user.email,
        notes: { user_id: user.id, credits: String(scans) },
        callbackUrl: `${siteUrl}/thanks`,
      });
      return json(request, { url: link.short_url });
    }

    return json(request, { error: 'Unknown plan.' }, 400);
  } catch (err) {
    if (err instanceof RazorpayError) return json(request, { error: err.message }, 502);
    throw err;
  }
}
