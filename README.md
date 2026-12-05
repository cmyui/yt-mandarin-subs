# YT Mandarin Subs

A Chrome extension for learning Mandarin or Vietnamese from YouTube: it takes a
video's Chinese or Vietnamese caption track and re-renders it as smart
subtitles — word-segmented, glossed with definitions (and pinyin), and adapted
to your vocabulary level. The examples below are Mandarin; see
[Study languages](#study-languages) for what the two share and where they
differ.

## What it does

- **Word-segmented overlay** synced to playback, replacing YouTube's native
  Chinese captions. Lines are segmented by a **frequency-weighted (Viterbi)
  segmenter** (so 公交车 stays "bus", and 有一点点 → 有 / 一点点 rather than
  stranding a 点).
- **Hover tooltips** with pinyin + CC-CEDICT definitions, the word's HSK level,
  and a **per-character breakdown** (公交车 → 公 public / 交 hand over / 车
  vehicle). Numbers (255, 2020, 3.5) get a computed Chinese reading — cardinal
  (二百五十五) plus digit-by-digit (二〇二〇) for years/IDs.
- **Known-word tracking.** Unknown words are underlined as things to learn;
  click a word to toggle it known/unknown. The set persists in
  `chrome.storage.local` and re-renders live. A popup seeds the known set from an
  HSK level so you don't mark thousands of words by hand.
- **Display modes** (toggled from the popup): pinyin above each word, an English
  dual-sub line, and a "listening" mode that blurs words you already know
  (hover to reveal). Plus **Anki export** of your known words as one complete
  `.apkg` (generated in the popup via SQLite-as-WASM): its own "YT Mandarin
  Subs" deck, a structured note type (Word / Reading / Meaning / Characters /
  HSK), and **spoken audio** via Anki's built-in `{{tts}}` — every card speaks
  its word with the device's Mandarin voice, offline, no audio files. Cards
  carry every reading with senses and register notes, a per-character
  breakdown, and the HSK level (shown on the card and as a tag,
  `hsk1`…`hsk7-9`). Note guids are stable per word, so re-importing a newer
  export updates existing cards in place (Anki imports never delete — words
  removed from the known list stay until deleted in Anki).
- **Video difficulty preview** in the popup, designed around *comprehension*
  rather than raw coverage (function words like 是/的 inflate word-counts
  without carrying meaning): % of words known **and** % of *meaning* known
  (each word weighted by its information content, −log p from the frequency
  table); % of subtitle lines you can fully follow; the video's **theme words**
  (TF·surprisal, so 零钱/温泉 rank above 嗯/那) with how many you know; and an
  actionable goal — how many words to learn to reach the ~95% coverage that
  research associates with comfortable comprehension.
- **CC-button driven.** Your CC button stays yours: turn captions on and our
  overlay appears; turn them off and it's gone. On videos without a Chinese
  track, normal YouTube captions work untouched.
- **Per-tab toolbar icon.** A 文 glyph that's vivid blue when the overlay is
  active on the current tab, and gray otherwise.

## Roadmap

1. ~~Caption-track extraction → transcript in console~~
2. ~~Custom subtitle overlay synced to playback~~
3. ~~Word segmentation + CC-CEDICT hover tooltips with pinyin~~
4. ~~Known-word tracking: highlighting, click-to-mark, HSK-level seeding~~
5. ~~Modes: inline gloss / dual-sub / blur-known-lines; Anki export~~
6. ~~CC-button-driven overlay (no track manipulation) + per-tab toolbar icon~~

## Study languages

A study language is the language of the caption track being learned. There are
two, Mandarin and Vietnamese, and the extension treats them the same way: each
lives in its own folder (`src/zh/`, `src/vi/`) and exposes one `Language`
object (`src/lang.ts`), which is all the overlay, the popup and the offline eval
use. Through it each language supplies how a line is split into words, what a
word's tooltip says, the form a known word is stored under, its data files, and
its font.

On a video with a Chinese or Vietnamese track (manual or auto-generated) you get
the word-segmented overlay, hover tooltips, click-to-mark known words (one set
per language), dual-sub, listening mode, and the popup's difficulty preview.
When a video has both, the overlay follows the language of the track selected
in YouTube's CC menu; with any other track selected it stays on the language it
is showing, starting with Mandarin.

Some capabilities exist for one language only, because only it has the data or
the need:

| | Mandarin | Vietnamese |
|---|---|---|
| Reading above each word | pinyin | not needed (alphabetic) |
| Graded vocabulary (badge, seeding) | HSK | none |
| Breakdown of a word | per character | per syllable |
| Number readings | yes | no |
| Anki export | yes | no |

