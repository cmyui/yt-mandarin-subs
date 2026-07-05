// Isolated-world content script. A thin renderer: it receives parsed cues from
// src/page.ts (which does all the network work in the MAIN world), loads the
// bundled dictionary and the user's known-word set, and draws the overlay.
import { setCues, clearCues, rerenderCurrent, type RenderCue } from './overlay';
import { loadDict } from './dict';
import { loadHsk } from './hsk';
import { loadFreq } from './freq';
import { initKnown, onKnownChanged } from './known';

const CUES_MSG = 'YT_MANDARIN_SUBS/CUES';
const NAV_MSG = 'YT_MANDARIN_SUBS/NAV';

// Load the known-word set now; re-render once it's ready and whenever it changes
// (e.g. the popup seeds HSK words or resets).
initKnown()
  .then(rerenderCurrent)
  .catch((err) => console.warn('[MandarinSubs] known-words init failed:', err));
onKnownChanged(rerenderCurrent);

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window) return;
  const data = ev.data;
  if (data?.type === NAV_MSG) {
    clearCues();
  } else if (data?.type === CUES_MSG && Array.isArray(data.cues)) {
    // Load the dictionary + HSK table lazily on the first Chinese video
    // (both idempotent). Re-render once the dictionary loads so segmentation
    // upgrades from the Intl fallback to dictionary longest-match.
    loadDict(chrome.runtime.getURL('cedict.tsv'))
      .then(rerenderCurrent)
      .catch((err) => console.warn('[MandarinSubs] dictionary load failed:', err));
    loadHsk(chrome.runtime.getURL('hsk.tsv'))
      .then(rerenderCurrent)
      .catch((err) => console.warn('[MandarinSubs] HSK load failed:', err));
    // Frequency table upgrades segmentation from greedy to Viterbi once loaded.
    loadFreq(chrome.runtime.getURL('freq.tsv'))
      .then(rerenderCurrent)
      .catch((err) => console.warn('[MandarinSubs] frequency load failed:', err));
    setCues(data.cues as RenderCue[]);
  }
});
