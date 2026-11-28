// POST /api/ext/analyze  { place, reviews } → { result, account }
// The extension reads the reviews on the user's Maps page and sends them here. The scan is paid for
// (Pro, free scan or pack credit) before analysing, and refunded if the analysis fails. 402 = no scans left.

import { analyzeReviews } from '@/lib/analysis';
import type { PlaceInfo, Review } from '@/lib/types';
import { userFromRequest } from '@/lib/server/auth';
import { accountsConfigured } from '@/lib/server/env';
import { json, preflight } from '@/lib/server/http';
import { getStore, toView } from '@/lib/server/store';

export const OPTIONS = preflight;

const MAX_REVIEWS = 500;
const MAX_BYTES = 3_000_000;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function cleanPlace(p: unknown): PlaceInfo | null {
  if (!p || typeof p !== 'object') return null;
  const o = p as Record<string, unknown>;
  const name = str(o.name, 300)?.trim();
  if (!name) return null;
  const rating = num(o.statedRating);
  const total = num(o.totalReviews);
  return {
    name,
    url: str(o.url, 2000),
    address: str(o.address, 500),
    statedRating: rating !== null && rating >= 1 && rating <= 5 ? rating : null,
    totalReviews: total !== null && total >= 0 ? Math.round(total) : null,
  };
}

function cleanReview(r: unknown, i: number): Review | null {
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  const rating = num(o.rating);
  const count = num(o.authorReviewCount);
  const date = str(o.date, 40);
  const precision = o.datePrecision === 'exact' || o.datePrecision === 'approx' ? o.datePrecision : 'none';
  return {
    id: str(o.id, 300) || `r${i}`,
    author: str(o.author, 200)?.trim() || 'Anonymous',
    rating: rating !== null && rating >= 1 && rating <= 5 ? rating : null,
    text: str(o.text, 5000) ?? '',
    date: date && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : null,
    datePrecision: date ? precision : 'none',
    relativeDate: str(o.relativeDate, 80),
    authorReviewCount: count !== null && count >= 0 ? Math.round(count) : null,
    isLocalGuide: o.isLocalGuide === true,
    hasOwnerResponse: o.hasOwnerResponse === true,
  };
}

export async function POST(request: Request) {
  if (!accountsConfigured) return json(request, { error: 'Accounts are not set up on this server yet.' }, 503);
  const user = await userFromRequest(request);
  if (!user) return json(request, { error: 'Please sign in again.' }, 401);

  const raw = await request.text();
  if (raw.length > MAX_BYTES) return json(request, { error: 'Too many reviews in one scan.' }, 413);
  const body = (() => {
    try {
      return JSON.parse(raw) as { place?: unknown; reviews?: unknown };
    } catch {
      return null;
    }
  })();
  const place = cleanPlace(body?.place);
  const reviews = Array.isArray(body?.reviews)
    ? body.reviews.slice(0, MAX_REVIEWS).map(cleanReview).filter((r): r is Review => r !== null)
    : [];
  if (!place || reviews.length === 0) return json(request, { error: 'No reviews were sent.' }, 400);

  const store = getStore();
  const spent = await store.consume(user);
  if (!spent.allowed || !spent.paidWith) return json(request, { error: 'quota', account: toView(spent.account) }, 402);

  try {
    const result = analyzeReviews(reviews, place, 'extension');
    await store
      .recordScan(user, { placeName: place.name, placeUrl: place.url, reviews: reviews.length, trustScore: result.trustScore, paidWith: spent.paidWith })
      .catch(() => {}); // the log is nice to have; never fail a paid scan over it
    return json(request, { result, account: toView(spent.account) });
  } catch (err) {
    await store.refund(user, spent.paidWith);
    console.error('analyze failed', err);
    return json(request, { error: 'Something went wrong while analysing. Your scan was not used.' }, 500);
  }
}
