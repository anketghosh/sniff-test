// POST /api/ext/cancel → stops the Pro subscription from renewing. Pro stays active until the paid period ends.

import { userFromRequest } from '@/lib/server/auth';
import { accountsConfigured, billingConfigured } from '@/lib/server/env';
import { json, preflight } from '@/lib/server/http';
import { RazorpayError, cancelAtPeriodEnd } from '@/lib/server/razorpay';
import { getStore, toView } from '@/lib/server/store';

export const OPTIONS = preflight;

export async function POST(request: Request) {
  if (!accountsConfigured || !billingConfigured) return json(request, { error: 'Payments aren’t set up yet.' }, 503);
  const user = await userFromRequest(request);
  if (!user) return json(request, { error: 'Please sign in again.' }, 401);

  const store = getStore();
  const account = await store.get(user);
  if (!account.subscription_id || toView(account).plan !== 'pro') return json(request, { error: 'There’s no active subscription to cancel.' }, 409);

  try {
    await cancelAtPeriodEnd(account.subscription_id);
  } catch (err) {
    if (err instanceof RazorpayError) return json(request, { error: err.message }, 502);
    throw err;
  }
  await store.setSubscription(user.id, { plan: 'pro', until: account.plan_until, status: 'cancelling' });
  return json(request, { account: toView(await store.get(user)) });
}
