// Runs in the page's JS world (world: "MAIN"). Owns the data pipeline: read the
// caption-track list, make the player load the chosen Chinese track, intercept
// the player's own caption response, parse it, and post cues to the content
// script for rendering.
//
// Why we intercept the player's response instead of fetching ourselves:
// YouTube gates /api/timedtext behind a Proof-of-Origin Token (pot). Replaying
// the player's URL — even from this same MAIN world — comes back HTTP 200 with
// an EMPTY body (the request appears to be effectively single-use / bound to
// the player's own request context). The player's fetch, however, succeeds (you
// can see its captions render). So rather than refetch, we read the bytes from
// the player's own successful response. That can't come back empty.
export {};

const CUES_MSG = 'YT_MANDARIN_SUBS/CUES';
const ENGLISH_MSG = 'YT_MANDARIN_SUBS/ENGLISH';
const WANT_ENGLISH_MSG = 'YT_MANDARIN_SUBS/WANT_ENGLISH';
const NAV_MSG = 'YT_MANDARIN_SUBS/NAV';
const TIMEDTEXT_RE = /\/api\/timedtext\?/;
const TAG = '%c[MandarinSubs]%c';
const TAG_STYLE =
  'color:#fff;background:#c0392b;padding:1px 4px;border-radius:3px';

function log(...args: unknown[]): void {
  console.log(TAG, TAG_STYLE, '', ...args);
}

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string; // 'asr' = auto-generated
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
  setOption?: (module: string, option: string, value: unknown) => void;
}

function post(message: object): void {
  window.postMessage(message, window.location.origin);
}

// --- Player access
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

// --- Track selection
function trackLabel(t: CaptionTrack): string {
  const name =
    t.name?.simpleText ??
    t.name?.runs?.map((r) => r.text).join('') ??
    t.languageCode;
  return `${name} [${t.languageCode}${t.kind === 'asr' ? ', auto' : ''}]`;
}

function pickChineseTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  const zh = tracks.filter((t) =>
    t.languageCode.toLowerCase().startsWith('zh'),
  );
  if (zh.length === 0) return null;
  // Prefer human-uploaded simplified-Chinese, then any human zh, then ASR.
  return (
    zh.find((t) => t.kind !== 'asr' && t.languageCode.toLowerCase() === 'zh-hans') ??
    zh.find((t) => t.kind !== 'asr') ??
    zh[0]
  );
}

// English track for dual-sub. Prefer a human 'en'/'en-US' track over auto-captions.
function pickEnglishTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  const en = tracks.filter((t) => t.languageCode.toLowerCase().startsWith('en'));
  if (en.length === 0) return null;
  return (
    en.find((t) => t.kind !== 'asr' && t.languageCode.toLowerCase() === 'en') ??
    en.find((t) => t.kind !== 'asr') ??
    en[0]
  );
}

// Make the player load a track by language code, firing the timedtext request
// whose response we intercept.
function selectTrack(languageCode: string): boolean {
  const player = getPlayer();
  if (!player?.getOption || !player.setOption) return false;
  let list: any[];
  try {
    list = player.getOption('captions', 'tracklist') ?? [];
  } catch {
    return false;
  }
  if (list.length === 0) return false;
  const target =
    list.find((t) => t.languageCode === languageCode) ??
    (languageCode.toLowerCase().startsWith('zh')
      ? list.find((t) => (t.languageCode ?? '').toLowerCase().startsWith('zh'))
      : undefined);
  if (!target) return false;
  try {
    player.setOption('captions', 'track', target);
    return true;
  } catch {
    return false;
  }
}

