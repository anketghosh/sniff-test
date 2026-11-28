// Minimal Razorpay REST client: subscriptions (Pro), payment links (scan packs), webhook signatures.
// Hosted pages only (subscription and payment-link short URLs), so the extension never loads remote code.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { razorpay } from './env';

const API = 'https://api.razorpay.com/v1';

export class RazorpayError extends Error {}

async function call<T>(path: string, body?: unknown): Promise<T> {
  if (!razorpay.keyId || !razorpay.keySecret) throw new RazorpayError('Payments are not set up yet.');
  const res = await fetch(`${API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${razorpay.keyId}:${razorpay.keySecret}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: { description?: string } };
  if (!res.ok) throw new RazorpayError(data.error?.description ?? `Razorpay error ${res.status}`);
  return data;
}

export interface RazorpaySubscription {
  id: string;
  status: string;
  short_url?: string;
  current_end?: number | null;
  ended_at?: number | null;
  notes?: Record<string, string>;
}

export function createSubscription(planId: string, totalCount: number, notes: Record<string, string>) {
  return call<RazorpaySubscription>('/subscriptions', { plan_id: planId, total_count: totalCount, customer_notify: 1, notes });
}

/** Stops renewal; the user keeps Pro until the end of the period they paid for. */
export function cancelAtPeriodEnd(subscriptionId: string) {
  return call<RazorpaySubscription>(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, { cancel_at_cycle_end: 1 });
}

export function createPaymentLink(args: { amount: number; currency: string; description: string; email: string | null; notes: Record<string, string>; callbackUrl: string }) {
  return call<{ id: string; short_url: string }>('/payment_links', {
    amount: args.amount,
    currency: args.currency,
    description: args.description,
    customer: args.email ? { email: args.email } : undefined,
    notify: { email: Boolean(args.email) },
    notes: args.notes,
    callback_url: args.callbackUrl,
    callback_method: 'get',
  });
}

/** Razorpay signs the raw request body with the webhook secret (HMAC-SHA256, hex). */
export function verifyWebhook(rawBody: string, signature: string | null): boolean {
  if (!razorpay.webhookSecret || !signature) return false;
  const expected = createHmac('sha256', razorpay.webhookSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}
