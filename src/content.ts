// Isolated-world content script. A thin renderer: it receives parsed cues and
// caption on/off state from src/page.ts (which does the network work and player
// observation in the MAIN world), loads the bundled data + known-word set, draws
// the overlay, and reports our active state to the background for the toolbar icon.
import {
  setCues,
  setEnglishCues,
  clearCues,
  rerenderCurrent,
  applyState,
  currentVideoStats,
  type RenderCue,
} from './overlay';
import { loadDict } from './dict';
import { loadHsk } from './hsk';
import { loadFreq } from './freq';
import { initKnown, onKnownChanged } from './known';
import { initModes, getModes, onModesChanged } from './modes';

const CUES_MSG = 'YT_MANDARIN_SUBS/CUES';
const ENGLISH_MSG = 'YT_MANDARIN_SUBS/ENGLISH';
const WANT_ENGLISH_MSG = 'YT_MANDARIN_SUBS/WANT_ENGLISH';
const CC_STATE_MSG = 'YT_MANDARIN_SUBS/CC_STATE';
const NAV_MSG = 'YT_MANDARIN_SUBS/NAV';

function post(message: object): void {
  window.postMessage(message, window.location.origin);
}

function requestEnglishIfWanted(): void {
  if (getModes().english) post({ type: WANT_ENGLISH_MSG });
}

// Tell the background worker whether our overlay is active on this tab (drives
// the toolbar icon: vivid when active, gray otherwise).
let lastActive: boolean | null = null;
function reportActive(active: boolean): void {
  if (active === lastActive) return;
  lastActive = active;
  try {
    void chrome.runtime.sendMessage({ type: 'YT_MANDARIN_SUBS/ICON_STATE', active }).catch(() => {});
  } catch {
    // ignore
  }
}

// The popup asks for the current video's difficulty stats (how many of its
// words the user knows, most frequent unknown words).
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== 'YT_MANDARIN_SUBS/GET_VIDEO_STATS') return;
  sendResponse(currentVideoStats());
});

// Load settings; re-render once ready and whenever they change.
Promise.all([initKnown(), initModes()])
  .then(rerenderCurrent)
  .catch((err) => console.warn('[MandarinSubs] settings init failed:', err));
onKnownChanged(rerenderCurrent);
onModesChanged(() => {
  rerenderCurrent();
  requestEnglishIfWanted();
});

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window) return;
  // If the extension was reloaded or updated, this content script is orphaned
  // and any chrome.* call throws "Extension context invalidated". page.ts runs
  // in the MAIN world and keeps posting messages, so bail quietly here; a page
  // reload installs a fresh instance. (chrome.runtime.id is undefined once the
  // context is gone.)
  if (!chrome.runtime?.id) return;
  const data = ev.data;
  if (data?.type === NAV_MSG) {
    clearCues();
    applyState(false, false);
    reportActive(false);
  } else if (data?.type === CC_STATE_MSG) {
    // Overlay visibility mirrors the CC button; the toolbar icon mirrors that too.
    applyState(!!data.applies, !!data.on);
    reportActive(!!data.applies && !!data.on);
    if (data.applies && data.on) requestEnglishIfWanted();
  } else if (data?.type === ENGLISH_MSG && Array.isArray(data.cues)) {
    setEnglishCues(data.cues as RenderCue[]);
  } else if (data?.type === CUES_MSG && Array.isArray(data.cues)) {
    // Load the dictionary + HSK + frequency tables lazily on the first Chinese
    // video (all idempotent). Re-render as each arrives.
    loadDict(chrome.runtime.getURL('cedict.tsv'))
      .then(rerenderCurrent)
      .catch((err) => console.warn('[MandarinSubs] dictionary load failed:', err));
    loadHsk(chrome.runtime.getURL('hsk.tsv'))
      .then(rerenderCurrent)
      .catch((err) => console.warn('[MandarinSubs] HSK load failed:', err));
    loadFreq(chrome.runtime.getURL('freq.tsv'))
      .then(rerenderCurrent)
      .catch((err) => console.warn('[MandarinSubs] frequency load failed:', err));
    setCues(data.cues as RenderCue[]);
  }
});
