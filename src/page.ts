// Runs in the page's JS world (world: "MAIN"). Owns the data pipeline and
// observes YouTube's caption on/off state so the content script can mirror it.
//
// Design: we leave the user's caption choice alone — we never change which
// track is selected, toggle the CC button, or persist a caption state. Instead
// we (a) capture a pot-bearing timedtext URL from whatever request the player
// makes when captions are on, (b) refetch the study-language track (and, for dual-sub,
// English) via that URL — the pot is per-video and valid for a refetch /
// translation — and (c) poll the player's caption on/off state and post it.
// The only nudge we make is asking the player to reload the *current* track
// (setOption('captions','reload')) when captions are on but it hasn't fetched
// yet, so its lazy timedtext request fires and we can capture the pot; this
// doesn't change the selected track or the CC button. Net: YouTube's CC button
// stays the user's — CC on ⇒ our overlay, CC off ⇒ nothing.
//
// The track we fetch is in a study language (Mandarin or Vietnamese). When a
// video has both, we follow the language of the track the user has selected in
// the CC menu.
import { parseJson3, type Cue } from './json3';
import { TRACK_CODES, type LangCode } from './lang';

const CUES_MSG = 'YT_MANDARIN_SUBS/CUES';
const ENGLISH_MSG = 'YT_MANDARIN_SUBS/ENGLISH';
const WANT_ENGLISH_MSG = 'YT_MANDARIN_SUBS/WANT_ENGLISH';
const CC_STATE_MSG = 'YT_MANDARIN_SUBS/CC_STATE';
const NAV_MSG = 'YT_MANDARIN_SUBS/NAV';
const TIMEDTEXT_RE = /\/api\/timedtext\?/;
const TAG = '%c[MandarinSubs]%c';
const TAG_STYLE = 'color:#fff;background:#c0392b;padding:1px 4px;border-radius:3px';

function log(...args: unknown[]): void {
  console.log(TAG, TAG_STYLE, '', ...args);
}

// Note: we never fetch a track's `baseUrl` — it lacks a valid pot and returns an
// empty body (see fetchViaPot / the README's pot notes). We only read from its
// query string which parameters identify the track.
interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string;
  name?: { simpleText?: string; runs?: { text: string }[] };
}


interface YTPlayer extends HTMLElement {
  getPlayerResponse?: () => any;
  getOption?: (module: string, option: string) => any;
  setOption?: (module: string, option: string, value: any) => void;
}

function post(message: object): void {
  window.postMessage(message, window.location.origin);
}

function currentVideoId(): string | null {
  return new URLSearchParams(location.search).get('v');
}

function getPlayer(): YTPlayer | null {
  return document.getElementById('movie_player') as YTPlayer | null;
}

function getPlayerResponse(): any {
  const player = getPlayer();
  if (player?.getPlayerResponse) {
    try {
      const pr = player.getPlayerResponse();
      if (pr) return pr;
    } catch {
      // fall through
    }
  }
  return (window as any).ytInitialPlayerResponse ?? null;
}

function trackLabel(t: CaptionTrack): string {
  const name =
    t.name?.simpleText ?? t.name?.runs?.map((r) => r.text).join('') ?? t.languageCode;
  return `${name} [${t.languageCode}${t.kind === 'asr' ? ', auto' : ''}]`;
}

const LANGS = Object.keys(TRACK_CODES) as LangCode[];

// How well a caption track's language code suits a study language: the index
// of the first of the language's codes it matches (exactly, or as a prefix:
// zh-TW matches zh), so lower is better; -1 when it is another language.
function trackRank(languageCode: string | undefined, lang: LangCode): number {
  const code = (languageCode ?? '').toLowerCase();
  return TRACK_CODES[lang].findIndex((c) => code === c || code.startsWith(`${c}-`));
}

// The study language a caption track is in, or null for any other language.
function studyLanguage(languageCode: string | undefined): LangCode | null {
  return LANGS.find((lang) => trackRank(languageCode, lang) >= 0) ?? null;
}

// The best track of a study language: a manual one over an auto-generated one,
// then the language's most preferred code, then the video's own order.
function pickTrack(tracks: CaptionTrack[], lang: LangCode): CaptionTrack | null {
  const cost = (t: CaptionTrack) => (t.kind === 'asr' ? 100 : 0) + trackRank(t.languageCode, lang);
  const own = tracks.filter((t) => trackRank(t.languageCode, lang) >= 0);
  return own.sort((a, b) => cost(a) - cost(b))[0] ?? null;
}