// --- Parse YouTube's json3 caption format into cues.
function parseJson3(body: string): Cue[] {
  const data = JSON.parse(body);
  const raw: { startMs: number; durMs: number; text: string }[] = (
    data.events ?? []
  )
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

// --- Intercept the player's caption responses (Chinese always; English when
// dual-sub is requested).
let posted = false; // Chinese cues posted
let gotEn = false; // English cues posted

// The effective target language of a timedtext response for the current video
// (its translation target `tlang`, else its source `lang`), or null.
function responseTargetLang(url: string): string | null {
  try {
    const params = new URL(url, location.href).searchParams;
    if (params.get('v') !== currentVideoId()) return null;
    return params.get('tlang') || params.get('lang');
  } catch {
    return null;
  }
}

function handleCaptionBody(url: string, body: string): void {
  if (!body) return;
  const target = responseTargetLang(url);
  if (!target) return;

  if (chosen && !posted && target === chosen.languageCode) {
    let cues: Cue[];
    try {
      cues = parseJson3(body);
    } catch {
      return;
    }
    if (cues.length === 0) return;
    posted = true;
    log(`captured ${cues.length} cues from player response — rendering overlay.`);
    post({ type: CUES_MSG, videoId: currentVideoId(), cues });
    // We needed the player's captions ON to intercept them; now turn them off so
    // YouTube's native rendering doesn't double up with our overlay.
    disableNativeCaptions();
  } else if (chosenEn && !gotEn && target === chosenEn.languageCode) {
    let cues: Cue[];
    try {
      cues = parseJson3(body);
    } catch {
      return;
    }
    if (cues.length === 0) return;
    gotEn = true;
    log(`captured ${cues.length} English cues (dual-sub).`);
    post({ type: ENGLISH_MSG, videoId: currentVideoId(), cues });
    disableNativeCaptions();
  }
}

function disableNativeCaptions(): void {
  const player = getPlayer();
  try {
    player?.setOption?.('captions', 'track', {});
  } catch {
    // ignore
  }
}

const origFetch = window.fetch;
window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
  let url = '';
  try {
    url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
  } catch {
    // ignore
  }
  const promise = origFetch.call(this, input as any, init);
  if (url && TIMEDTEXT_RE.test(url)) {
    // Attached before the player's own .then, so clone() runs before the body
    // is consumed.
    promise
      .then((resp) => {
        try {
          resp
            .clone()
            .text()
            .then((b) => handleCaptionBody(url, b))
            .catch(() => {});
        } catch {
          // body already consumed / not cloneable — ignore
        }
      })
      .catch(() => {});
  }
  return promise;
};

const origOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: any[]) {
  const u = typeof url === 'string' ? url : url.href;
  if (TIMEDTEXT_RE.test(u)) {
    this.addEventListener('load', function (this: XMLHttpRequest) {
      try {
        handleCaptionBody(u, this.responseText);
      } catch {
        // ignore
      }
    });
  }
  return (origOpen as any).call(this, method, url, ...rest);
};

// --- Orchestration. Read the track list, then keep nudging the player to load
// the chosen track until we've intercepted its caption response.
let chosen: CaptionTrack | null = null;
let chosenEn: CaptionTrack | null = null;
let wantEnglish = false; // dual-sub requested by the content script
let announced = false;
let timer: number | undefined;
let enTimer: number | undefined;

function tick(attempt: number): void {
  const wantId = currentVideoId();
  if (!wantId) return; // not a watch page

  const pr = getPlayerResponse();
  if (pr?.videoDetails?.videoId === wantId) {
    if (!announced) {
      announced = true;
      const tracks: CaptionTrack[] =
        pr.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
      log(`video: "${pr.videoDetails?.title ?? ''}" (${wantId})`);
      if (tracks.length === 0) {
        log('no caption tracks on this video.');
      } else {
        log(`available tracks: ${tracks.map(trackLabel).join(' | ')}`);
        chosen = pickChineseTrack(tracks);
        chosenEn = pickEnglishTrack(tracks);
        if (chosen) {
          log(`using track: ${trackLabel(chosen)} — loading via player…`);
        } else {
          log(
            'no Chinese caption track. If you see Chinese subs in the picture, ' +
              'they are burned in — this video cannot work here.',
          );
        }
        if (wantEnglish) maybeFetchEnglish();
      }
    }
    if (chosen && !posted) selectTrack(chosen.languageCode);
  }

  if ((!posted || !announced) && attempt < 40) {
    timer = window.setTimeout(() => tick(attempt + 1), 300);
  }
}

// Fetch the English track on demand (dual-sub): nudge the player to load it so
// our hook can intercept its response. Runs only when English is requested.
function englishTick(attempt: number): void {
  if (!wantEnglish || gotEn) return;
  if (chosenEn && getPlayerResponse()?.videoDetails?.videoId === currentVideoId()) {
    selectTrack(chosenEn.languageCode);
  }
  if (!gotEn && attempt < 40) {
    enTimer = window.setTimeout(() => englishTick(attempt + 1), 400);
  }
}

function maybeFetchEnglish(): void {
  if (!wantEnglish || gotEn) return;
  clearTimeout(enTimer);
  englishTick(0);
}

function restart(): void {
  clearTimeout(timer);
  clearTimeout(enTimer);
  announced = false;
  chosen = null;
  chosenEn = null;
  posted = false;
  gotEn = false;
  wantEnglish = false;
  post({ type: NAV_MSG, videoId: currentVideoId() });
  tick(0);
}

// The content script asks for English when dual-sub mode is on.
window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== window || ev.data?.type !== WANT_ENGLISH_MSG) return;
  wantEnglish = true;
  maybeFetchEnglish();
});

restart();
document.addEventListener('yt-navigate-finish', restart);
