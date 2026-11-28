// Messages between the side panel and the reader script injected into the Google Maps tab.
// The panel opens a long-lived port to the tab (chrome.tabs.connect) for each scan, so it can
// stream progress and cancel; one-off requests (status, marks, locate) use tabs.sendMessage.

import type { PlaceInfo, Review } from '@/lib/types';

export const PORT_NAME = 'sniff-scan';

export interface PageStatus {
  onMaps: boolean;
  place: PlaceInfo | null; // null when no single place is open (search results, plain map)
  signedOut: boolean; // Google shows signed-out visitors only a handful of reviews
}

export interface ScanOptions {
  target: number; // how many reviews to read
  newestFirst: boolean;
}

export type ReviewMark = 'very' | 'sus' | 'fine';

export type PanelRequest =
  | { type: 'status' }
  | { type: 'mark'; marks: { id: string; mark: ReviewMark; reasons: string[] }[] }
  | { type: 'unmark' }
  | { type: 'locate'; id: string };

// Over the scan port
export type ScanCommand = { type: 'start'; options: ScanOptions } | { type: 'cancel' };

export type ScanEvent =
  | { type: 'progress'; stage: 'opening' | 'sorting' | 'loading' | 'expanding' | 'reading'; loaded: number; target: number }
  | { type: 'done'; place: PlaceInfo; reviews: Review[]; limited: boolean; endOfList: boolean; language: string }
  | { type: 'error'; code: 'not-a-place' | 'no-reviews' | 'cancelled' | 'failed'; message: string };

// reader-ready: the background worker injected the reader, so an open panel can reconnect.
// page-changed: the reader saw the user open another place (Maps changes URL without reloading).
export type RuntimeNotice = { type: 'reader-ready'; tabId: number } | { type: 'page-changed' };