// --- Pot capture. Remember a pot-bearing timedtext URL for the current video
// (the player produces one whenever captions are on), so we can refetch any
// track/translation from it.
let potUrl: string | null = null;

// Called for each caption request the player makes. A request for the current
// video gives us a fresh pot-bearing URL, and is the one thing that lets a
// failed fetch of ours be tried again.
function noteTimedtextUrl(url: string): void {
  try {
    if (new URL(url, location.href).searchParams.get('v') !== currentVideoId()) return;
  } catch {
    return;
  }
  potUrl = url;
  cuesFailed = false;
  enFailed = false;
}

// Query parameters that identify one caption track among a video's tracks. An
// auto-generated track has kind=asr and a variant; a manual track has neither.
const TRACK_PARAMS = ['lang', 'kind', 'variant', 'name'];

async function fetchViaPot(track: CaptionTrack, tlang: string | null): Promise<Cue[] | null> {
  if (!potUrl) return null;
  try {
    const u = new URL(potUrl);
    // The captured URL may be for a different track than the one we want, and
    // a request that mixes two tracks' identifying parameters returns an empty
    // body. Take each one from our track's own baseUrl.
    const own = new URL(track.baseUrl, location.href).searchParams;
    for (const key of TRACK_PARAMS) {
      const value = own.get(key);
      if (value === null) u.searchParams.delete(key);
      else u.searchParams.set(key, value);
    }
    u.searchParams.set('fmt', 'json3');
    if (tlang) u.searchParams.set('tlang', tlang);
    else u.searchParams.delete('tlang');
    // Through the unhooked fetch: the hooks below must only ever see the
    // player's own requests, never ours.
    const res = await origFetch.call(window, u.toString(), { credentials: 'same-origin' });
    const body = res.ok ? await res.text() : '';
    if (!body) {
      log(`caption request returned nothing (HTTP ${res.status}); not asking again until the player requests captions.`);
      return null;
    }
    const cues = parseJson3(body);
    return cues.length > 0 ? cues : null;
  } catch (err) {
    log('caption request failed; not asking again until the player requests captions.', err);
    return null;
  }
}

const origFetch = window.fetch;
window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
  try {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url && TIMEDTEXT_RE.test(url)) {
      noteTimedtextUrl(url);
      void maybeFetch();
    }
  } catch {
    // never let our hook break the page's request
  }
  return origFetch.call(this, input as any, init);
};

const origOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: any[]) {
  const u = typeof url === 'string' ? url : url.href;
  if (TIMEDTEXT_RE.test(u)) {
    noteTimedtextUrl(u);
    void maybeFetch();
  }
  return (origOpen as any).call(this, method, url, ...rest);
};

// --- State
let tracks: CaptionTrack[] = []; // the video's caption tracks
let study: LangCode | null = null; // the study language we are showing
let chosen: CaptionTrack | null = null; // its track
let announced = false;
let cuesFetched = false;
let cuesInFlight = false;
// A fetch of ours failed (YouTube answers 429 when it is rate-limiting, and an
// empty body when it will not serve the track). Asking again cannot help and
// repeated asking prolongs a rate limit, so we wait for the player's next
// caption request.
let cuesFailed = false;
let enFailed = false;
let gotEn = false;
let enInFlight = false;
let wantEnglish = false;
let lastCcOn: boolean | null = null;
let lastApplies: boolean | null = null;
let nudges = 0;
let timer: number | undefined;
const MAX_NUDGES = 5;

// Both the poll and the player-request hook call this, so the in-flight guard
// (set synchronously, before the await) keeps them from fetching twice at once.
// A result for a track we have since moved off is dropped. A failure is not
// retried here: see cuesFailed.
async function fetchCues(): Promise<void> {
  if (cuesFetched || cuesFailed || cuesInFlight || !chosen || !potUrl) return;
  cuesInFlight = true;
  const track = chosen;
  try {
    const cues = await fetchViaPot(track, null);
    if (track !== chosen) return;
    if (!cues) {
      cuesFailed = true;
      return;
    }
    cuesFetched = true;
    log(`fetched ${cues.length} cues — overlay ready.`);
    post({ type: CUES_MSG, videoId: currentVideoId(), lang: study, cues });
  } finally {
    cuesInFlight = false;
  }
}

async function fetchEnglish(): Promise<void> {
  if (gotEn || enFailed || enInFlight || !wantEnglish || !chosen || !potUrl) return;
  enInFlight = true;
  const track = chosen;
  try {
    const cues = await fetchViaPot(track, 'en');
    if (track !== chosen) return;
    if (!cues) {
      enFailed = true;
      return;
    }
    gotEn = true;
    log(`fetched ${cues.length} English cues (auto-translated, dual-sub).`);
    post({ type: ENGLISH_MSG, videoId: currentVideoId(), cues });
  } finally {
    enInFlight = false;
  }
}

