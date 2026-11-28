// Service worker. A toolbar click (or the keyboard shortcut) opens the side panel and injects the
// reader into that tab. The click grants activeTab, so the extension needs no standing access to
// any website and only touches the tab the user asked about.

import type { RuntimeNotice } from './messages';

const isMaps = (url = '') => /^https:\/\/(www\.|maps\.)?google\.[a-z.]+\/maps/i.test(url);

chrome.action.onClicked.addListener((tab) => {
  // Must be called straight away: Chrome only allows opening the panel during the user's click.
  if (tab.windowId !== undefined) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  if (tab.id !== undefined && isMaps(tab.url)) void inject(tab.id);
});

async function inject(tabId: number) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['reader.js'] });
    const notice: RuntimeNotice = { type: 'reader-ready', tabId };
    // The panel may still be loading; it also asks for the page status on its own when it starts.
    await chrome.runtime.sendMessage(notice).catch(() => {});
  } catch {
    // The tab navigated away or Chrome refused (e.g. a chrome:// page). The panel explains what to do.
  }
}
