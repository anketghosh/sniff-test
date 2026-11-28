// Calls to the Sniff Test server. Every call carries the user's Supabase access token.

import type { AccountView, Currency } from '@/lib/plans';
import type { AuditResult, PlaceInfo, Review } from '@/lib/types';
import { accessToken } from './auth';
import { CONFIG } from './config';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly account?: AccountView,
  ) {
    super(message);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const token = await accessToken();
  if (!token) throw new ApiError('Please sign in again.', 401);
  const res = await fetch(`${CONFIG.apiUrl}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!res) throw new ApiError('Can’t reach Sniff Test. Check your connection and try again.', 0);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; account?: AccountView };
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.account);
  return data;
}

export const getAccount = () => call<{ account: AccountView }>('/api/ext/account').then((d) => d.account);

export const analyze = (place: PlaceInfo, reviews: Review[]) => call<{ result: AuditResult; account: AccountView }>('/api/ext/analyze', { place, reviews });

export const checkout = (kind: 'monthly' | 'yearly' | 'pack', currency: Currency, scans?: number) =>
  call<{ url: string }>('/api/ext/checkout', { kind, currency, scans }).then((d) => d.url);

export const cancelSubscription = () => call<{ account: AccountView }>('/api/ext/cancel', {}).then((d) => d.account);
