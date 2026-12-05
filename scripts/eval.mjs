// Offline evaluation pipeline: fetch a video's captions in a study language
// (no browser needed) and run them through that language's real engine,
// printing the full segmentation/heading/gloss breakdown for review.
//
//   npm run eval -- <videoId | youtube URL | path/to/file.json3> [--zh | --vi] [--words] [--auto] [--en]
//
//   --zh     the video's Chinese track, through the Mandarin engine (the default)
//   --vi     the video's Vietnamese track, through the Vietnamese engine
//   --words  unique-word table (count/heading/badge/gloss) instead of line-by-line
//   --auto   the auto-generated track even when a manual one exists
//   --en     also fetch YouTube's en machine translation (what dual-sub shows)
//            and print it under each line for reference
//
// Caption fetching uses yt-dlp, run ephemerally via `uvx` (install: brew
// install uv). Downloads are cached in .cache/eval/. A local .json3 file can be
// passed instead to skip fetching entirely.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import * as esbuild from 'esbuild';

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const target = args.find((a) => !a.startsWith('--'));
if (!target) {
  console.error('usage: npm run eval -- <videoId|url|file.json3> [--zh | --vi] [--words] [--auto] [--en]');
  process.exit(2);
}

const CACHE = '.cache/eval';

// Per study language: the subtitle languages to ask yt-dlp for, the language
// prefix of the file it writes, and its name for the English machine
// translation of that track (not known for Vietnamese).
const TRACKS = {
  zh: { name: 'Chinese', subs: 'zh-Hans,zh-Hant,zh', prefix: 'zh', en: 'en-zh-Hans,en-zh-Hant,en-zh' },
  vi: { name: 'Vietnamese', subs: 'vi', prefix: 'vi.' },
};
const code = Object.keys(TRACKS).find((c) => flags.includes(`--${c}`)) ?? 'zh';
mkdirSync(CACHE, { recursive: true });

function videoIdOf(s) {
  const m = /^[\w-]{11}$/.exec(s) ?? /[?&]v=([\w-]{11})/.exec(s) ?? /youtu\.be\/([\w-]{11})/.exec(s);
  return m ? (m[1] ?? m[0]) : null;
}

function findSub(id, prefix) {
  return readdirSync(CACHE)
    .filter((f) => f.startsWith(`${id}.${prefix}`) && f.endsWith('.json3'))
    .map((f) => `${CACHE}/${f}`)[0];
}

function fetchSubs(id, langs) {
  try {
    execFileSync(
      'uvx',
      ['yt-dlp', '--skip-download', '--write-subs', '--write-auto-subs',
       '--sub-langs', langs, '--sub-format', 'json3',
       '-o', `${CACHE}/%(id)s`, `https://www.youtube.com/watch?v=${id}`],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
  } catch {
    // yt-dlp already printed its error (e.g. HTTP 429 rate limit); the caller
    // decides whether a missing track is fatal.
  }
}

let trackFile;
let enFile;
if (existsSync(target) && target.endsWith('.json3')) {
  trackFile = target;
} else {
  const id = videoIdOf(target);
  if (!id) {
    console.error(`not a video id/URL or .json3 file: ${target}`);
    process.exit(2);
  }
  // yt-dlp names an auto-generated track in its spoken language `<lang>-orig`;
  // the plain language is the manual track when there is one, else the same
  // auto-generated track.
  const track = TRACKS[code];
  const [subs, prefix] = flags.includes('--auto')
    ? [`${code}-orig`, `${code}-orig.`]
    : [track.subs, track.prefix];
  trackFile = findSub(id, prefix);
  if (!trackFile) {
    fetchSubs(id, subs);
    trackFile = findSub(id, prefix);
  }
  if (!trackFile) {
    console.error(`no ${track.name} caption track found for ${id}`);
    process.exit(1);
  }
  if (flags.includes('--en') && track.en) {
    enFile = findSub(id, 'en');
    if (!enFile) {
      fetchSubs(id, track.en);
      enFile = findSub(id, 'en');
    }
    if (!enFile) console.error('(no en translation track found — continuing without)');
  }
}

// Bundle the harness (it imports the TypeScript engine directly) and run it.
await esbuild.build({
  entryPoints: ['scripts/eval-entry.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  outfile: `${CACHE}/entry.bundle.mjs`,
  logLevel: 'silent',
});
execFileSync(
  process.execPath,
  [`${CACHE}/entry.bundle.mjs`, trackFile, ...(enFile ? [enFile] : []), ...flags],
  { stdio: 'inherit' },
);
