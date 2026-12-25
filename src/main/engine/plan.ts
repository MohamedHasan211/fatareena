// Timeline planner: turns images + music + hook into a beat-locked shot list.
//
// Rules applied from video-shotcraft references:
//  - music-beat-sync: every cut lands on a beat; shot lengths are whole beats.
//  - aesthetic-rules R1: the end card holds at least a second.
//  - aesthetic-rules R4: whole-frame impacts (flash, punch) at most a few, only
//    on the strongest hits, everything else moves element layers only.
//  - aesthetic-rules Q4: at most two light sweeps in a whole film.
//  - aesthetic-rules Q11: on-screen text sized for a phone (min 56px at 1080 wide).
//  - shot-transitions: one transition per seam, never stacked.

import type { ImageInfo, MusicAnalysis, Plan, Shot, ShotText, HookOption } from '../../shared/types';
import { inferCategory, buildHooks, hookById } from './hooks';

const W = 1080;
const H = 1920;
const FPS = 30;

export const DEFAULT_CTA_AR = 'اكتبي mavie في الكومنت وهبعتهولك في الخاص';
export const DEFAULT_CTA_EN = 'Comment "mavie" and I will send it to you';

export interface PlanInput {
  images: ImageInfo[];
  name: string;
  price: string;
  currency: string;
  language: 'ar' | 'en';
  hookId: string | null;
  music: MusicAnalysis;
  coverTop?: string;
  cta?: string;
}

