// Offline evaluation pipeline: fetch a video's Chinese (or, with --vi,
// Vietnamese) captions (no browser needed) and run them through the real
// extension engine, printing the full segmentation/pinyin/gloss breakdown for
// review.
//
//   npm run eval -- <videoId | youtube URL | path/to/file.json3> [--words] [--en] [--vi [--auto]]
//
//   --words  unique-word table (count/pinyin/HSK/gloss) instead of line-by-line
//   --en     also fetch YouTube's en machine translation (what dual-sub shows)
//            and print it under each line for reference (Chinese only)
//   --vi     the video's Vietnamese track, through the Vietnamese engine
//   --auto   with --vi: the auto-generated track even when a manual one exists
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
  console.error('usage: npm run eval -- <videoId|url|file.json3> [--words] [--en] [--vi [--auto]]');
  process.exit(2);
}

const CACHE = '.cache/eval';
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
  // plain `vi` is the manual track when there is one, else the same auto track.
  const vi = flags.includes('--vi');
  const viLang = flags.includes('--auto') ? 'vi-orig' : 'vi';
  const [langs, prefix] = vi ? [viLang, `${viLang}.`] : ['zh-Hans,zh-Hant,zh', 'zh'];
  trackFile = findSub(id, prefix);
  if (!trackFile) {
    fetchSubs(id, langs);
    trackFile = findSub(id, prefix);
  }
  if (!trackFile) {
    console.error(`no ${vi ? 'Vietnamese' : 'Chinese'} caption track found for ${id}`);
    process.exit(1);
  }
  if (flags.includes('--en') && !vi) {
    enFile = findSub(id, 'en');
    if (!enFile) {
      fetchSubs(id, 'en-zh-Hans,en-zh-Hant,en-zh');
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
