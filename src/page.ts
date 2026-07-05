// Runs in the page's JS world (world: "MAIN"). Owns the data pipeline and
// observes YouTube's caption on/off state so the content script can mirror it.
//
// Design: we leave the user's caption choice alone — we never change which
// track is selected, toggle the CC button, or persist a caption state. Instead
// we (a) capture a pot-bearing timedtext URL from whatever request the player
// makes when captions are on, (b) refetch the Chinese (and, for dual-sub,
// English) via that URL — the pot is per-video and valid for a refetch /
// translation — and (c) poll the player's caption on/off state and post it.
// The only nudge we make is asking the player to reload the *current* track
// (setOption('captions','reload')) when captions are on but it hasn't fetched
// yet, so its lazy timedtext request fires and we can capture the pot; this
// doesn't change the selected track or the CC button. Net: YouTube's CC button
// stays the user's — CC on ⇒ our overlay, CC off ⇒ nothing.
export {};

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

// Note: the player-response track also carries a `baseUrl`, but we deliberately
// don't use it — it lacks a valid pot and returns an empty body (see fetchViaPot
// / the README's pot notes). We only need the languageCode + label here.
interface CaptionTrack {
  languageCode: string;
  kind?: string;
  name?: { simpleText?: string; runs?: { text: string }[] };
}

interface Cue {
  startMs: number;
  endMs: number;
  text: string;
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

function pickChineseTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  const zh = tracks.filter((t) => t.languageCode.toLowerCase().startsWith('zh'));
  if (zh.length === 0) return null;
  return (
    zh.find((t) => t.kind !== 'asr' && t.languageCode.toLowerCase() === 'zh-hans') ??
    zh.find((t) => t.kind !== 'asr') ??
    zh[0]
  );
}

function parseJson3(body: string): Cue[] {
  const data = JSON.parse(body);
  const raw: { startMs: number; durMs: number; text: string }[] = (data.events ?? [])
    .filter((e: any) => Array.isArray(e.segs))
    .map((e: any) => ({
      startMs: e.tStartMs ?? 0,
      durMs: e.dDurationMs ?? 0,
      text: e.segs
        .map((s: any) => s.utf8 ?? '')
        .join('')
        .replace(/\n/g, ' ')
        .trim(),
    }))
    .filter((c: { text: string }) => c.text.length > 0);
  raw.sort((a, b) => a.startMs - b.startMs);
  return raw.map((c, i) => ({
    startMs: c.startMs,
    endMs: c.durMs > 0 ? c.startMs + c.durMs : (raw[i + 1]?.startMs ?? c.startMs + 4000),
    text: c.text,
  }));
}

// --- Pot capture. Remember a pot-bearing timedtext URL for the current video
// (the player produces one whenever captions are on), so we can refetch any
// track/translation from it.
let potUrl: string | null = null;

function noteTimedtextUrl(url: string): void {
  try {
    if (new URL(url, location.href).searchParams.get('v') === currentVideoId()) potUrl = url;
  } catch {
    // ignore
  }
}

async function fetchViaPot(languageCode: string, tlang: string | null): Promise<Cue[] | null> {
  if (!potUrl) return null;
  try {
    const u = new URL(potUrl);
    u.searchParams.set('fmt', 'json3');
    u.searchParams.set('lang', languageCode);
    if (tlang) u.searchParams.set('tlang', tlang);
    else u.searchParams.delete('tlang');
    u.searchParams.delete('kind');
    const body = await fetch(u.toString(), { credentials: 'same-origin' }).then((r) => r.text());
    if (!body) return null;
    const cues = parseJson3(body);
    return cues.length > 0 ? cues : null;
  } catch {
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
let chosen: CaptionTrack | null = null;
let announced = false;
let zhFetched = false;
let zhInFlight = false;
let gotEn = false;
let enInFlight = false;
let wantEnglish = false;
let lastCcOn: boolean | null = null;
let lastApplies: boolean | null = null;
let nudges = 0;
let timer: number | undefined;
const MAX_NUDGES = 5;

// The in-flight guards are load-bearing: fetchViaPot calls fetch() on a
// timedtext URL, which trips our own fetch/XHR hooks below → maybeFetch() →
// fetchZh() again. Setting the guard synchronously (before the await) makes the
// re-entrant call bail instead of fanning out into an unbounded refetch storm.
async function fetchZh(): Promise<void> {
  if (zhFetched || zhInFlight || !chosen || !potUrl) return;
  zhInFlight = true;
  try {
    const cues = await fetchViaPot(chosen.languageCode, null);
    if (!cues) return;
    zhFetched = true;
    log(`fetched ${cues.length} cues — overlay ready.`);
    post({ type: CUES_MSG, videoId: currentVideoId(), cues });
  } finally {
    zhInFlight = false;
  }
}

async function fetchEnglish(): Promise<void> {
  if (gotEn || enInFlight || !wantEnglish || !chosen || !potUrl) return;
  enInFlight = true;
  try {
    const cues = await fetchViaPot(chosen.languageCode, 'en');
    if (!cues) return;
    gotEn = true;
    log(`fetched ${cues.length} English cues (auto-translated, dual-sub).`);
    post({ type: ENGLISH_MSG, videoId: currentVideoId(), cues });
  } finally {
    enInFlight = false;
  }
}

function maybeFetch(): void {
  void fetchZh();
  void fetchEnglish();
}

// Is a caption track currently selected (CC button on)? We never touch the
// track, so this purely reflects the user's choice.
function captionsOn(): boolean {
  const player = getPlayer();
  try {
    const t = player?.getOption?.('captions', 'track');
    return !!t && !!(t.languageCode || t.vssId);
  } catch {
    return false;
  }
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
  const tracks: CaptionTrack[] =
    pr.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  log(`video: "${pr.videoDetails?.title ?? ''}" (${id})`);
  if (tracks.length > 0) log(`available tracks: ${tracks.map(trackLabel).join(' | ')}`);
  chosen = pickChineseTrack(tracks);
  if (chosen) log(`Chinese track: ${trackLabel(chosen)} — overlay follows the CC button.`);
  else log('no Chinese caption track — leaving YouTube captions alone.');
}

// Poll: learn the track list, then track the CC on/off state and drive fetching.
function tick(): void {
  if (!currentVideoId()) return; // not a watch page
  if (!announced) announce();

  const applies = !!chosen;
  const on = captionsOn();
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
  chosen = null;
  zhFetched = false;
  zhInFlight = false;
  gotEn = false;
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
