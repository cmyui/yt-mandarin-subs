# YT Mandarin Subs

A Chrome extension for learning Mandarin from YouTube: it extracts the video's
Chinese subtitle track and (eventually) re-renders it as smart subtitles —
word-segmented, glossed with pinyin/definitions, and adapted to your
vocabulary level.

## Status: Milestone 4

Renders the chosen Chinese caption track as a word-segmented overlay synced to
playback, with pinyin + CC-CEDICT hover tooltips. Lines are segmented by a
**frequency-weighted (Viterbi) segmenter** (so 公交车 stays "bus", and 有一点点 →
有 / 一点点 rather than stranding a 点), and the tooltip
shows the word meaning plus a **per-character breakdown** (公 public / 交 hand
over / 车 vehicle). **Unknown words are underlined as things to learn; clicking a
word toggles it known/unknown.** A popup seeds the
known set from an HSK level so you don't mark thousands of words by hand. The
known set persists in `chrome.storage.local` and re-renders live. Tooltips also
show the word's HSK level, and numbers (255, 2020, 3.5) get a computed Chinese
reading — cardinal (二百五十五) plus digit-by-digit (二五五) for years/IDs.

## Roadmap

1. ~~Caption-track extraction → transcript in console~~
2. ~~Custom subtitle overlay synced to playback~~
3. ~~Word segmentation + CC-CEDICT hover tooltips with pinyin~~
4. ~~Known-word tracking: highlighting, click-to-mark, HSK-level seeding~~ (this milestone)
5. Modes: inline gloss / dual-sub / blur-known-lines; Anki export

## Known words & HSK

Click any word in the overlay to toggle whether you "know" it — known words drop
their underline and stop being flagged. The set lives in `chrome.storage.local`.
The toolbar popup (`popup.html`) shows the count and seeds the set from an HSK
level; changes propagate to the content script via `chrome.storage.onChanged`.

`assets/hsk.tsv` (`word<TAB>level`) uses the new HSK 3.0 levels (1–6, plus 7 for
the combined 7–9 band). Regenerate from the
[complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary)
dump: `curl -sL <complete.min.json> -o /tmp/hsk.json && node scripts/build-hsk.mjs /tmp/hsk.json`.

## Dictionary

`assets/cedict.tsv` is a compact form of [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict)
(CC-BY-SA), one entry per line as `simplified<TAB>numbered-pinyin<TAB>defs`. It's
copied to `dist/` at build time and declared as a web-accessible resource, then
fetched and parsed into a `Map` lazily on the first Chinese video. Regenerate it
from a fresh CC-CEDICT dump with `node scripts/build-dict.mjs`.

## Segmentation & word frequencies

Where a line's words begin and end is genuinely ambiguous in Chinese (no
spaces), so segmentation is a *guess*, not a rule. We use **maximum-probability
(Viterbi) segmentation**: over the candidate CC-CEDICT words, pick the split
that maximizes total word log-probability. This beats greedy longest-match on
ambiguous cases (有一点点 → 有 / 一点点, 买价格 → 买 / 价格) because it prefers the
more frequent word sequence overall.

`assets/freq.tsv` holds the word frequencies, derived from
[jieba](https://github.com/fxsjy/jieba)'s `dict.txt` (MIT). To keep it small it
contains only single characters and words present in CC-CEDICT; the corpus total
`N` is stored in a `#N=` header so probabilities stay correct. A CC-CEDICT word
absent from the list gets a small floor frequency so real-but-uncommon words
(e.g. loanwords like 拿铁 "latte") aren't shattered into their characters.
Regenerate: `curl -sL <jieba dict.txt> -o /tmp/jieba.txt && node scripts/build-freq.mjs /tmp/jieba.txt`.

Until the frequency table loads, segmentation falls back to greedy longest-match
(and to `Intl.Segmenter` before the dictionary itself loads); the line
re-renders as each resource arrives.

## Build

```sh
npm install
npm run build    # bundles src/ into dist/
npm run watch    # same, rebuilds on change
npm run check    # typecheck only
```

## Install (Chrome)

1. Run `npm run build`.
2. Open `chrome://extensions`.
3. Toggle **Developer mode** on (top right).
4. Click **Load unpacked** and select this project's `dist/` folder.
5. Open a YouTube video that has a real Chinese caption track and watch the
   Console. Verified test video:
   **https://www.youtube.com/watch?v=LcUoiBwG-OA** ("Learn Chinese Through
   Vlogs" — has human `zh` + `zh-Hans` tracks).
6. Open DevTools (Cmd+Option+J) and filter the Console by `MandarinSubs`.
   You should see the chosen track and the first cues of the transcript.

Captions will briefly turn on in the player — that's expected: the extension
enables a track on purpose (see below).

After editing code: `npm run build`, click the reload icon on the extension's
card in `chrome://extensions`, then refresh the YouTube tab.

## How it works

- `src/page.ts` runs in the page's JS world (`"world": "MAIN"`) and owns the
  data pipeline: read the caption-track list, make the player load the chosen
  `zh*` track, **intercept the player's own caption response**, parse it, and
  post cues to the content script. Re-fires on `yt-navigate-finish` (YouTube is
  an SPA).
- `src/content.ts` runs in the extension's **isolated world** and is a thin
  renderer: it receives cues and draws the overlay (`src/overlay.ts`).

### The Proof-of-Origin Token (pot) — and why we don't refetch

YouTube gates `/api/timedtext` behind a **Proof-of-Origin Token**. Two dead ends
we hit before landing on the current design:

1. Fetching the `baseUrl` from the player response (no pot) → HTTP 200, **empty
   body**.
2. Capturing the pot-bearing URL the player uses and **refetching** it — even
   from the same MAIN world — also returns an **empty body**. The request is
   effectively single-use / bound to the player's own request context; a replay
   doesn't validate.

What does work: the player's *own* caption request succeeds (its captions
render). So `page.ts`:

1. Hooks `fetch`/`XMLHttpRequest` at `document_start`, before the player runs.
2. Makes the player load the chosen track via the player API (`setOption`),
   which fires the player's own `timedtext` request (this is why captions flash
   on).
3. Clones the **response** to that request (filtered to the current video's
   `v=` and the chosen track's `lang`/`tlang`) and parses the json3 body. No
   refetch, so the empty-body failure can't happen.

Note: much native Chinese content (e.g. CCTV uploads) burns subtitles into the
video and ships only an English soft track — those can't work here. Pick videos
with a real `zh`/`zh-Hans` track.