export function parsePrice(price: string): number | null {
  const cleaned = price.replace(/[^\d.,٠-٩]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if (!cleaned) return null;
  const v = Number(cleaned.replace(/,/g, ''));
  return Number.isFinite(v) && v > 0 ? v : null;
}

function accentFrom(images: ImageInfo[]): { accent: string; accent2: string } {
  const pick = images[0]?.dominant ?? [201, 162, 39];
  const [r, g, b] = pick;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum < 0.18 || lum > 0.9) return { accent: '#C9A227', accent2: '#E8DCC6' };
  const boost = (v: number, f: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  const hex = (v: number[]) => '#' + v.map((x) => x.toString(16).padStart(2, '0')).join('');
  const sat = (c: number[]) => {
    const max = Math.max(...c), min = Math.min(...c);
    return max === 0 ? 0 : (max - min) / max;
  };
  const base = [r, g, b];
  const accent = sat(base) < 0.18 ? [201, 162, 39] : [boost(r, 1.15), boost(g, 1.12), boost(b, 1.1)];
  return { accent: hex(accent), accent2: '#E8DCC6' };
}

export function buildPlan(input: PlanInput): Plan {
  const { images, music, language } = input;
  const priceValue = parsePrice(input.price);
  const category = inferCategory(input.name);
  const ctx = { name: input.name, price: input.price, priceValue, currency: input.currency, category, language };
  const hook: HookOption = input.hookId ? hookById(ctx, input.hookId) : buildHooks(ctx, 3)[0];

  const beat = music.period;
  const firstBeat = Math.max(0, music.t0);
  const beatAt = (i: number) => firstBeat + i * beat;

  const usable = images.filter((im) => im.width > 0);
  const hero = usable[0];
  const rest = usable.slice(1);

  // --- shot structure in beats -------------------------------------------
  const hookBeats = 4;
  const shots: Shot[] = [];
  let cursor = 0;
  const frameAt = (beatIdx: number) => Math.round((beatAt(beatIdx) - firstBeat) * FPS);

  const pushShot = (kind: Shot['kind'], card: string, beats: number, imageIndex: number, transitionIn: Shot['transitionIn'], params: Record<string, number | string | boolean> = {}) => {
    const startFrame = frameAt(cursor);
    const frames = Math.max(6, frameAt(cursor + beats) - startFrame);
    shots.push({
      id: `${kind}-${shots.length}`,
      kind, card, startFrame, frames,
      startSec: startFrame / FPS,
      endSec: (startFrame + frames) / FPS,
      imageIndex, transitionIn, text: [], params,
    });
    cursor += beats;
  };

  // 1. hook, on the hero image
  pushShot('hook', 'typography/type-rhythm-sync · font-weight-pump', hookBeats, 0, 'cut', { scrim: 0.52 });

  // 2. product shots: 2 beats each, one of them a 4-beat detail hold
  const seq: { kind: Shot['kind']; card: string; beats: number; img: number; tr: Shot['transitionIn']; params?: Record<string, number | string | boolean> }[] = [];
  const imgPool = usable;
  const pieces = usable.slice(1);
  const n = pieces.length;
  // aim the film at ~16s (the 15-20s band) by choosing how many beats each piece gets
  const targetBeats = (16 / music.period) - (hookBeats + 6);
  const pieceBeats = Math.max(2, Math.min(4, Math.round(targetBeats / Math.max(1, n))));
  for (let i = 0; i < n; i++) {
    const im = usable[i + 1];
    const isDetail = /(^|[\/\\])(d-|detail|close)/i.test(im?.name ?? '');
    const isSheen = i === 1 && n >= 3 && !isDetail;
    seq.push({
      kind: isDetail ? 'detail' : 'product',
      card: isDetail ? 'camera/crash-zoom-punch · detail' : isSheen ? 'effects/light-play-moves · sheen-sweep' : 'camera/graze-face-tour',
      beats: isDetail ? Math.max(1, pieceBeats - 1) : pieceBeats,
      img: i + 1,
      tr: isDetail ? 'cut' : i === 0 ? 'whip' : i % 3 === 2 ? 'flash' : 'wipe',
      params: { sheen: isSheen },
    });
  }

  for (const s of seq) pushShot(s.kind, s.card, s.beats, s.img, s.tr, s.params);

  // 3. price
  if (input.price) pushShot('price', 'typography/marker-underline-title', 4, 0, 'wipe', { price: input.price, countUp: !!priceValue });
  // 4. end card
  pushShot('outro', 'outro/logo-shrink-wordmark-lockup', 6, Math.min(2, imgPool.length - 1), 'dissolve', {});

  // --- text ---------------------------------------------------------------
  const hookShot = shots[0];
  const hookWords = hook.onScreen.split(/\s+/).filter(Boolean);
  const perWord = Math.max(2, Math.round((hookShot.frames * 0.55) / Math.max(1, hookWords.length)));
  const hookText: ShotText = {
    role: 'hook', text: hook.onScreen, startFrame: 2, frames: hookShot.frames - 6,
    align: 'center', anchor: 'middle',
  };
  hookShot.text.push(hookText);
  hookShot.params.words = hookWords.length;
  hookShot.params.perWord = perWord;

  const captionText: ShotText = {
    role: 'caption', text: hook.spoken, startFrame: hookShot.frames + 4,
    frames: Math.max(20, Math.round(beat * FPS * 4)), align: 'center', anchor: 'bottom',
  };
  // the hook is the burned caption; it must not come back later in the film



  const priceShot = shots.find((s) => s.kind === 'price');
  if (priceShot) {
    priceShot.text.push({ role: 'price', text: input.price, startFrame: priceShot.startFrame + 6, frames: priceShot.frames - 10, align: 'center', anchor: 'price' });
    priceShot.text.push({ role: 'name', text: input.name, startFrame: priceShot.startFrame + 2, frames: priceShot.frames - 6, align: 'center', anchor: 'middle' });
  }
  const outroShot = shots[shots.length - 1];
  const cta =
    (input.cta && input.cta.trim()) ||
    (language === 'ar' ? DEFAULT_CTA_AR : DEFAULT_CTA_EN);
  outroShot.text.push({ role: 'name', text: input.name, startFrame: outroShot.startFrame + 4, frames: outroShot.frames - 8, align: 'center', anchor: 'middle' });
  outroShot.text.push({ role: 'cta', text: cta, startFrame: outroShot.startFrame + Math.round(outroShot.frames * 0.2), frames: outroShot.frames - Math.round(outroShot.frames * 0.2) - 2, align: 'center', anchor: 'bottom' });
  if (input.price) {
    outroShot.text.push({ role: 'price', text: input.price, startFrame: outroShot.startFrame + Math.round(outroShot.frames * 0.35), frames: Math.round(outroShot.frames * 0.6), align: 'center', anchor: 'price' });
  }

  const totalFrames = shots[shots.length - 1].startFrame + shots[shots.length - 1].frames;
  const palette = { bg: '#0B0B0C', ink: '#111113', cream: '#F3EDE4', ...accentFrom(usable) };

  return {
    version: 1, width: W, height: H, fps: FPS, totalFrames, durationSec: totalFrames / FPS,
    language,
    product: { name: input.name, price: input.price, currency: input.currency, priceValue },
    palette,
    images: usable,
    music,
    hook,
    shots,
    captionLine: hook.spoken,
    coverTop: input.coverTop,
    audio: { musicVolume: 0.85, fadeIn: 0.35, fadeOut: 0.7 },
    createdAt: new Date().toISOString(),
  };
}
