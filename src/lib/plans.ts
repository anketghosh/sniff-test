// Pricing and quota, shared by the server (what to charge, what to allow) and the extension (what to show).
// Amounts are in the currency's smallest unit (cents / paise), as Razorpay expects.
// Subscription prices must also match the four plans created in the Razorpay dashboard (see docs/BILLING.md).

export type Currency = 'USD' | 'INR';
export type Interval = 'monthly' | 'yearly';

export const FREE_SCANS = 10;
export const PRO_DAILY_CAP = 50; // fair use for unlimited plans

export const PLAN_PRICES: Record<Currency, Record<Interval, number>> = {
  USD: { monthly: 499, yearly: 4999 },
  INR: { monthly: 9900, yearly: 99900 },
};

// Scan packs: the buyer picks how many scans; bigger packs cost less per scan. Credits never expire.
export const PACK = {
  min: 100, // smallest pack; above that the buyer picks any size
  max: 1000,
  step: 50,
  perScan: { USD: 50, INR: 1000 } as Record<Currency, number>, // 50¢ / ₹10 per scan before discounts
  discounts: [
    { from: 500, off: 0.2 },
    { from: 250, off: 0.1 },
  ],
};

export function clampPackSize(scans: number) {
  const n = Math.round(Number(scans) / PACK.step) * PACK.step;
  return Math.min(PACK.max, Math.max(PACK.min, Number.isFinite(n) ? n : PACK.min));
}

export function packDiscount(scans: number) {
  return PACK.discounts.find((d) => scans >= d.from)?.off ?? 0;
}

export function packPrice(scans: number, currency: Currency) {
  const raw = clampPackSize(scans) * PACK.perScan[currency] * (1 - packDiscount(scans));
  return currency === 'INR' ? Math.round(raw / 100) * 100 : Math.round(raw / 5) * 5; // whole rupees, 5¢ steps
}

export function formatMoney(minor: number, currency: Currency) {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(minor / 100);
}

/** What the extension shows about a signed-in user. */
export interface AccountView {
  email: string | null;
  plan: 'free' | 'pro';
  proUntil: string | null; // ISO; Pro is active until then
  interval: Interval | null;
  currency: Currency | null;
  subscriptionStatus: string | null; // Razorpay status: active, cancelled, halted…
  cancelAtPeriodEnd: boolean;
  freeLeft: number;
  credits: number;
  scansLeft: number | null; // null = unlimited (Pro)
  dailyLeft: number | null; // Pro fair-use scans left today
}
