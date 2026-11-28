# Accounts and billing (Chrome extension)

The extension needs a Google sign-in. Every user gets **10 free scans**; after that they buy **Pro** (unlimited, fair use 50 scans a day) or a **scan pack** (at least 100 scans, then any size up to 1,000 in steps of 50; 50¢ or ₹10 a scan, 10% off from 250 and 20% off from 500; never expire). Prices are in USD or INR, and the user picks the currency.

```
extension ── Google sign-in (Supabase Auth) ──► access token
extension ── reviews read from Maps + token ──► /api/ext/analyze ── consume_scan() in Postgres ──► report
extension ── "Go unlimited" / "Buy scans" ────► /api/ext/checkout ──► Razorpay hosted page (new tab)
Razorpay ─── webhook ─────────────────────────► /api/webhooks/razorpay ──► Pro on/off, pack credits
```

The quota is enforced on the server: the extension can't produce a report without spending a scan, so editing the open-source extension doesn't get around it.

| What | Where |
|---|---|
| Prices, free scans, fair-use cap, pack pricing | `src/lib/plans.ts` |
| Database tables and the atomic `consume_scan` | `supabase/schema.sql` |
| API routes | `src/app/api/ext/*`, `src/app/api/webhooks/razorpay` |
| Extension sign-in and paywall | `extension/src/panel/auth.ts`, `api.ts`, `Plans.tsx` |

## Setup

You need a free Supabase project, a Google OAuth client, an activated Razorpay account and your Vercel project. Start with Razorpay **test mode** keys and switch to live ones when everything works.

### 1. Supabase (accounts + database)
1. Create a project at [supabase.com](https://supabase.com) (the free tier is fine).
2. **SQL Editor → New query**: paste `supabase/schema.sql` and run it.
3. **Project Settings → API**: note the **Project URL**, the **anon** key (for the extension) and the **service_role** key (for the server; keep it secret).

### 2. Google sign-in
1. In [Google Cloud Console](https://console.cloud.google.com) → **APIs & Services → Credentials → Create credentials → OAuth client ID** → *Web application*.
   - Authorised redirect URI: `https://<your-project>.supabase.co/auth/v1/callback`
   - Set up the OAuth consent screen (app name Sniff Test, your support email, the privacy URL below).
2. Supabase → **Authentication → Providers → Google**: enable it and paste the client ID and secret.
3. Supabase → **Authentication → URL Configuration → Redirect URLs**: add `https://<extension-id>.chromiumapp.org/**`.
   - The extension id is shown on `chrome://extensions`. The unpacked id and the Web Store id differ, so add both.

### 3. Razorpay (payments)
1. Complete KYC and **enable international payments** (Account & Settings), so it can charge USD cards. Razorpay settles in INR.
2. **Subscriptions → Plans**: create four plans that match `src/lib/plans.ts`:

   | Plan | Period | Amount |
   |---|---|---|
   | Sniff Test Pro (USD monthly) | monthly, every 1 | USD 4.99 |
   | Sniff Test Pro (USD yearly) | yearly, every 1 | USD 49.99 |
   | Sniff Test Pro (INR monthly) | monthly, every 1 | INR 99 |
   | Sniff Test Pro (INR yearly) | yearly, every 1 | INR 999 |

3. **Account & Settings → API keys**: generate a key id and secret.
4. **Account & Settings → Webhooks → Add**: URL `https://sniff-test-nine.vercel.app/api/webhooks/razorpay`, set a secret, and tick these events:
   `subscription.activated`, `subscription.charged`, `subscription.resumed`, `subscription.cancelled`, `subscription.completed`, `subscription.halted`, `subscription.paused`, `payment_link.paid`.

Scan packs don't need anything in the dashboard: each purchase creates a payment link with the exact price.

### 4. Vercel (server)
**Settings → Environment Variables**: add everything in the "Chrome extension accounts and billing" block of `.env.example` (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, the three `RAZORPAY_*` secrets, the four `RAZORPAY_PLAN_*` ids). Then redeploy.

> Vercel's free Hobby plan doesn't allow commercial use. Once you charge money, move the project to **Vercel Pro** (or another host, see DEPLOYMENT.md).

### 5. Build the extension
Copy `extension/.env.example` to `extension/.env`, fill in `SNIFF_SUPABASE_URL` and `SNIFF_SUPABASE_ANON_KEY`, then run `npm run zip:extension`.

## Testing locally without any accounts

1. Put `EXT_DEV_AUTH=1` and `RAZORPAY_WEBHOOK_SECRET=anything` in `.env.local`, then run `npm run dev`.
2. Build the extension with `SNIFF_DEV_AUTH=1` and `SNIFF_API_URL=http://localhost:3000` in `extension/.env`.

The panel then asks for any email instead of Google, and accounts live in memory until the server restarts. You can fake a payment by posting a signed webhook body (HMAC-SHA256 of the raw body with your secret, hex, in `x-razorpay-signature`). Dev sign-in is ignored in production builds of the site.

## Rules the code follows
- **Spend order:** an active Pro plan (up to 50 a day), then free scans, then pack credits.
- **Refunds:** a scan is refunded if the analysis fails.
- **Cancelling:** stops renewal (`cancel_at_cycle_end`); Pro stays active until the paid period ends, plus 1 day of grace.
- **Failed payments:** a halted or paused subscription ends Pro immediately. Pack credits are kept.
- **Retries:** pack payments are credited once per payment link, even when Razorpay retries the webhook.

## Before you charge real money
- Razorpay is a payment gateway, not a merchant of record. You're responsible for GST/tax registration and invoices; ask a CA.
- Update the Web Store listing's privacy answers: the extension now collects an email address and sends the scanned reviews to your server (see `extension/STORE_LISTING.md`).
- Scanning Google Maps on behalf of paying users raises the Google Maps Terms of Service risk. Read the README's compliance section and get advice.
