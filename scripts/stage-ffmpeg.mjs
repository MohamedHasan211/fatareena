// Stages a Windows ffmpeg.exe into build/bin so electron-builder can ship it
// in extraResources. Runs on the build machine (Windows CI), never at runtime.
//
// Order: FFMPEG_EXE env -> node_modules/ffmpeg-static -> assets/bin (manual drop).
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'build', 'bin');
const out = path.join(outDir, 'ffmpeg.exe');

const candidates = [
  process.env.FFMPEG_EXE,
  path.join(root, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'),
  path.join(root, 'node_modules', 'ffmpeg-static', 'ffmpeg'),
  path.join(root, 'assets', 'bin', 'ffmpeg.exe'),
].filter(Boolean);

const src = candidates.find((p) => existsSync(p));
if (!src) {
  console.error('[stage-ffmpeg] no ffmpeg binary found. Checked:\n  ' + candidates.join('\n  '));
  console.error('[stage-ffmpeg] install ffmpeg-static (npm i -D ffmpeg-static) or set FFMPEG_EXE.');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
copyFileSync(src, out);
const mb = (statSync(out).size / 1048576).toFixed(1);
console.log(`[stage-ffmpeg] ${src} -> ${out} (${mb} MB)`);
