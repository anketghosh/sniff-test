// Runs inside the Google Maps tab. The background worker injects it when the user clicks the
// toolbar button (activeTab), so it never runs on a page the user didn't ask about.
//
// It only reads what Google already shows the signed-in user, the same way a person would:
// open the Reviews tab, sort by newest, scroll the list to load more, expand "More" and read the
// cards. Nothing leaves the browser; the reviews go to the extension's side panel for analysis.
//
// Google's class names are obfuscated and change now and then, so every lookup has a fallback
// based on stable attributes (data-review-id, role, aria-label). If Maps changes its markup,
// SEL and the read* functions are the only place to update.

import { parseRelativeDate } from '@/lib/importers';
import type { PlaceInfo, Review } from '@/lib/types';
import { PORT_NAME, type PageStatus, type PanelRequest, type ReviewMark, type ScanCommand, type ScanEvent, type ScanOptions } from './messages';

declare global {
  interface Window {
    __sniffTestReader?: boolean;
  }
}

const SEL = {
  placeName: 'h1.DUwDvf, [role="main"] h1',
  tab: 'button[role="tab"], [role="tab"]',
  moreReviews: 'button[aria-label^="More reviews"], button[jsaction*="moreReviews"]',
  sortButton: 'button[aria-label*="Sort" i], button[data-value="Sort"]',
  sortOption: '[role="menuitemradio"]',
  reviewer: '.d4r55',
  reviewerMeta: '.RfnDt',
  stars: '.kvMYJc[role="img"], [role="img"][aria-label*="star" i]',
  scoreText: '.fzvQIb', // hotels show "4/5" instead of stars
  date: '.rsqaWe, .xRkPPb',
  text: '.MyEned .wiI7pd',
  anyText: '.wiI7pd',
  ownerReply: '.CDe7pd',
  expand: 'button.w8nwRe, button[jsaction*="expandReview"]',
  address: 'button[data-item-id="address"]',
  signIn: 'a[href*="accounts.google.com/ServiceLogin"], a[href*="accounts.google.com/v3/signin"]',
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean, timeout: number, every = 150): Promise<boolean> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(every);
  }
  return check();
}

