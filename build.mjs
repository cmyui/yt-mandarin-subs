import * as esbuild from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const watch = process.argv.includes('--watch');

// Start from an empty dist/, so a file an earlier build produced and this one
// does not cannot linger in the loaded extension.
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
cpSync('manifest.json', 'dist/manifest.json');
cpSync('popup.html', 'dist/popup.html');
cpSync('assets/cedict.tsv', 'dist/cedict.tsv');
cpSync('assets/hsk.tsv', 'dist/hsk.tsv');
cpSync('assets/freq.tsv', 'dist/freq.tsv');
cpSync('assets/vi-dict.tsv', 'dist/vi-dict.tsv');
cpSync('assets/vi-freq.tsv', 'dist/vi-freq.tsv');
cpSync('assets/icons', 'dist/icons', { recursive: true });
// SQLite-as-WASM for the popup's .apkg export (loaded via chrome.runtime.getURL)
cpSync('node_modules/sql.js/dist/sql-wasm.wasm', 'dist/sql-wasm.wasm');

const options = {
  entryPoints: ['src/content.ts', 'src/page.ts', 'src/popup.ts', 'src/background.ts'],
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  outdir: 'dist',
  logLevel: 'info',
  // sql.js's UMD references node builtins behind runtime environment checks
  // that never pass in the browser; leave them unresolved instead of erroring.
  external: ['fs', 'path', 'crypto'],
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
