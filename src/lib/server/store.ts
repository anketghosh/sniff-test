// Accounts, scan quota and payment bookkeeping. Supabase (Postgres) in production, talked to over its REST
// API with the service-role key; an in-memory copy for local development (EXT_DEV_AUTH=1).
// The quota itself is spent inside Postgres (consume_scan in supabase/schema.sql) so it stays atomic.

import { type AccountView, type Currency, FREE_SCANS, type Interval, PRO_DAILY_CAP } from '@/lib/plans';
import type { User } from './auth';
import { devAuth, supabase } from './env';

export interface AccountRow {
  user_id: string;
  email: string | null;
  free_used: number;
  credits: number;
  plan: 'free' | 'pro';
  plan_interval: Interval | null;
  plan_currency: Currency | null;
  plan_until: string | null;
  subscription_id: string | null;
  subscription_status: string | null;
  day: string | null;
  day_count: number;
}

export type PaidWith = 'free' | 'credit' | 'pro';

export interface SubscriptionUpdate {
  plan: 'free' | 'pro';
  until: string | null;
  interval?: Interval | null;
  currency?: Currency | null;
  subscriptionId?: string | null;
  status?: string | null;
}

export interface Store {
  get(user: User): Promise<AccountRow>;
  consume(user: User): Promise<{ allowed: boolean; paidWith?: PaidWith; account: AccountRow }>;
  refund(user: User, paidWith: PaidWith): Promise<void>;
  recordScan(user: User, scan: { placeName: string; placeUrl?: string; reviews: number; trustScore: number; paidWith: PaidWith }): Promise<void>;
  setSubscription(userId: string, update: SubscriptionUpdate): Promise<void>;
  /** Adds pack credits once per payment; false when this payment was already credited. */
  addCredits(paymentKey: string, event: string, userId: string, credits: number, payload: unknown): Promise<boolean>;
}

const today = () => new Date().toISOString().slice(0, 10);

export function toView(a: AccountRow): AccountView {
  const proActive = a.plan === 'pro' && a.plan_until !== null && Date.parse(a.plan_until) > Date.now();
  const usedToday = a.day === today() ? a.day_count : 0;
  const freeLeft = Math.max(0, FREE_SCANS - a.free_used);
  return {
    email: a.email,
    plan: proActive ? 'pro' : 'free',
    proUntil: proActive ? a.plan_until : null,
    interval: proActive ? a.plan_interval : null,
    currency: a.plan_currency,
    subscriptionStatus: a.subscription_status,
    cancelAtPeriodEnd: proActive && a.subscription_status === 'cancelling',
    freeLeft,
    credits: a.credits,
    scansLeft: proActive ? null : freeLeft + a.credits,
    dailyLeft: proActive ? Math.max(0, PRO_DAILY_CAP - usedToday) : null,
  };
}

// ---------- in-memory (development) ----------

function memoryStore(): Store {
  const g = globalThis as unknown as { __sniffAccounts?: Map<string, AccountRow>; __sniffPayments?: Set<string> };
  const accounts = (g.__sniffAccounts ??= new Map());
  const payments = (g.__sniffPayments ??= new Set());
  const row = (id: string, email: string | null = null): AccountRow => {
    let a = accounts.get(id);
    if (!a) {
      a = { user_id: id, email, free_used: 0, credits: 0, plan: 'free', plan_interval: null, plan_currency: null, plan_until: null, subscription_id: null, subscription_status: null, day: null, day_count: 0 };
      accounts.set(id, a);
    }
    if (email) a.email = email;
    return a;
  };
  return {
    async get(user) {
      return { ...row(user.id, user.email) };
    },
    async consume(user) {
      const a = row(user.id, user.email);
      if (a.day !== today()) {
        a.day = today();
        a.day_count = 0;
      }
      const pro = a.plan === 'pro' && a.plan_until !== null && Date.parse(a.plan_until) > Date.now() && a.day_count < PRO_DAILY_CAP;
      let paidWith: PaidWith;
      if (pro) paidWith = 'pro';
      else if (a.free_used < FREE_SCANS) {
        paidWith = 'free';
        a.free_used++;
      } else if (a.credits > 0) {
        paidWith = 'credit';
        a.credits--;
      } else return { allowed: false, account: { ...a } };
      if (paidWith === 'pro') a.day_count++; // the fair-use cap counts Pro scans only
      return { allowed: true, paidWith, account: { ...a } };
    },
    async refund(user, paidWith) {
      const a = row(user.id);
      if (paidWith === 'free') a.free_used = Math.max(0, a.free_used - 1);
      if (paidWith === 'credit') a.credits++;
      if (paidWith === 'pro') a.day_count = Math.max(0, a.day_count - 1);
    },
    async recordScan() {},
    async setSubscription(userId, u) {
      const a = row(userId);
      a.plan = u.plan;
      a.plan_until = u.until;
      if (u.interval !== undefined) a.plan_interval = u.interval;
      if (u.currency !== undefined) a.plan_currency = u.currency;
      if (u.subscriptionId !== undefined) a.subscription_id = u.subscriptionId;
      if (u.status !== undefined) a.subscription_status = u.status;
    },
    async addCredits(key, _event, userId, credits) {
      if (payments.has(key)) return false;
      payments.add(key);
      row(userId).credits += credits;
      return true;
    },
  };
}