const parseNumber = (s: string) => {
  // "1,234" / "1.234" / "1 234" → 1234; "1.2K" → 1200
  const m = s.replace(/ /g, ' ').match(/(\d[\d.,\s]*)\s*([kK])?/);
  if (!m) return null;
  if (m[2]) return Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
  const n = Number(m[1].replace(/[.,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ---------- page reading ----------

/** The open place's panel and name. The Reviews tab has no <h1>, but the panel keeps the name as its aria-label. */
function placePanel(): { main: HTMLElement; name: string } | null {
  if (!/\/maps\/place\//.test(location.pathname)) return null;
  const h1 = document.querySelector<HTMLElement>(SEL.placeName);
  const main = h1?.closest<HTMLElement>('[role="main"]') ?? document.querySelector<HTMLElement>('[role="main"][aria-label]');
  const name = (h1?.textContent || main?.getAttribute('aria-label') || '').trim();
  return name ? { main: main ?? document.body, name } : null;
}

let lastAddress: { name: string; address?: string } | null = null;

function readPlace(): PlaceInfo | null {
  const panel = placePanel();
  if (!panel) return null;
  const { main, name } = panel;

  // Average: the big number on the Reviews tab, or the one next to the stars on the overview.
  const ratingText =
    main.querySelector('.fontDisplayLarge')?.textContent ??
    main.querySelector('.F7nice span[aria-hidden="true"]')?.textContent ??
    main.querySelector('[role="img"][aria-label]')?.getAttribute('aria-label') ??
    '';
  const ratingMatch = ratingText.match(/^\s*(\d[.,]\d)/);
  const statedRating = ratingMatch ? Number(ratingMatch[1].replace(',', '.')) : null;

  // Total: "142 reviews" text/aria-label, else the sum of the star histogram ("5 stars, 105 reviews").
  let totalReviews: number | null = null;
  for (const el of main.querySelectorAll<HTMLElement>('[aria-label], .fontBodySmall')) {
    const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
    if (label.length < 40 && /^\(?\d[\d.,\s]*\)?\s*reviews?$/i.test(label)) {
      totalReviews = parseNumber(label);
      break;
    }
  }
  if (totalReviews === null) {
    const rows = [...main.querySelectorAll('[role="img"][aria-label]')]
      .map((el) => el.getAttribute('aria-label')?.match(/^\s*[1-5]\s+stars?,\s*([\d.,\s]+)\s+reviews?/i)?.[1])
      .filter((v): v is string => Boolean(v));
    if (rows.length === 5) totalReviews = rows.reduce((s, v) => s + (parseNumber(v) ?? 0), 0);
  }

  // The address is only on the overview tab, so remember it for when we're on the Reviews tab.
  const address = main.querySelector(SEL.address)?.textContent?.trim() || undefined;
  if (address) lastAddress = { name, address };
  const url = location.href.replace(/[?&]g_ep=[^&]*/, '');

  return { name, url, statedRating, totalReviews, address: address ?? (lastAddress?.name === name ? lastAddress.address : undefined) };
}

function isSignedOut(): boolean {
  return Boolean(document.querySelector(SEL.signIn)) || /limited view of Google Maps/i.test(document.body.innerText.slice(-4000));
}

/** Top-level review cards (Google nests extra elements carrying the same data-review-id). */
function cards(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-review-id]')].filter(
    (el) => el.matches('div') && !el.parentElement?.closest('[data-review-id]'),
  );
}

function scrollerFor(el: HTMLElement | undefined): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node && node !== document.body) {
    const { overflowY } = getComputedStyle(node);
    if (/(auto|scroll)/.test(overflowY) && node.scrollHeight > node.clientHeight + 10) return node;
    node = node.parentElement;
  }
  return null;
}

function readCard(card: HTMLElement): Review | null {
  const id = card.dataset.reviewId;
  if (!id) return null;
  const q = (s: string) => card.querySelector<HTMLElement>(s);

  const author = q(SEL.reviewer)?.textContent?.trim() || card.getAttribute('aria-label')?.trim() || 'Anonymous';

  // "Local Guide · 123 reviews · 45 photos" or "8 reviews" or "1 review". Google lists the
  // review count before photos, so the first segment with a number is the review count.
  const meta = q(SEL.reviewerMeta)?.textContent ?? '';
  const segments = meta.split('·').map((s) => s.trim()).filter(Boolean);
  const countSeg = segments.find((s) => /review/i.test(s)) ?? segments.find((s) => /\d/.test(s));
  const authorReviewCount = countSeg && !/photo/i.test(countSeg) ? parseNumber(countSeg) : null;
  const isLocalGuide = segments.some((s) => !/\d/.test(s)); // "Local Guide", in any language

  const starLabel = q(SEL.stars)?.getAttribute('aria-label') ?? '';
  const scoreText = q(SEL.scoreText)?.textContent ?? '';
  const ratingMatch = starLabel.match(/(\d(?:[.,]\d)?)/) ?? scoreText.match(/^\s*(\d(?:[.,]\d)?)\s*\/\s*5/);
  const rating = ratingMatch ? Math.min(5, Math.max(1, Number(ratingMatch[1].replace(',', '.')))) : null;

  const dateText = q(SEL.date)?.textContent ?? '';
  const relative = dateText.match(/(?:edited\s+)?(?:a|an|one|\d+)\s+(?:minute|hour|day|week|month|year)s?\s+ago|yesterday|today/i)?.[0];
  const date = relative ? parseRelativeDate(relative) : null;

  const textEl = q(SEL.text) ?? [...card.querySelectorAll<HTMLElement>(SEL.anyText)].find((el) => !el.closest(SEL.ownerReply));
  const text = (textEl?.innerText ?? '').trim();

  return {
    id,
    author,
    rating,
    text,
    date,
    datePrecision: date ? 'approx' : 'none',
    relativeDate: relative ?? (dateText.trim() || undefined),
    authorReviewCount,
    isLocalGuide,
    hasOwnerResponse: Boolean(q(SEL.ownerReply)),
  };
}

// ---------- scanning ----------

function reviewsTab(): HTMLElement | null {
  const tabs = [...document.querySelectorAll<HTMLElement>(SEL.tab)];
  return tabs.find((t) => /review/i.test(t.getAttribute('aria-label') ?? t.textContent ?? '')) ?? (tabs.length >= 2 ? tabs[1] : null);
}

async function openReviews(): Promise<boolean> {
  const tab = reviewsTab();
  if (tab && tab.getAttribute('aria-selected') === 'true' && cards().length) return true;
  const button = tab ?? document.querySelector<HTMLElement>(SEL.moreReviews);
  if (!button) return cards().length > 0;
  button.click();
  return waitFor(() => cards().length > 0, 8000);
}

async function sortNewest(): Promise<void> {
  const sort = document.querySelector<HTMLElement>(SEL.sortButton);
  if (!sort) return;
  const firstBefore = cards()[0]?.dataset.reviewId;
  sort.click();
  if (!(await waitFor(() => document.querySelectorAll(SEL.sortOption).length > 1, 3000))) return;
  const options = [...document.querySelectorAll<HTMLElement>(SEL.sortOption)];
  // Order is Most relevant, Newest, Highest, Lowest in every language
  const newest = options.find((o) => /newest/i.test(o.textContent ?? '')) ?? options[1];
  if (newest.getAttribute('aria-checked') === 'true') {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return;
  }
  newest.click();
  await waitFor(() => cards()[0]?.dataset.reviewId !== firstBefore, 4000);
  await waitFor(() => cards().length > 0, 4000);
}

async function expandAll(isCancelled: () => boolean) {
  const buttons = cards().flatMap((c) => [...c.querySelectorAll<HTMLElement>(SEL.expand)]);
  for (let i = 0; i < buttons.length && !isCancelled(); i++) {
    if (buttons[i].getAttribute('aria-expanded') !== 'true') buttons[i].click();
    if (i % 25 === 24) await sleep(120);
  }
  await sleep(250);
}

let scanning = false;

async function scan(options: ScanOptions, emit: (e: ScanEvent) => void, isCancelled: () => boolean): Promise<ScanEvent> {
  const startPlace = readPlace();
  if (!startPlace) return { type: 'error', code: 'not-a-place', message: 'Open a single place on Google Maps first.' };

  emit({ type: 'progress', stage: 'opening', loaded: 0, target: options.target });
  if (!(await openReviews()))
    return { type: 'error', code: 'no-reviews', message: 'Couldn’t find any reviews for this place.' };

  if (options.newestFirst) {
    emit({ type: 'progress', stage: 'sorting', loaded: cards().length, target: options.target });
    await sortNewest();
  }

  // Load more by scrolling the review list, as a person would. Stop at the target, at the end
  // of the list, or after a few scrolls that bring nothing new.
  let endOfList = false;
  let stalls = 0;
  while (cards().length < options.target) {
    if (isCancelled()) return { type: 'error', code: 'cancelled', message: 'Scan cancelled.' };
    const list = cards();
    const scroller = scrollerFor(list[list.length - 1]);
    if (!scroller) {
      endOfList = true;
      break;
    }
    const before = list.length;
    scroller.scrollTop = scroller.scrollHeight;
    const grew = await waitFor(() => cards().length > before, 3500);
    emit({ type: 'progress', stage: 'loading', loaded: Math.min(cards().length, options.target), target: options.target });
    if (grew) {
      stalls = 0;
      continue;
    }
    if (++stalls >= 3) {
      endOfList = true;
      break;
    }
    scroller.scrollTop = Math.max(0, scroller.scrollTop - 600); // nudge, then try again
    await sleep(400);
  }

  emit({ type: 'progress', stage: 'expanding', loaded: Math.min(cards().length, options.target), target: options.target });
  await expandAll(isCancelled);
  if (isCancelled()) return { type: 'error', code: 'cancelled', message: 'Scan cancelled.' };

  emit({ type: 'progress', stage: 'reading', loaded: Math.min(cards().length, options.target), target: options.target });
  const reviews = cards()
    .slice(0, options.target)
    .map(readCard)
    .filter((r): r is Review => r !== null);
  if (!reviews.length) return { type: 'error', code: 'no-reviews', message: 'Couldn’t read any reviews on this page.' };

  // Fill gaps from before the scan: the overview tab shows the address, the Reviews tab may not.
  const latest = readPlace();
  const place: PlaceInfo = {
    ...startPlace,
    ...latest,
    statedRating: latest?.statedRating ?? startPlace.statedRating,
    totalReviews: latest?.totalReviews ?? startPlace.totalReviews,
    address: latest?.address ?? startPlace.address,
  };
  const limited = endOfList && isSignedOut() && reviews.length < Math.min(options.target, place.totalReviews ?? Infinity);
  return { type: 'done', place, reviews, limited, endOfList, language: document.documentElement.lang || 'en' };
}

// ---------- marks on the page ----------

const MARK_STYLE: Record<ReviewMark, { label: string; fg: string; bg: string; bar: string }> = {
  very: { label: 'very sus', fg: '#c0492b', bg: '#f5d9cd', bar: '#c0492b' },
  sus: { label: 'sus', fg: '#8a5a0a', bg: '#f6e3b8', bar: '#b77a12' },
  fine: { label: 'seems fine', fg: '#3f7a4f', bg: '#dfe9d6', bar: 'transparent' },
};

let marks = new Map<string, { mark: ReviewMark; reasons: string[] }>();
let observer: MutationObserver | null = null;

function applyMarks() {
  for (const card of cards()) {
    const entry = marks.get(card.dataset.reviewId ?? '');
    const existing = card.querySelector(':scope [data-sniff-mark]');
    if (!entry) {
      existing?.remove();
      continue;
    }
    if (existing?.getAttribute('data-sniff-mark') === entry.mark) continue;
    existing?.remove();
    const s = MARK_STYLE[entry.mark];
    const host = document.createElement('span');
    host.setAttribute('data-sniff-mark', entry.mark);
    host.style.cssText = 'display:block;margin:6px 0 2px;';
    // Shadow DOM keeps Google's styles and ours apart. Built with textContent, never innerHTML.
    const root = host.attachShadow({ mode: 'open' });
    const reasons = entry.reasons.join(' · ');
    const style = document.createElement('style');
    style.textContent = `
      .chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:2px 10px 2px 8px;border-radius:999px;
        font:600 12px/18px system-ui,sans-serif;color:${s.fg};background:${s.bg};}
      .dot{width:6px;height:6px;border-radius:50%;background:${s.fg};flex:none}
      .label{flex:none;white-space:nowrap}
      .why{font-weight:400;opacity:.85;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`;
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.title = `Sniff Test: ${s.label}${reasons ? ` – ${reasons}` : ''}`;
    const dot = document.createElement('span');
    dot.className = 'dot';
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = `Sniff Test: ${s.label}`;
    chip.append(dot, label);
    if (reasons) {
      const why = document.createElement('span');
      why.className = 'why';
      why.textContent = `· ${reasons}`;
      chip.append(why);
    }
    root.append(style, chip);
    const anchor = card.querySelector(SEL.reviewerMeta)?.closest('button') ?? card.querySelector(SEL.reviewer)?.parentElement;
    if (anchor?.parentElement) anchor.parentElement.insertBefore(host, anchor.nextSibling);
    else card.prepend(host);
    card.style.boxShadow = `inset 3px 0 0 ${s.bar}`;
  }
}

function setMarks(list: { id: string; mark: ReviewMark; reasons: string[] }[]) {
  marks = new Map(list.map((m) => [m.id, { mark: m.mark, reasons: m.reasons }]));
  applyMarks();
  if (!observer) {
    let pending = 0;
    // Maps re-renders cards (expanding, sorting, scrolling), so put the marks back when it does.
    observer = new MutationObserver(() => {
      clearTimeout(pending);
      pending = window.setTimeout(applyMarks, 200);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
}

function clearMarks() {
  marks.clear();
  observer?.disconnect();
  observer = null;
  for (const el of document.querySelectorAll('[data-sniff-mark]')) {
    (el.closest('[data-review-id]') as HTMLElement | null)?.style.removeProperty('box-shadow');
    el.remove();
  }
}

function locate(id: string): boolean {
  const card = cards().find((c) => c.dataset.reviewId === id);
  if (!card) return false;
  card.scrollIntoView({ block: 'center', behavior: 'smooth' });
  card.animate(
    [{ outline: '3px solid #e0a028', outlineOffset: '2px' }, { outline: '3px solid transparent', outlineOffset: '8px' }],
    { duration: 1600, easing: 'ease-out', iterations: 2 },
  );
  return true;
}

// ---------- wiring ----------

function status(): PageStatus {
  return { onMaps: true, place: readPlace(), signedOut: isSignedOut() };
}

function init() {
  chrome.runtime.onMessage.addListener((msg: PanelRequest, _sender, reply) => {
    if (msg.type === 'status') reply(status());
    else if (msg.type === 'mark') {
      setMarks(msg.marks);
      reply(true);
    } else if (msg.type === 'unmark') {
      clearMarks();
      reply(true);
    } else if (msg.type === 'locate') reply(locate(msg.id));
  });

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== PORT_NAME) return;
    let cancelled = false;
    port.onDisconnect.addListener(() => (cancelled = true));
    const post = (e: ScanEvent) => {
      if (!cancelled) port.postMessage(e);
    };
    port.onMessage.addListener(async (cmd: ScanCommand) => {
      if (cmd.type === 'cancel') {
        cancelled = true;
        return;
      }
      if (scanning) return post({ type: 'error', code: 'failed', message: 'A scan is already running in this tab.' });
      scanning = true;
      try {
        post(await scan(cmd.options, post, () => cancelled));
      } catch (err) {
        post({ type: 'error', code: 'failed', message: err instanceof Error ? err.message : 'Something went wrong while reading the page.' });
      } finally {
        scanning = false;
      }
    });
  });

  // Tell an open panel when the user moves to another place (Maps changes the URL without reloading).
  let lastKey = '';
  const timer = window.setInterval(() => {
    if (!chrome.runtime?.id) return window.clearInterval(timer); // extension reloaded or removed
    const key = `${location.pathname}|${placePanel()?.name ?? ''}`;
    if (key === lastKey) return;
    lastKey = key;
    chrome.runtime.sendMessage({ type: 'page-changed' }).catch(() => {}); // no panel open
  }, 1000);
}

if (!window.__sniffTestReader) {
  window.__sniffTestReader = true;
  init();
}
