// Offline evaluation pipeline: fetch a video's Chinese captions (no browser
// needed) and run them through the real extension engine, printing the full
// segmentation/pinyin/gloss breakdown for review.
//
//   npm run eval -- <videoId | youtube URL | path/to/file.json3> [--words] [--en]
//
//   --words  unique-word table (count/pinyin/HSK/gloss) instead of line-by-line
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
  console.error('usage: npm run eval -- <videoId|url|file.json3> [--words] [--en]');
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

let zhFile;
let enFile;
if (existsSync(target) && target.endsWith('.json3')) {
  zhFile = target;
} else {
  const id = videoIdOf(target);
  if (!id) {
    console.error(`not a video id/URL or .json3 file: ${target}`);
    process.exit(2);
  }
  zhFile = findSub(id, 'zh');
  if (!zhFile) {
    fetchSubs(id, 'zh-Hans,zh-Hant,zh');
    zhFile = findSub(id, 'zh');
  }
  if (!zhFile) {
    console.error(`no Chinese caption track found for ${id}`);
    process.exit(1);
  }
  if (flags.includes('--en')) {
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
  [`${CACHE}/entry.bundle.mjs`, zhFile, ...(enFile ? [enFile] : []), ...flags],
  { stdio: 'inherit' },
);
