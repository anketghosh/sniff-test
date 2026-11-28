import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, MapPinned, RotateCw, ShieldCheck, X } from 'lucide-react';
import { analyzeReviews } from '@/lib/analysis';
import { buildDemo, type DemoKey } from '@/lib/demo';
import { type AccountView, type Currency, FREE_SCANS } from '@/lib/plans';
import type { AuditResult, PlaceInfo } from '@/lib/types';
import { Results } from '@/components/Results';
import { Logo, Stars, Wordmark } from '@/components/ui';
import { PORT_NAME, type RuntimeNotice, type ScanEvent } from '../messages';
import { ApiError, analyze, cancelSubscription, checkout, getAccount } from './api';
import { type Session, loadSession, signIn, signOut } from './auth';
import { CONFIG } from './config';
import { Plans } from './Plans';
import {
  DEFAULT_SETTINGS,
  SITE_URL,
  type Settings,
  activeTab,
  inExtension,
  inject,
  isMaps,
  loadSettings,
  pageStatus,
  saveSettings,
  send,
} from './bridge';

type Stage = Extract<ScanEvent, { type: 'progress' }>['stage'];

type View =
  | { kind: 'loading' }
  | { kind: 'connect'; reason: 'not-maps' | 'needs-click' }
  | { kind: 'no-place'; signedOut: boolean }
  | { kind: 'ready'; place: PlaceInfo; signedOut: boolean }
  | { kind: 'scanning'; place: PlaceInfo; stage: Stage; loaded: number; target: number }
  | { kind: 'done'; result: AuditResult; warnings: string[] }
  | { kind: 'error'; message: string };

const SIZES = [
  { n: 50, label: 'quick' },
  { n: 100, label: 'balanced' },
  { n: 200, label: 'thorough' },
  { n: 400, label: 'deep' },
];

const STAGE_TEXT: Record<Stage, string> = {
  opening: 'Opening the reviews…',
  sorting: 'Sorting newest first…',
  loading: 'Reading reviews…',
  expanding: 'Unfolding the long ones…',
  reading: 'Doing the maths…',
};

// The same place keeps its id in the URL (…!1s0x…:0x…) while the map moves around.
const placeKey = (p: PlaceInfo) => p.url?.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i)?.[1] ?? p.name;

function warningsFor(ev: Extract<ScanEvent, { type: 'done' }>): string[] {
  const n = ev.reviews.length;
  const w: string[] = [];
  if (ev.limited)
    w.push(`Google showed only ${n} reviews because you aren’t signed in. Sign in to Google in this browser and scan again for a full check.`);
  else if (n < 20) w.push(`Only ${n} reviews were available, so treat the score as a rough guide.`);
  if (!/^en\b/i.test(ev.language)) w.push('Google Maps isn’t in English here, so the wording and date checks may miss some things.');
  return w;
}