// ---------- Supabase ----------

function supabaseStore(url: string, key: string): Store {
  // Legacy service_role keys are JWTs and also go in Authorization; new sb_secret_ keys only need apikey.
  const headers: Record<string, string> = { apikey: key, 'content-type': 'application/json', ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}) };
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers }, cache: 'no-store' });
    if (!res.ok) throw new Error(`Database error ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  };
  const rpc = <T>(fn: string, args: Record<string, unknown>) => call<T>(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  const ensure = (userId: string, email: string | null) =>
    call<AccountRow[]>('accounts?on_conflict=user_id', {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(email ? { user_id: userId, email } : { user_id: userId }),
    });

  return {
    async get(user) {
      const rows = await call<AccountRow[]>(`accounts?user_id=eq.${encodeURIComponent(user.id)}&select=*`);
      return rows[0] ?? (await ensure(user.id, user.email))[0];
    },
    async consume(user) {
      const r = await rpc<AccountRow & { allowed: boolean; paid_with?: PaidWith }>('consume_scan', {
        p_user: user.id,
        p_email: user.email,
        p_free: FREE_SCANS,
        p_daily_cap: PRO_DAILY_CAP,
      });
      return { allowed: r.allowed, paidWith: r.paid_with, account: r };
    },
    async refund(user, paidWith) {
      await rpc('refund_scan', { p_user: user.id, p_paid_with: paidWith });
    },
    async recordScan(user, s) {
      await call('scans', {
        method: 'POST',
        body: JSON.stringify({ user_id: user.id, place_name: s.placeName.slice(0, 300), place_url: s.placeUrl?.slice(0, 2000), reviews: s.reviews, trust_score: s.trustScore, paid_with: s.paidWith }),
      });
    },
    async setSubscription(userId, u) {
      const patch: Record<string, unknown> = { plan: u.plan, plan_until: u.until, updated_at: new Date().toISOString() };
      if (u.interval !== undefined) patch.plan_interval = u.interval;
      if (u.currency !== undefined) patch.plan_currency = u.currency;
      if (u.subscriptionId !== undefined) patch.subscription_id = u.subscriptionId;
      if (u.status !== undefined) patch.subscription_status = u.status;
      await ensure(userId, null);
      await call(`accounts?user_id=eq.${encodeURIComponent(userId)}`, { method: 'PATCH', body: JSON.stringify(patch) });
    },
    async addCredits(paymentKey, event, userId, credits, payload) {
      return rpc<boolean>('add_credits', { p_event: paymentKey, p_event_name: event, p_user: userId, p_credits: credits, p_payload: payload });
    },
  };
}

let store: Store | null = null;

export function getStore(): Store {
  if (store) return store;
  if (supabase.url && supabase.serviceKey) store = supabaseStore(supabase.url, supabase.serviceKey);
  else if (devAuth) store = memoryStore();
  else throw new Error('Accounts are not configured (set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).');
  return store;
}
