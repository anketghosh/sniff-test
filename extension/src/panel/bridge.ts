// Thin wrapper over the Chrome APIs the panel uses. Outside the extension (panel.html opened as a
// plain page for development or store screenshots) `inExtension` is false and the panel shows demo data.

import type { PageStatus, PanelRequest } from '../messages';

export const SITE_URL = 'https://sniff-test-nine.vercel.app';

export const inExtension = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);

export const isMaps = (url = '') => /^https:\/\/(www\.|maps\.)?google\.[a-z.]+\/maps/i.test(url);

export async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

export async function send<T>(tabId: number, request: PanelRequest): Promise<T | null> {
  try {
    return ((await chrome.tabs.sendMessage(tabId, request)) as T) ?? null;
  } catch {
    return null; // reader not injected in this tab (yet)
  }
}

export const pageStatus = (tabId: number) => send<PageStatus>(tabId, { type: 'status' });

/** Works only while the toolbar click's activeTab grant is still valid for this tab. */
export async function inject(tabId: number): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['reader.js'] });
    return true;
  } catch {
    return false;
  }
}

// ---------- settings ----------

export interface Settings {
  target: number;
  newestFirst: boolean;
  markOnPage: boolean;
}

export const DEFAULT_SETTINGS: Settings = { target: 100, newestFirst: true, markOnPage: true };

export async function loadSettings(): Promise<Settings> {
  if (!inExtension) return DEFAULT_SETTINGS;
  const stored = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(stored.settings as Partial<Settings> | undefined) };
}

export function saveSettings(settings: Settings) {
  if (inExtension) void chrome.storage.local.set({ settings });
}
