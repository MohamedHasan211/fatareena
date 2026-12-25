# فاترينة (Fatareena)

Turn product photos into a ready vertical reel: 1080×1920 MP4, hook in the first
two seconds, burned Arabic caption, every cut on a measured beat.

## What it does

1. You drop product photos (or pick a folder) and type the product name.
2. It writes three hooks, scores each one, and shows the score.
3. You pick a hook and press render. The reel opens when it finishes.

No account, no subscription, no network call at runtime.

## How it works

| Stage | File | Notes |
| --- | --- | --- |
| Image analysis | `src/main/engine/plan.ts` | brightness, saturation, sharpness, aspect |
| Music analysis | `src/main/engine/audio.ts` | ffmpeg decode → spectral flux → BPM → beat grid → kick/snare/hat |
| Hooks | `src/main/engine/hooks.ts` | 26 formulas, five-check scorer, Egyptian Arabic copy |
| Shot plan | `src/main/engine/plan.ts` | beat-locked cuts, piece lengths, outro hold |
| Frame render | `src/renderer/painter.ts` | canvas → raw RGBA → ffmpeg rawvideo pipe |
| Encode | `src/main/main.ts` | x264 crf 17, yuv420p, loudnorm −14 LUFS |

## Build (Windows)

```bat
npm ci
npm run build
node scripts\stage-ffmpeg.mjs
npx electron-builder --win --x64
```

Output: `release\Fatareena-<version>-win-x64-Setup.exe`.

`stage-ffmpeg.mjs` copies `node_modules\ffmpeg-static\ffmpeg.exe` into
`build\bin\ffmpeg.exe`, which electron-builder ships as `resources\bin\ffmpeg.exe`.
The app looks there first (see `findFfmpeg()` in `src/main/main.ts`), then in
`resources\assets\bin`, then on `PATH`.

## Run from source (development)

```bash
npm ci
npm run build
npm start
```

Requires `ffmpeg` on PATH, or `FATAREENA_FFMPEG=/path/to/ffmpeg`.

## Repository contents

Everything needed to build is in the repo: source, build scripts, fonts
(SIL Open Font License), and three royalty-free music tracks (Mixkit Free
License, see `THIRD-PARTY-NOTICES.md`).

Not in the repo: product photos, rendered reels, `node_modules`, `dist`,
`release`, and `build/bin/ffmpeg.exe` (staged from npm at build time).

## Licence

Proprietary, all rights reserved. Third-party components are listed in
`THIRD-PARTY-NOTICES.md`.
