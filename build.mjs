// Fatareena build: bundles main/preload/renderer with esbuild and copies static assets.
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const out = 'dist';
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const common = { bundle: true, sourcemap: false, logLevel: 'info', target: 'node20' };

await build({
  ...common,
  entryPoints: ['src/main/main.ts'],
  outfile: `${out}/main/main.js`,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
});

await build({
  ...common,
  entryPoints: ['src/main/preload.ts'],
  outfile: `${out}/main/preload.js`,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
});

await build({
  ...common,
  entryPoints: ['src/renderer/ui.ts'],
  outfile: `${out}/renderer/ui.js`,
  platform: 'browser',
  format: 'iife',
  target: 'chrome120',
});

await build({
  ...common,
  entryPoints: ['src/renderer/painter.ts'],
  outfile: `${out}/renderer/painter.js`,
  platform: 'browser',
  format: 'iife',
  target: 'chrome120',
  globalName: 'Painter',
});

await cp('src/renderer/index.html', `${out}/renderer/index.html`);
await cp('src/renderer/style.css', `${out}/renderer/style.css`);
if (existsSync('assets')) await cp('assets', `${out}/assets`, { recursive: true });
console.log('build ok');
