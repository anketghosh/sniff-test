import { useState } from 'react';
import { Check, LogOut, X } from 'lucide-react';
import { type AccountView, type Currency, FREE_SCANS, PACK, PLAN_PRICES, PRO_DAILY_CAP, clampPackSize, formatMoney, packDiscount, packPrice } from '@/lib/plans';

const guessCurrency = (): Currency => (/Asia\/(Kolkata|Calcutta)/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? 'INR' : 'USD');

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function Plans({
  account,
  reason,
  onCheckout,
  onCancel,
  onSignOut,
  onClose,
}: {
  account: AccountView;
  reason: 'quota' | 'account';
  onCheckout: (kind: 'monthly' | 'yearly' | 'pack', currency: Currency, scans?: number) => Promise<void>;
  onCancel: () => Promise<void>;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const [currency, setCurrency] = useState<Currency>(account.currency ?? guessCurrency());
  const [scans, setScans] = useState(100);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const pro = account.plan === 'pro';
  const prices = PLAN_PRICES[currency];
  const yearlySaving = Math.round((1 - prices.yearly / (prices.monthly * 12)) * 100);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="animate-rise">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-hand text-xl text-muted">{reason === 'quota' ? 'out of sniffs!' : 'your account'}</p>
          <h1 className="font-display text-3xl leading-tight font-semibold">
            {reason === 'quota' ? (
              <>
                Keep <span className="text-bad italic">sniffing</span>
              </>
            ) : pro ? (
              'Sniff Test Pro'
            ) : (
              'Plans & scans'
            )}
          </h1>
        </div>
        <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-muted hover:bg-surface hover:text-ink">
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Current status */}
      <div className="paper mt-4 p-4 text-sm leading-relaxed">
        <p className="truncate font-semibold">{account.email ?? 'Signed in'}</p>
        {pro ? (
          <p className="text-muted">
            Pro {account.interval === 'yearly' ? 'yearly' : 'monthly'} · unlimited scans ({account.dailyLeft} of {PRO_DAILY_CAP} left today)
            <br />
            {account.cancelAtPeriodEnd ? 'Ends' : 'Renews'} {account.proUntil ? fmtDate(account.proUntil) : ''}
            {account.credits > 0 ? ` · ${account.credits} pack scans saved` : ''}
          </p>
        ) : (
          <p className="text-muted">
            {account.freeLeft} of {FREE_SCANS} free scans left · {account.credits} pack scans
          </p>
        )}
      </div>

      {reason === 'quota' && (
        <p className="mt-4 leading-relaxed text-muted">You’ve used your free scans. Go unlimited, or grab a pack of scans that never expire.</p>
      )}

      {/* Currency switch */}
      <div className="mt-5 flex items-center justify-between">
        <span className="text-xs tracking-[0.14em] text-muted uppercase">Pay in</span>
        <div className="inline-flex rounded-full border border-line bg-surface p-0.5 text-sm font-semibold" role="radiogroup" aria-label="Currency">
          {(['USD', 'INR'] as const).map((c) => (
            <button
              key={c}
              role="radio"
              aria-checked={currency === c}
              onClick={() => setCurrency(c)}
              className={`rounded-full px-3.5 py-1 transition ${currency === c ? 'bg-ink text-canvas' : 'text-muted hover:text-ink'}`}
            >
              {c === 'USD' ? '$ USD' : '₹ INR'}
            </button>
          ))}
        </div>
      </div>

      {/* Subscriptions */}
      {!pro && (
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          {(['monthly', 'yearly'] as const).map((interval) => (
            <button
              key={interval}
              disabled={busy !== null}
              onClick={() => run(interval, () => onCheckout(interval, currency))}
              className={`paper relative flex flex-col items-start p-4 text-left transition hover:-translate-y-px disabled:opacity-60 ${
                interval === 'yearly' ? 'ring-2 ring-brand' : ''
              }`}
            >
              {interval === 'yearly' && yearlySaving > 0 && (
                <span className="font-hand absolute -top-3 right-3 rotate-3 rounded-md bg-warn-soft px-2 text-lg text-warn">save {yearlySaving}%</span>
              )}
              <span className="text-xs tracking-[0.14em] text-muted uppercase">{interval}</span>
              <span className="font-display mt-1 text-2xl font-semibold tabular-nums">{formatMoney(prices[interval], currency)}</span>
              <span className="text-xs text-muted">per {interval === 'monthly' ? 'month' : 'year'}</span>
              <span className="mt-3 w-full rounded-full bg-brand py-1.5 text-center text-sm font-semibold text-brand-ink">
                {busy === interval ? 'Opening…' : 'Go unlimited'}
              </span>
            </button>
          ))}
        </div>
      )}
      {!pro && (
        <ul className="mt-3 space-y-1 text-sm text-muted">
          {[`Unlimited scans (fair use: ${PRO_DAILY_CAP} a day)`, 'Cancel anytime, keep it till the period ends'].map((f) => (
            <li key={f} className="flex items-center gap-2">
              <Check className="h-3.5 w-3.5 text-good" /> {f}
            </li>
          ))}
        </ul>
      )}

      {/* Scan pack */}
      <div className="paper mt-5 p-4">
        <div className="flex items-baseline justify-between">
          <p className="font-semibold">Scan pack</p>
          <p className="font-hand text-lg text-muted">never expires</p>
        </div>
        <label className="mt-3 block">
          <span className="sr-only">Number of scans</span>
          <input
            type="range"
            min={PACK.min}
            max={PACK.max}
            step={PACK.step}
            value={scans}
            onChange={(e) => setScans(clampPackSize(Number(e.target.value)))}
            className="w-full accent-[var(--brand)]"
          />
        </label>
        <div className="mt-1 flex items-end justify-between">
          <p>
            <span className="font-display text-2xl font-semibold tabular-nums">{scans}</span> <span className="text-muted">scans</span>
            {packDiscount(scans) > 0 && <span className="ml-2 rounded-full bg-good-soft px-2 py-0.5 text-xs font-semibold text-good">−{Math.round(packDiscount(scans) * 100)}%</span>}
          </p>
          <p className="font-display text-2xl font-semibold tabular-nums">{formatMoney(packPrice(scans, currency), currency)}</p>
        </div>
        <button
          disabled={busy !== null}
          onClick={() => run('pack', () => onCheckout('pack', currency, scans))}
          className="mt-3 w-full rounded-full border border-ink py-2 text-sm font-semibold transition hover:bg-ink hover:text-canvas disabled:opacity-60"
        >
          {busy === 'pack' ? 'Opening…' : `Buy ${scans} scans`}
        </button>
      </div>

      <p className="mt-3 text-center text-xs leading-relaxed text-muted">Secure payment by Razorpay opens in a new tab. Your scans show up here as soon as it’s done.</p>

      {/* Manage */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-line pt-4 text-sm">
        {pro && !account.cancelAtPeriodEnd ? (
          confirmCancel ? (
            <span className="flex items-center gap-2">
              Stop renewing?
              <button disabled={busy !== null} onClick={() => run('cancel', onCancel)} className="font-semibold text-bad underline-offset-4 hover:underline">
                {busy === 'cancel' ? 'Cancelling…' : 'Yes, cancel'}
              </button>
              <button onClick={() => setConfirmCancel(false)} className="text-muted hover:text-ink">
                No
              </button>
            </span>
          ) : (
            <button onClick={() => setConfirmCancel(true)} className="text-muted underline-offset-4 hover:text-ink hover:underline">
              Cancel subscription
            </button>
          )
        ) : (
          <span />
        )}
        <button onClick={onSignOut} className="inline-flex items-center gap-1.5 text-muted hover:text-ink">
          <LogOut className="h-3.5 w-3.5" /> Sign out
        </button>
      </div>
    </div>
  );
}
