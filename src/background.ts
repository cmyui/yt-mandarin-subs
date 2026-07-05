// Background service worker: sets the toolbar icon per tab to reflect whether
// our overlay is active on that page. The content script reports its state; we
// swap between a vivid blue glyph (active) and a gray one (inactive).
//
// The icons are static PNGs shipped in the bundle and set via path. We used to
// draw them with OffscreenCanvas, but a 2D canvas context isn't dependable in a
// service worker (getContext('2d') can return null), which left setIcon a no-op
// and the toolbar showing Chrome's default letter icon. Path-based setIcon has
// no such dependency.
export {};

const ACTIVE_PATH = { 16: 'icons/active-16.png', 32: 'icons/active-32.png', 48: 'icons/active-48.png' };
const INACTIVE_PATH = {
  16: 'icons/inactive-16.png',
  32: 'icons/inactive-32.png',
  48: 'icons/inactive-48.png',
};

// Default (gray) for every tab; per-tab overrides come from the content script.
function setGlobalInactive(): void {
  try {
    void chrome.action.setIcon({ path: INACTIVE_PATH });
  } catch {
    // ignore
  }
}
setGlobalInactive();
chrome.runtime.onInstalled.addListener(setGlobalInactive);
chrome.runtime.onStartup.addListener(setGlobalInactive);

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'YT_MANDARIN_SUBS/ICON_STATE') return;
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  try {
    void chrome.action.setIcon({ tabId, path: msg.active ? ACTIVE_PATH : INACTIVE_PATH });
  } catch {
    // ignore
  }
});