function maybeFetch(): void {
  void fetchCues();
  void fetchEnglish();
}

// The caption track currently selected in the player, or null when the CC
// button is off. We never touch the track, so this purely reflects the user's
// choice.
function selectedTrack(): { languageCode?: string } | null {
  try {
    const t = getPlayer()?.getOption?.('captions', 'track');
    return t && (t.languageCode || t.vssId) ? t : null;
  } catch {
    return null;
  }
}

// Which study language to show. The language of the selected track when it is
// a study language this video has; otherwise what we are already showing;
// otherwise the first study language the video has a track in.
function wantedLanguage(selected: { languageCode?: string } | null): LangCode | null {
  const has = (lang: LangCode | null) => lang !== null && pickTrack(tracks, lang) !== null;
  const ofSelected = studyLanguage(selected?.languageCode);
  if (has(ofSelected)) return ofSelected;
  if (has(study)) return study;
  return LANGS.find(has) ?? null;
}

// The player fetches the timedtext lazily — only when it first renders a native
// caption during playback — so on a fresh open we often have no pot-bearing URL
// yet and thus no cues (the icon goes blue but nothing shows until the user
// toggles CC). Ask the player to reload its caption track: this issues a
// timedtext request our hook captures, without changing the selected track or
// the CC button state (unlike a full off/on toggle). Capped so we don't spam.
function nudgeCaptionFetch(): void {
  if (nudges >= MAX_NUDGES) return;
  nudges++;
  try {
    getPlayer()?.setOption?.('captions', 'reload', true);
  } catch {
    // ignore
  }
}

function announce(): void {
  const pr = getPlayerResponse();
  const id = currentVideoId();
  if (!id || pr?.videoDetails?.videoId !== id) return;
  announced = true;
  tracks = pr.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  log(`video: "${pr.videoDetails?.title ?? ''}" (${id})`);
  if (tracks.length > 0) log(`available tracks: ${tracks.map(trackLabel).join(' | ')}`);
  if (wantedLanguage(null) === null) {
    log('no study-language caption track — leaving YouTube captions alone.');
  }
}

// Move to another study language's track (or to none): forget what was fetched
// for the old one, and have the content script clear it.
function follow(lang: LangCode | null): void {
  const switching = study !== null;
  study = lang;
  chosen = lang ? pickTrack(tracks, lang) : null;
  cuesFetched = false;
  cuesFailed = false;
  gotEn = false;
  enFailed = false;
  wantEnglish = false;
  lastCcOn = null;
  lastApplies = null;
  if (chosen) log(`study track: ${trackLabel(chosen)} — overlay follows the CC button.`);
  if (switching) post({ type: NAV_MSG, videoId: currentVideoId() });
}

// Poll: learn the track list, then track the CC on/off state and drive fetching.
function tick(): void {
  if (!currentVideoId()) return; // not a watch page
  if (!announced) announce();

  const selected = selectedTrack();
  const wanted = wantedLanguage(selected);
  if (wanted !== study) follow(wanted);

  const applies = !!chosen;
  const on = selected !== null;
  if (on !== lastCcOn || applies !== lastApplies) {
    lastCcOn = on;
    lastApplies = applies;
    post({ type: CC_STATE_MSG, videoId: currentVideoId(), applies, on });
  }
  if (applies && on) {
    // No pot-bearing URL captured yet? Nudge the player to fetch its caption
    // track so our hook can grab one; otherwise we'd wait on its lazy fetch.
    if (!potUrl) nudgeCaptionFetch();
    maybeFetch();
  }

  timer = window.setTimeout(tick, 400);
}

function restart(): void {
  clearTimeout(timer);
  announced = false;
  tracks = [];
  study = null;
  chosen = null;
  cuesFetched = false;
  cuesFailed = false;
  cuesInFlight = false;
  gotEn = false;
  enFailed = false;
  enInFlight = false;
  wantEnglish = false;
  potUrl = null;
  lastCcOn = null;
  lastApplies = null;
  nudges = 0;
  post({ type: NAV_MSG, videoId: currentVideoId() });
  tick();
}

// The content script asks for English when dual-sub mode is on.
window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window || ev.data?.type !== WANT_ENGLISH_MSG) return;
  wantEnglish = true;
  void fetchEnglish();
});

restart();
document.addEventListener('yt-navigate-finish', restart);
