import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, MapPinned, RotateCw, ShieldCheck, X } from 'lucide-react';
import { analyzeReviews } from '@/lib/analysis';
import { buildDemo, type DemoKey } from '@/lib/demo';
import type { AuditResult, PlaceInfo } from '@/lib/types';
import { Results } from '@/components/Results';
import { Logo, Stars, Wordmark } from '@/components/ui';
import { PORT_NAME, type RuntimeNotice, type ScanEvent } from '../messages';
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
      const result = analyzeReviews(ev.reviews, ev.place, 'extension');
      const warnings = warningsFor(ev);
      resultsByTab.current.set(tabId, { key: placeKey(ev.place), result, warnings });
      setView({ kind: 'done', result, warnings });
      if (settings.markOnPage) showMarks(result, true);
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
    if (!found) {
      setToast('That review isn’t on the page any more. Scan again to bring it back.');
      setTimeout(() => setToast(null), 3500);
    }
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <a href={SITE_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2">
          <Logo className="h-7 w-7" />
          <Wordmark className="text-xl" />
        </a>
        <a
          href={`${SITE_URL}/#how`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 text-sm text-muted underline-offset-4 hover:text-ink hover:underline"
        >
          How it works <ArrowUpRight className="h-3.5 w-3.5" />
        </a>
      </header>

      <main className="flex-1 px-4 pt-2 pb-6">
        {view.kind === 'loading' && <p className="font-hand mt-16 text-center text-2xl text-muted animate-wobble">sniffing around…</p>}
        {view.kind === 'connect' && <Connect reason={view.reason} />}
        {view.kind === 'no-place' && <NoPlace signedOut={view.signedOut} />}
        {view.kind === 'ready' && (
          <Ready place={view.place} signedOut={view.signedOut} settings={settings} update={update} onScan={() => scan(view.place)} />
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
      </main>

      <footer className="flex items-center justify-center gap-1.5 border-t border-dashed border-line px-4 py-3 text-xs text-muted">
        <ShieldCheck className="h-3.5 w-3.5" /> Runs in your browser. Nothing is uploaded.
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
  onScan,
}: {
  place: PlaceInfo;
  signedOut: boolean;
  settings: Settings;
  update: (patch: Partial<Settings>) => void;
  onScan: () => void;
}) {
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
        Sniff the reviews
      </button>
      <p className="mt-3 text-center text-xs leading-relaxed text-muted">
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

function previewView(kind = new URLSearchParams(location.search).get('preview') ?? 'done'): View {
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
