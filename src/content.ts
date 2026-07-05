// Isolated-world content script. A thin renderer: it receives parsed cues from
// src/page.ts (which does all the network work in the MAIN world), loads the
// bundled dictionary and the user's known-word set, and draws the overlay.
import { setCues, setEnglishCues, clearCues, rerenderCurrent, type RenderCue } from './overlay';
import { loadDict } from './dict';
import { loadHsk } from './hsk';
import { loadFreq } from './freq';
import { initKnown, onKnownChanged } from './known';
import { initModes, getModes, onModesChanged } from './modes';

const CUES_MSG = 'YT_MANDARIN_SUBS/CUES';
const ENGLISH_MSG = 'YT_MANDARIN_SUBS/ENGLISH';
const WANT_ENGLISH_MSG = 'YT_MANDARIN_SUBS/WANT_ENGLISH';
const NAV_MSG = 'YT_MANDARIN_SUBS/NAV';

function post(message: object): void {
  window.postMessage(message, window.location.origin);
}

// Ask the page script (MAIN world) to fetch the English track for dual-sub.
function requestEnglishIfWanted(): void {
  if (getModes().english) post({ type: WANT_ENGLISH_MSG });
}

// Load the known-word set and display modes now; re-render once ready and
// whenever they change (e.g. the popup seeds HSK words or toggles a mode).
Promise.all([initKnown(), initModes()])
  .then(rerenderCurrent)
  .catch((err) => console.warn('[MandarinSubs] settings init failed:', err));
onKnownChanged(rerenderCurrent);
onModesChanged(() => {
  rerenderCurrent();
  requestEnglishIfWanted(); // dual-sub may have just been switched on
});

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window) return;
  const data = ev.data;
  if (data?.type === NAV_MSG) {
    clearCues();
  } else if (data?.type === ENGLISH_MSG && Array.isArray(data.cues)) {
    setEnglishCues(data.cues as RenderCue[]);
  } else if (data?.type === CUES_MSG && Array.isArray(data.cues)) {
    // Load the dictionary + HSK + frequency tables lazily on the first Chinese
    // video (all idempotent). Re-render as each arrives so segmentation and
    // glosses upgrade in place.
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
    requestEnglishIfWanted(); // fetch English for this video if dual-sub is on
  }
});
