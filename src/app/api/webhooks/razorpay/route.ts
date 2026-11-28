// POST /api/webhooks/razorpay: the only place purchases take effect.
// Set it up in Razorpay → Settings → Webhooks with the events listed in docs/BILLING.md.
//   subscription.*      → Pro on/off; Pro lasts until the period Razorpay says was paid for (+1 day grace)
//   payment_link.paid   → add pack credits (once per payment link, even if Razorpay retries)

import type { Currency, Interval } from '@/lib/plans';
import { accountsConfigured } from '@/lib/server/env';
import { type RazorpaySubscription, verifyWebhook } from '@/lib/server/razorpay';
import { getStore } from '@/lib/server/store';

const GRACE_MS = 24 * 3600_000;

interface WebhookBody {
  event: string;
  payload: {
    subscription?: { entity: RazorpaySubscription };
    payment_link?: { entity: { id: string; status: string; notes?: Record<string, string> } };
  };
}

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyWebhook(raw, request.headers.get('x-razorpay-signature'))) return new Response('Bad signature', { status: 400 });
  if (!accountsConfigured) return new Response('Accounts not configured', { status: 503 });

  const body = JSON.parse(raw) as WebhookBody;
  const store = getStore();

  if (body.event.startsWith('subscription.')) {
    const sub = body.payload.subscription?.entity;
    const userId = sub?.notes?.user_id;
    if (!sub || !userId) return new Response('ok'); // not one of ours
    const interval = (sub.notes?.interval as Interval | undefined) ?? null;
    const currency = (sub.notes?.currency as Currency | undefined) ?? null;
    const paidUntil = sub.current_end ? new Date(sub.current_end * 1000 + GRACE_MS).toISOString() : null;

    switch (body.event) {
      case 'subscription.activated':
      case 'subscription.charged':
      case 'subscription.resumed':
        await store.setSubscription(userId, { plan: 'pro', until: paidUntil, interval, currency, subscriptionId: sub.id, status: 'active' });
        break;
      case 'subscription.cancelled':
      case 'subscription.completed':
        // Keep what was already paid for.
        await store.setSubscription(userId, { plan: 'pro', until: paidUntil, subscriptionId: sub.id, status: sub.status });
        break;
      case 'subscription.halted':
      case 'subscription.paused':
        // Payment failed repeatedly or the subscription was paused: Pro ends now.
        await store.setSubscription(userId, { plan: 'free', until: null, subscriptionId: sub.id, status: sub.status });
        break;
    }
    return new Response('ok');
  }

  if (body.event === 'payment_link.paid') {
    const link = body.payload.payment_link?.entity;
    const userId = link?.notes?.user_id;
    const credits = Number(link?.notes?.credits);
    if (link && userId && Number.isInteger(credits) && credits > 0) {
      await store.addCredits(`payment_link:${link.id}`, body.event, userId, credits, { payment_link: link.id });
    }
    return new Response('ok');
  }

  return new Response('ok'); // events we don't use
}
