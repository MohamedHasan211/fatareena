# Third-party notices

Fatareena itself is proprietary (all rights reserved). It uses the components
below. Their licence texts are in `licenses/`.

## Code and content logic

| Component | Source | Licence | What we took |
| --- | --- | --- | --- |
| video-shotcraft | github.com/Vincentwei1021/video-shotcraft | Apache-2.0 | shot and card library (124 cards / 150 shots), used as the source of the shot vocabulary in `src/main/engine/plan.ts` |
| instagram-agent-skill | github.com/Jakeschincariol/instagram-agent-skill | MIT | 26 hook formulas, the five-check hook scorer, and the beat-sheet model behind `src/main/engine/hooks.ts` and `src/main/engine/audio.ts` |

Apache-2.0 and MIT both require keeping the copyright and licence notice with
the copied material; `licenses/video-shotcraft-APACHE-2.0.txt` and
`licenses/instagram-agent-skill-MIT.txt` are those notices. Neither project
endorses this tool. The Claude Code skill packaging from the second project is
not used; only the written formulas, the scoring checks and the beat logic.

## Fonts (SIL Open Font License 1.1)

Bundled in `assets/fonts/`, licence texts in `licenses/*-OFL.txt`:

| File | Family | Copyright |
| --- | --- | --- |
| `Alexandria[wght].ttf` | Alexandria | 2022 The Alexandria Project Authors (github.com/Gue3bara/Alexandria) |
| `Cairo[slnt,wght].ttf` | Cairo | 2009 The Cairo Project Authors (github.com/Gue3bara/Cairo) |
| `Archivo[wdth,wght].ttf` | Archivo | 2020 The Archivo Project Authors (github.com/Omnibus-Type/Archivo) |
| `Inter[opsz,wght].ttf` | Inter | 2020 The Inter Project Authors (github.com/rsms/inter) |
| `BebasNeue-Regular.ttf` | Bebas Neue | 2010 Dharma Type |
| `Tajawal-Bold.ttf` | Tajawal | 2018 Boutros International (boutrosfonts.com) |
| `IBMPlexSansArabic-Bold.ttf` | IBM Plex Sans Arabic | 2017 IBM Corp. with Reserved Font Name "Plex" |

The OFL allows bundling and commercial use. The fonts are not sold on their own
and are not renamed.

## Music (Mixkit Stock Music Free License)

Bundled in `assets/bgm/`:

- `cat-walk.mp3`
- `house-vibez.mp3`
- `tonight-hiphop.mp3`

Licence: https://mixkit.co/license/modal/musicFree/ — free for commercial use
in social media and online video. Not permitted: CDs/DVDs, video games,
TV/radio broadcast, and registering the track with a rights society. The three
tracks are shipped unmodified and are not remixed.

## Runtime and build tooling

| Component | Licence | Notes |
| --- | --- | --- |
| Electron 33 | MIT | app shell |
| esbuild | MIT | bundler |
| TypeScript | Apache-2.0 | types only at build time |
| ffmpeg (ffmpeg-static) | LGPL-2.1+ / GPL build | encoding and decoding; shipped as `resources/bin/ffmpeg.exe`, invoked as a separate process, source available at ffmpeg.org |