export function Panel() {
  const [view, setView] = useState<View>(inExtension ? { kind: 'loading' } : previewView());
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [toast, setToast] = useState<string | null>(null);
  // undefined = still loading; null = signed out. Scanning requires an account.
  const [session, setSession] = useState<Session | null | undefined>(inExtension ? undefined : previewSession());
  const [account, setAccount] = useState<AccountView | null>(inExtension ? null : PREVIEW_ACCOUNT);
  const [plans, setPlans] = useState<'quota' | 'account' | null>(!inExtension && previewKind() === 'plans' ? 'quota' : null);

  const flash = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 4000);
  };

  const loadAccount = useCallback(async () => {
    try {
      setAccount(await getAccount());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await signOut();
        setSession(null);
      }
    }
  }, []);
  const tabIdRef = useRef<number | null>(null);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const resultsByTab = useRef(new Map<number, { key: string; result: AuditResult; warnings: string[] }>());

  const update = (patch: Partial<Settings>) =>
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });

  const refresh = useCallback(async () => {
    if (portRef.current) return; // never disturb a running scan
    const tab = await activeTab();
    if (tab?.id === undefined) return setView({ kind: 'connect', reason: 'needs-click' });
    tabIdRef.current = tab.id;
    let status = await pageStatus(tab.id);
    // tab.url is only visible while the toolbar click's grant lasts, which is also when injecting works.
    if (!status && isMaps(tab.url) && (await inject(tab.id))) status = await pageStatus(tab.id);
    if (!status) return setView({ kind: 'connect', reason: tab.url && !isMaps(tab.url) ? 'not-maps' : 'needs-click' });
    if (!status.place) return setView({ kind: 'no-place', signedOut: status.signedOut });
    const saved = resultsByTab.current.get(tab.id);
    if (saved && saved.key === placeKey(status.place)) return setView({ kind: 'done', result: saved.result, warnings: saved.warnings });
    setView({ kind: 'ready', place: status.place, signedOut: status.signedOut });
  }, []);

  // Session and account. The account is re-read when the panel gets focus again, e.g. after paying in another tab.
  useEffect(() => {
    if (!inExtension) return;
    void loadSession().then((s) => {
      setSession(s);
      if (s) void loadAccount();
    });
    const onFocus = () => void loadSession().then((s) => s && loadAccount());
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadAccount]);

  useEffect(() => {
    if (!inExtension) return;
    // Settings first, so a scan started straight away uses the saved size.
    void loadSettings().then((saved) => {
      setSettings(saved);
      return refresh();
    });
    const onMessage = (msg: RuntimeNotice, sender: chrome.runtime.MessageSender) => {
      if (msg.type === 'reader-ready' || (msg.type === 'page-changed' && sender.tab?.id === tabIdRef.current)) void refresh();
    };
    const onActivated = () => void refresh();
    const onUpdated = (tabId: number, info: chrome.tabs.OnUpdatedInfo) => {
      if (tabId === tabIdRef.current && info.status === 'complete') void refresh();
    };
    chrome.runtime.onMessage.addListener(onMessage);
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, [refresh]);

  const showMarks = (result: AuditResult, on: boolean) => {
    const tabId = tabIdRef.current;
    if (!inExtension || tabId === null) return;
    if (!on) return void send(tabId, { type: 'unmark' });
    const marks = result.reviews
      .filter((r) => r.flagged)
      .map((r) => ({ id: r.id, mark: r.suspicion >= 0.7 ? ('very' as const) : ('sus' as const), reasons: r.flags.map((f) => f.label) }));
    void send(tabId, { type: 'mark', marks });
  };

  const scan = (place: PlaceInfo) => {
    if (!inExtension) {
      setView(previewView('scanning'));
      setTimeout(() => setView(previewView('done')), 1500);
      return;
    }
    const tabId = tabIdRef.current;
    if (tabId === null) return;
    if (account?.scansLeft === 0) return setPlans('quota');
    const target = settings.target;
    setView({ kind: 'scanning', place, stage: 'opening', loaded: 0, target });
    const port = chrome.tabs.connect(tabId, { name: PORT_NAME });
    portRef.current = port;
    const finish = () => {
      portRef.current = null;
      port.disconnect();
    };
    port.onMessage.addListener((ev: ScanEvent) => {
      if (ev.type === 'progress') {
        setView((v) => (v.kind === 'scanning' ? { ...v, stage: ev.stage, loaded: ev.loaded } : v));
        return;
      }
      finish();
      if (ev.type === 'error') {
        if (ev.code === 'cancelled') void refresh();
        else setView({ kind: 'error', message: ev.message });
        return;
      }
      // The server spends one scan and runs the analysis, so the quota can't be skipped.
      setView({ kind: 'scanning', place, stage: 'reading', loaded: ev.reviews.length, target });
      analyze(ev.place, ev.reviews).then(
        ({ result, account: next }) => {
          setAccount(next);
          const warnings = warningsFor(ev);
          resultsByTab.current.set(tabId, { key: placeKey(ev.place), result, warnings });
          setView({ kind: 'done', result, warnings });
          if (settings.markOnPage) showMarks(result, true);
        },
        async (err: unknown) => {
          if (err instanceof ApiError && err.status === 402) {
            if (err.account) setAccount(err.account);
            setPlans('quota');
            return void refresh();
          }
          if (err instanceof ApiError && err.status === 401) {
            await signOut();
            setSession(null);
            return;
          }
          setView({ kind: 'error', message: err instanceof Error ? err.message : 'Something went wrong.' });
        },
      );
    });
    port.onDisconnect.addListener(() => {
      if (portRef.current !== port) return;
      portRef.current = null;
      setView({ kind: 'error', message: 'The Google Maps tab was closed or reloaded during the scan.' });
    });
    port.postMessage({ type: 'start', options: { target, newestFirst: settings.newestFirst } });
  };

  const cancel = () => portRef.current?.postMessage({ type: 'cancel' });

  const rescan = () => {
    const tabId = tabIdRef.current;
    if (tabId !== null) resultsByTab.current.delete(tabId);
    if (inExtension) void refresh();
    else setView(previewView('ready'));
  };

  const locate = async (id: string) => {
    const tabId = tabIdRef.current;
    if (!inExtension || tabId === null) return;
    const found = await send<boolean>(tabId, { type: 'locate', id });
    if (!found) flash('That review isn’t on the page any more. Scan again to bring it back.');
  };

  const startCheckout = async (kind: 'monthly' | 'yearly' | 'pack', currency: Currency, scans?: number) => {
    if (!inExtension) return flash('Preview: this opens Razorpay’s checkout in a new tab.');
    try {
      await chrome.tabs.create({ url: await checkout(kind, currency, scans) });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Couldn’t open the checkout.');
    }
  };

  const cancelPlan = async () => {
    if (!inExtension) return;
    try {
      setAccount(await cancelSubscription());
      flash('Done. Your plan won’t renew, and Pro stays on until the period ends.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Couldn’t cancel. Please try again.');
    }
  };

  const doSignIn = async (devEmail?: string) => {
    if (!inExtension) return setSession({ accessToken: 'preview', refreshToken: '', expiresAt: Number.MAX_SAFE_INTEGER, email: 'you@example.com' });
    setSession(await signIn(devEmail));
    await loadAccount();
  };

  const doSignOut = async () => {
    await signOut();
    setSession(null);
    setAccount(null);
    setPlans(null);
  };

  const signedIn = session !== null && session !== undefined;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <a href={SITE_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2">
          <Logo className="h-7 w-7" />
          <Wordmark className="text-xl" />
        </a>
        {signedIn && account ? (
          <button
            onClick={() => setPlans('account')}
            className={`rounded-full border px-3 py-1 text-sm font-semibold transition hover:border-ink/40 ${
              account.plan === 'pro' ? 'border-brand bg-brand-soft text-brand' : account.scansLeft === 0 ? 'border-bad/50 bg-bad-soft text-bad' : 'border-line bg-surface'
            }`}
          >
            {account.plan === 'pro' ? 'Pro ✓' : `${account.scansLeft} scan${account.scansLeft === 1 ? '' : 's'} left`}
          </button>
        ) : (
          <a
            href={`${SITE_URL}/#how`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
          >
            How it works <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        )}
      </header>

      <main className="flex-1 px-4 pt-2 pb-6">
        {session === undefined && <p className="font-hand mt-16 text-center text-2xl text-muted animate-wobble">sniffing around…</p>}
        {session === null && <SignIn onSignIn={doSignIn} />}
        {signedIn && plans && account && (
          <Plans account={account} reason={plans} onCheckout={startCheckout} onCancel={cancelPlan} onSignOut={() => void doSignOut()} onClose={() => setPlans(null)} />
        )}
        {signedIn && !plans && <>
        {view.kind === 'loading' && <p className="font-hand mt-16 text-center text-2xl text-muted animate-wobble">sniffing around…</p>}
        {view.kind === 'connect' && <Connect reason={view.reason} />}
        {view.kind === 'no-place' && <NoPlace signedOut={view.signedOut} />}
        {view.kind === 'ready' && (
          <Ready place={view.place} signedOut={view.signedOut} settings={settings} update={update} account={account} onScan={() => scan(view.place)} />
        )}
        {view.kind === 'scanning' && <Scanning view={view} onCancel={cancel} />}
        {view.kind === 'done' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={rescan} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm font-semibold transition hover:border-ink/40">
                <RotateCw className="h-3.5 w-3.5" /> Scan again
              </button>
              {inExtension && (
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="accent-[var(--brand)]"
                    checked={settings.markOnPage}
                    onChange={(e) => {
                      update({ markOnPage: e.target.checked });
                      showMarks(view.result, e.target.checked);
                    }}
                  />
                  Mark them on Maps
                </label>
              )}
            </div>
            <Results result={view.result} cached={false} warnings={view.warnings} onLocate={inExtension ? locate : undefined} />
          </div>
        )}
        {view.kind === 'error' && (
          <div className="paper mt-4 p-6 text-center">
            <p className="font-hand text-3xl text-bad">hmm, that didn’t work</p>
            <p className="mt-2 leading-relaxed text-muted">{view.message}</p>
            <button onClick={() => void refresh()} className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-brand px-5 py-2.5 font-semibold text-brand-ink">
              <ArrowLeft className="h-4 w-4" /> Try again
            </button>
          </div>
        )}
        </>}
      </main>

      <footer className="flex items-center justify-center gap-1.5 border-t border-dashed border-line px-4 py-3 text-center text-xs text-muted">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Only the reviews you scan are sent for analysis. Never your browsing.
      </footer>

      {toast && (
        <div role="status" className="fixed inset-x-4 bottom-14 z-50 flex items-start gap-2 rounded-2xl bg-ink px-4 py-3 text-sm text-canvas shadow-lg">
          <span className="flex-1">{toast}</span>
          <button onClick={() => setToast(null)} aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- views ----------

function Connect({ reason }: { reason: 'not-maps' | 'needs-click' }) {
  const steps = [
    'Open Google Maps and click on a place: a café, hotel, clinic, anything.',
    'Click the Sniff Test button in your toolbar (or press Alt+Shift+S).',
    'Hit “Sniff the reviews” and get the verdict in under a minute.',
  ];
  return (
    <div className="animate-rise">
      <h1 className="font-display mt-4 text-3xl leading-tight font-semibold">
        Do the reviews pass the <span className="text-bad italic">sniff test</span>?
      </h1>
      <p className="mt-3 leading-relaxed text-muted">
        {reason === 'not-maps'
          ? 'Sniff Test works on Google Maps places. Open one and it’ll check the reviews for you.'
          : 'Sniff Test only reads a tab when you click its toolbar button, so click it once on the Google Maps tab you want checked.'}
      </p>
      <ol className="paper mt-5 space-y-4 p-5">
        {steps.map((s, i) => (
          <li key={s} className="flex gap-3">
            <span className="font-hand flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xl text-brand">{i + 1}</span>
            <span className="pt-1 leading-snug">{s}</span>
          </li>
        ))}
      </ol>
      {inExtension && (
        <button
          onClick={() => void chrome.tabs.create({ url: 'https://www.google.com/maps' })}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-brand px-5 py-3 font-semibold text-brand-ink transition hover:-translate-y-px"
        >
          <MapPinned className="h-4 w-4" /> Open Google Maps
        </button>
      )}
      <p className="font-hand mt-6 text-center text-lg text-muted">tip: pin Sniff Test from the puzzle-piece menu so it’s one click away</p>
    </div>
  );
}

function SignIn({ onSignIn }: { onSignIn: (devEmail?: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSignIn(CONFIG.devAuth ? email : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in didn’t work. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="animate-rise">
      <h1 className="font-display mt-4 text-3xl leading-tight font-semibold">
        Do the reviews pass the <span className="text-bad italic">sniff test</span>?
      </h1>
      <p className="mt-3 leading-relaxed text-muted">
        Sign in to start. Your first <span className="font-semibold text-ink">{FREE_SCANS} scans are free</span>, no card needed.
      </p>
      <ul className="paper mt-5 space-y-3 p-5 text-sm leading-snug">
        {['Trust score for any Google Maps place', 'The rating with suspicious reviews taken out', 'Fake-looking reviews marked right on Maps'].map((t) => (
          <li key={t} className="flex gap-2.5">
            <span className="font-hand text-xl leading-none text-good">✓</span> {t}
          </li>
        ))}
      </ul>
      {CONFIG.devAuth && (
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="dev login: any email"
          className="mt-5 w-full rounded-full border border-line bg-surface px-4 py-2.5 text-sm outline-none focus:border-brand"
        />
      )}
      <button
        onClick={() => void go()}
        disabled={busy}
        className="mt-5 inline-flex w-full items-center justify-center gap-2.5 rounded-full border border-line bg-surface px-5 py-3 font-semibold shadow-sm transition hover:-translate-y-px hover:border-ink/40 disabled:opacity-60"
      >
        <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
          <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
          <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
        </svg>
        {busy ? 'Signing in…' : 'Continue with Google'}
      </button>
      {error && <p className="mt-3 text-center text-sm text-bad">{error}</p>}
      <p className="mt-4 text-center text-xs leading-relaxed text-muted">
        We only use your email for your account. See our{' '}
        <a href={`${SITE_URL}/privacy`} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          privacy policy
        </a>
        .
      </p>
    </div>
  );
}

function SignedOutNote() {
  return (
    <p className="mt-4 rounded-2xl border border-dashed border-warn/50 bg-warn-soft/60 px-4 py-3 text-sm leading-relaxed">
      <span className="font-hand mr-1 text-lg text-warn">heads up:</span>
      You aren’t signed in to Google, so Maps only shows a handful of reviews. Sign in for a proper check.
    </p>
  );
}

function NoPlace({ signedOut }: { signedOut: boolean }) {
  return (
    <div className="animate-rise pt-6 text-center">
      <MapPinned className="mx-auto h-10 w-10 text-brand" strokeWidth={1.5} />
      <p className="font-display mt-3 text-2xl font-semibold">Pick a place</p>
      <p className="mx-auto mt-2 max-w-xs leading-relaxed text-muted">Search for a restaurant, hotel or shop and open it. This panel updates by itself.</p>
      {signedOut && <SignedOutNote />}
    </div>
  );
}

function Ready({
  place,
  signedOut,
  settings,
  update,
  account,
  onScan,
}: {
  place: PlaceInfo;
  signedOut: boolean;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  account: AccountView | null;
  onScan: () => void;
}) {
  const empty = account?.scansLeft === 0;
  return (
    <div className="animate-rise">
      <div className="paper mt-2 p-5">
        <p className="font-hand text-xl text-muted">checking</p>
        <p className="font-display text-2xl leading-tight font-semibold text-balance">{place.name}</p>
        {place.statedRating !== null && (
          <p className="mt-2 flex items-center gap-2 text-sm text-muted">
            <span className="font-semibold text-ink tabular-nums">{place.statedRating.toFixed(1)}</span>
            <Stars value={place.statedRating} size={14} />
            {place.totalReviews !== null && <span>{place.totalReviews.toLocaleString()} reviews on Google</span>}
          </p>
        )}
      </div>

      {signedOut && <SignedOutNote />}

      <fieldset className="mt-5">
        <legend className="text-xs tracking-[0.14em] text-muted uppercase">How many reviews to read</legend>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {SIZES.map((s) => (
            <button
              key={s.n}
              onClick={() => update({ target: s.n })}
              aria-pressed={settings.target === s.n}
              className={`rounded-2xl border px-1 py-2 text-center transition ${
                settings.target === s.n ? 'border-ink bg-ink text-canvas' : 'border-line bg-surface hover:border-ink/40'
              }`}
            >
              <span className="block font-semibold tabular-nums">{s.n}</span>
              <span className={`block text-xs ${settings.target === s.n ? 'opacity-70' : 'text-muted'}`}>{s.label}</span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="mt-4 space-y-2.5 text-sm">
        <label className="flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" className="mt-0.5 accent-[var(--brand)]" checked={settings.newestFirst} onChange={(e) => update({ newestFirst: e.target.checked })} />
          <span>
            <span className="font-medium">Newest first</span> <span className="text-muted">(recommended: shows what’s happening now)</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2.5">
          <input type="checkbox" className="mt-0.5 accent-[var(--brand)]" checked={settings.markOnPage} onChange={(e) => update({ markOnPage: e.target.checked })} />
          <span>
            <span className="font-medium">Mark suspicious reviews on Google Maps</span>
          </span>
        </label>
      </div>

      <button
        onClick={onScan}
        className="mt-6 w-full rounded-full bg-brand px-5 py-3.5 font-display text-lg font-semibold text-brand-ink shadow-[0_8px_20px_-10px_var(--brand)] transition hover:-translate-y-px"
      >
        {empty ? 'Get more scans' : 'Sniff the reviews'}
      </button>
      {account && (
        <p className="font-hand mt-2 text-center text-lg text-muted">
          {account.plan === 'pro'
            ? 'pro · unlimited scans'
            : empty
              ? 'you’ve used all your scans'
              : `uses 1 of your ${account.scansLeft} scan${account.scansLeft === 1 ? '' : 's'}`}
        </p>
      )}
      <p className="mt-2 text-center text-xs leading-relaxed text-muted">
        It scrolls the review list in your tab for you. Keep the tab open until it’s done.
      </p>
    </div>
  );
}

function Scanning({ view, onCancel }: { view: Extract<View, { kind: 'scanning' }>; onCancel: () => void }) {
  const pct = view.stage === 'opening' || view.stage === 'sorting' ? 4 : Math.min(100, Math.max(6, (view.loaded / view.target) * 100));
  return (
    <div className="animate-rise pt-4">
      <p className="font-hand text-center text-3xl text-muted animate-wobble">sniff… sniff…</p>
      <div className="paper mt-5 p-5">
        <p className="font-display text-xl leading-tight font-semibold">{view.place.name}</p>
        <p className="mt-3 flex items-baseline justify-between text-sm">
          <span>{STAGE_TEXT[view.stage]}</span>
          {view.stage !== 'opening' && view.stage !== 'sorting' && (
            <span className="text-muted tabular-nums">
              {view.loaded} / {view.target}
            </span>
          )}
        </p>
        <div className="mt-2 h-3 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full rounded-full bg-brand transition-all duration-500" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <button onClick={onCancel} className="mx-auto mt-5 block rounded-full border border-line px-5 py-2 text-sm font-semibold text-muted hover:border-ink/40 hover:text-ink">
        Cancel
      </button>
    </div>
  );
}

// ---------- preview (panel.html opened outside the extension) ----------
// ?preview=done|ready|scanning|connect|no-place|signin|plans  &demo=botfarm|bomb|polarised|organic  &pro=1

const previewKind = () => new URLSearchParams(location.search).get('preview') ?? 'done';

function previewSession(): Session | null {
  return previewKind() === 'signin' ? null : { accessToken: 'preview', refreshToken: '', expiresAt: Number.MAX_SAFE_INTEGER, email: 'you@example.com' };
}

const PREVIEW_ACCOUNT: AccountView =
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('pro')
    ? { email: 'you@example.com', plan: 'pro', proUntil: '2026-12-29T00:00:00Z', interval: 'monthly', currency: 'INR', subscriptionStatus: 'active', cancelAtPeriodEnd: false, freeLeft: 0, credits: 0, scansLeft: null, dailyLeft: 48 }
    : { email: 'you@example.com', plan: 'free', proUntil: null, interval: null, currency: null, subscriptionStatus: null, cancelAtPeriodEnd: false, freeLeft: 7, credits: 0, scansLeft: 7, dailyLeft: null };

function previewView(kind = previewKind()): View {
  const key = (new URLSearchParams(location.search).get('demo') ?? 'botfarm') as DemoKey;
  const { place, reviews } = buildDemo(key);
  switch (kind) {
    case 'connect':
      return { kind: 'connect', reason: 'needs-click' };
    case 'no-place':
      return { kind: 'no-place', signedOut: true };
    case 'ready':
      return { kind: 'ready', place, signedOut: false };
    case 'scanning':
      return { kind: 'scanning', place, stage: 'loading', loaded: 64, target: 100 };
    default:
      return { kind: 'done', result: analyzeReviews(reviews, place, 'extension'), warnings: [] };
  }
}