## Mandarin

### Known words & HSK

Click any word in the overlay to toggle whether you "know" it — known words drop
their underline and stop being flagged. The set lives in `chrome.storage.local`.
The toolbar popup (`popup.html`) shows the count and seeds the set from an HSK
level; changes propagate to the content script via `chrome.storage.onChanged`.
Reduplications collapse to their doubled form for tracking (谢谢, 谢谢谢, 谢谢谢谢
are all the same known word 谢谢).

`assets/hsk.tsv` (`word<TAB>level`) uses the new HSK 3.0 levels (1–6, plus 7 for
the combined 7–9 band). Regenerate from the
[complete-hsk-vocabulary](https://github.com/drkameleon/complete-hsk-vocabulary)
dump: `curl -sL <complete.min.json> -o /tmp/hsk.json && node scripts/build-hsk.mjs /tmp/hsk.json`.

### Dictionary

`assets/cedict.tsv` is a compact form of [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict)
(CC-BY-SA), one entry per line as `simplified<TAB>numbered-pinyin<TAB>defs`. It's
copied to `dist/` at build time and declared as a web-accessible resource, then
fetched and parsed into a `Map` lazily on the first Chinese video. Regenerate it
from a fresh CC-CEDICT dump with `node scripts/build-dict.mjs`.

### Segmentation & word frequencies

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

## Vietnamese

### Dictionary

`assets/vi-dict.tsv` (`headword<TAB>part of speech<TAB>sense<TAB>sense…`) is
built from the Vietnamese entries of English Wiktionary, as extracted by
[kaikki.org](https://kaikki.org/dictionary/Vietnamese/) (CC BY-SA 4.0).
Regenerate: `curl -sL <kaikki Vietnamese .jsonl> -o /tmp/vi.jsonl && node scripts/build-vi-dict.mjs /tmp/vi.jsonl`.

### Segmentation & word frequencies

Written Vietnamese puts a space between every syllable, not every word: a word
is one or more syllables (`sinh viên`, "student", is one word). The engine
splits a line into syllables and groups neighbouring syllables into dictionary
words, choosing the split with the fewest words. Where two dictionary words
overlap the splits tie (`tập thể dục` is `tập thể`, "collective", + `dục`, or
`tập` + `thể dục`, "exercise"), and the one with the more frequent words wins.
Lookups ignore case and which vowel carries the tone mark (`hoà` and `hòa` are
the same word). A capitalized syllable after the first only joins a word the
dictionary also capitalizes, so `anh Hùng` stays "brother" plus the name Hùng
rather than `anh hùng`, "hero".

`assets/vi-freq.tsv` (`word<TAB>count`, with the corpus total in a `#N=` header)
holds the word frequencies, counted over the Vietnamese sentences of
[Tatoeba](https://tatoeba.org) (CC BY 2.0 FR), a conversational corpus. Tatoeba
is not segmented into words, so the counts come from the engine's own
segmentation, repeated until they settle. Regenerate (after the dictionary):
`curl -sL <tatoeba vie_sentences.tsv.bz2> | bunzip2 > /tmp/vie.tsv && node scripts/build-vi-freq.mjs /tmp/vie.tsv`.

## Build

```sh
npm install
npm run build    # bundles src/ into dist/
npm run watch    # same, rebuilds on change
npm run check    # typecheck only
```

## Offline evaluation (no browser needed)

To review what the extension would render for a video — full segmentation with
each word's pinyin, HSK level, and gloss — without loading Chrome:

```sh
npm run eval -- 498rv1BcvHM            # line-by-line breakdown
npm run eval -- 498rv1BcvHM --words    # unique-word table (count/pinyin/HSK/gloss)
npm run eval -- 498rv1BcvHM --en       # include YouTube's en translation per line
npm run eval -- Dd_Bkbp2k3Q --vi       # a Vietnamese track, through the Vietnamese engine
npm run eval -- Dd_Bkbp2k3Q --vi --auto  # its auto-generated track, when a manual one exists too
```

`--zh` (the default) or `--vi` chooses the study language. This runs that
language's *actual* engine (`src/zh/`, `src/vi/` — the same code the overlay
executes, DOM-free for this purpose) over the video's real caption
track, and ends with coverage stats (words with no dictionary entry, ambiguous
readings). Captions are fetched with yt-dlp via `uvx` (install
[uv](https://docs.astral.sh/uv/); no permanent yt-dlp install needed) and cached
in `.cache/eval/`. A `.json3` file path can be passed instead of a video ID to
skip fetching.

## Install (Chrome)

1. Run `npm run build`.
2. Open `chrome://extensions`.
3. Toggle **Developer mode** on (top right).
4. Click **Load unpacked** and select this project's `dist/` folder.
5. Open a YouTube video with a real Chinese caption track and make sure the CC
   button is on. The native Chinese captions are replaced by our overlay; the
   toolbar 文 icon turns blue. Verified test video:
   **https://www.youtube.com/watch?v=LcUoiBwG-OA** ("Learn Chinese Through
   Vlogs" — has human `zh` + `zh-Hans` tracks).

After editing code: `npm run build`, click the reload icon on the extension's
card in `chrome://extensions`, then refresh the YouTube tab (an already-open tab
keeps the old content script until it's refreshed).

## How it works

- **`src/page.ts`** runs in the page's JS world (`"world": "MAIN"`) and owns the
  data pipeline. It reads the caption-track list from the player response, then
  — without changing the selected track or toggling CC — captures the
  pot-bearing `timedtext` URL from the player's own request, **refetches** the
  Chinese or Vietnamese track (and, for dual-sub, an English translation) as `json3`, and
  posts the parsed cues to the content script. It also polls the player's
  caption on/off state and posts it. Re-fires on `yt-navigate-finish` (YouTube
  is an SPA).
- **`src/content.ts`** runs in the extension's **isolated world** and is a thin
  renderer: it receives cues + caption state, loads the study language's
  bundled data (dictionary, frequencies, HSK levels) and the known-word sets,
  draws the overlay (`src/overlay.ts`) through that language's engine, and
  reports the active state to the background worker.
- **`src/background.ts`** is the service worker: it sets the per-tab toolbar
  icon (blue = overlay active, gray = not) from static PNG glyph icons in
  `assets/icons/`.

### The Proof-of-Origin Token (pot), and how we get the captions

YouTube gates `/api/timedtext` behind a **Proof-of-Origin Token**. The `baseUrl`
in the player response has no usable pot and returns an **empty body**. What
works is capturing the pot-bearing URL from the player's *own* timedtext request
and **refetching** it from the MAIN world — the pot is per-video and validates a
refetch (this is also how we get the English dual-sub track, via `&tlang=en`
machine translation). So `page.ts`:

1. Hooks `fetch`/`XMLHttpRequest` at `document_start`, before the player runs,
   to capture any `timedtext` URL for the current video's `v=`.
2. Refetches that URL as `json3` for the chosen track (and `tlang=en` for
   dual-sub), through the unhooked `fetch` so our own request is not mistaken
   for the player's. If the refetch fails (YouTube answers HTTP 429 when it is
   rate-limiting captions), it is not repeated until the player next requests
   captions, for instance when CC or the track is toggled. The parameters that identify the track (`lang`, `kind`,
   `variant`, `name`) are taken from the track's own `baseUrl`, because the
   captured URL may be for a different track. An auto-generated track is only
   served with its `kind=asr` and `variant`.

The catch: the player fetches the timedtext **lazily** — only when it first
renders a native caption during playback — so on a fresh open there may be no
request to capture yet, leaving the icon blue but no subtitles. When captions
are on but we haven't captured a pot URL, we nudge the player to reload the
*current* track (`setOption('captions', 'reload', true)`), which fires its
timedtext request without changing the selected track or the CC button.

Note: much native Chinese content (e.g. CCTV uploads) burns subtitles into the
video and ships only an English soft track — those can't work here. Pick videos
with a real `zh`/`zh-Hans` track.

## Licenses & attribution

The bundled data files carry their own upstream licenses:

- **CC-CEDICT** (`assets/cedict.tsv`) — [CC-BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/),
  © MDBG. Redistributed here in a compacted TSV form.
- **jieba** `dict.txt` word frequencies (`assets/freq.tsv`) — MIT, © Sun Junyi.
- **Wiktionary** Vietnamese entries (`assets/vi-dict.tsv`) —
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), © Wiktionary
  contributors, via the [kaikki.org](https://kaikki.org) extract. Redistributed
  here in a compacted TSV form.
- **Tatoeba** Vietnamese sentences (word counts in `assets/vi-freq.tsv`) —
  [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/), © Tatoeba
  contributors.
- **complete-hsk-vocabulary** (`assets/hsk.tsv`) — see the
  [upstream repo](https://github.com/drkameleon/complete-hsk-vocabulary) for its
  license.

A code license for the extension itself hasn't been chosen yet.
