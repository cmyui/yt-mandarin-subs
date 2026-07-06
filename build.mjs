import * as esbuild from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

const watch = process.argv.includes('--watch');

mkdirSync('dist', { recursive: true });
cpSync('manifest.json', 'dist/manifest.json');
cpSync('popup.html', 'dist/popup.html');
cpSync('assets/cedict.tsv', 'dist/cedict.tsv');
cpSync('assets/hsk.tsv', 'dist/hsk.tsv');
cpSync('assets/freq.tsv', 'dist/freq.tsv');
cpSync('assets/icons', 'dist/icons', { recursive: true });
cpSync('assets/anki/yt-mandarin-subs-starter.apkg', 'dist/yt-mandarin-subs-starter.apkg');

const options = {
  entryPoints: ['src/content.ts', 'src/page.ts', 'src/popup.ts', 'src/background.ts'],
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  outdir: 'dist',
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
