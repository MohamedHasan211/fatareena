// Frame painter. Every frame is a pure function of (plan, frameIndex): no timers,
// no requestAnimationFrame state, so the same plan always renders the same film.
//
// Motion recipes are ported from video-shotcraft cards (Apache-2.0):
//   typography/type-rhythm-sync      -> font-weight pump on the hook
//   effects/light-play-moves         -> single 45deg sheen sweep, clipped to the frame
//   camera/graze-face-tour           -> slow push + drift on the focus point
//   camera/crash-zoom-punch          -> snare-driven punch in
//   rhythm/beat-cut-moves            -> paparazzi triple flash on three crops
//   transition/shot-transitions      -> flash cut, whip pan, dissolve
//   transition/wipe-transitions      -> geometric wipe with a lit edge
//   outro/logo-shrink-wordmark-lockup-> end card lockup
//   typography/marker-underline-title-> price with a drawn underline

import type { Plan, Shot, ShotText } from '../shared/types';

type Ctx = CanvasRenderingContext2D;

const W = 1080;
const H = 1920;

// ---------- small maths ----------
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const outCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const outExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const inOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const outBack = (t: number) => { const c = 1.70158; const c3 = c + 1; return 1 + c3 * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- state ----------
let plan: Plan;
let images: HTMLImageElement[] = [];
let grainTiles: HTMLCanvasElement[] = [];
let fontsReady = false;

export function setPlan(p: Plan, imgs: HTMLImageElement[]) {
  plan = p;
  images = imgs;
}

export async function loadFonts(fonts: { family: string; weight: string; data: ArrayBuffer }[]) {
  for (const f of fonts) {
    const face = new FontFace(f.family, f.data, { weight: f.weight, style: 'normal' });
    await face.load();
    (document.fonts as any).add(face);
  }
  await (document.fonts as any).ready;
  fontsReady = true;
}

function makeGrain() {
  grainTiles = [];
  for (let k = 0; k < 3; k++) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 512;
    const g = c.getContext('2d')!;
    const img = g.createImageData(512, 512);
    const rnd = mulberry32(1337 + k * 97);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (rnd() - 0.5) * 190;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grainTiles.push(c);
  }
}

// ---------- cached layers (blur/gradients are expensive per frame) ----------
const layerCache = new Map<string, HTMLCanvasElement>();
function cachedLayer(key: string, draw: (c: HTMLCanvasElement) => void): HTMLCanvasElement {
  const hit = layerCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  draw(c);
  layerCache.set(key, c);
  return c;
}

// ---------- image drawing ----------
function drawCover(ctx: Ctx, img: HTMLImageElement, zoom: number, fx: number, fy: number, alpha = 1) {
  const ir = img.width / img.height;
  const fr = W / H;
  let dw: number, dh: number;
  if (ir > fr) { dh = H * zoom; dw = dh * ir; } else { dw = W * zoom; dh = dw / ir; }
  const dx = (W - dw) * clamp(fx, 0, 1);
  const dy = (H - dh) * clamp(fy, 0, 1);
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.globalAlpha = 1;
}

function drawContainBlur(ctx: Ctx, img: HTMLImageElement, zoom: number, alpha = 1) {
  // Blurred, darkened copy fills the frame; the whole picture sits inside it.
  const ir = img.width / img.height;
  const fr = W / H;
  const key = 'blur-' + (img.currentSrc || img.src);
  const bg = cachedLayer(key, (c) => {
    const g = c.getContext('2d')!;
    let bw: number, bh: number;
    if (ir > fr) { bw = W * 1.25; bh = bw / ir; } else { bh = H * 1.25; bw = bh * ir; }
    g.filter = 'blur(46px) brightness(0.55) saturate(0.9)';
    g.drawImage(img, (W - bw) / 2, (H - bh) / 2, bw, bh);
  });
  ctx.drawImage(bg, 0, 0);
  let dw: number, dh: number;
  if (ir > fr) { dw = W * zoom; dh = dw / ir; } else { dh = H * zoom; dw = dh * ir; }
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.globalAlpha = 1;
}

function drawImageLayer(ctx: Ctx, shot: Shot, f: number, alpha = 1) {
  const img = images[shot.imageIndex] ?? images[0];
  if (!img) return;
  const t = clamp(f / Math.max(1, shot.frames));
  const fitBlur = shot.params.fitBlur === true;
  // slow push, direction depends on the shot so consecutive shots do not repeat
  const dir = (shot.startFrame % 2 === 0) ? 1 : -1;
  const zoom = 1.04 + 0.11 * smooth(t) * Number(shot.params.zoom ?? 1);
  const fx = 0.5 + dir * 0.07 * (t - 0.5);
  const fy = 0.5 - dir * 0.03 * (t - 0.5);
  if (fitBlur) drawContainBlur(ctx, img, zoom, alpha);
  else drawCover(ctx, img, zoom, img.dataset.fx ? Number(img.dataset.fx) : fx, img.dataset.fy ? Number(img.dataset.fy) : fy, alpha);
}

// ---------- text ----------
interface TextOpts {
  font: string;
  size: number;
  color: string;
  align?: CanvasTextAlign;
  lineHeight?: number;
  maxWidth?: number;
  stroke?: string;
  strokeWidth?: number;
  shadow?: boolean;
  letterSpacing?: number;
  direction?: 'rtl' | 'ltr';
}

function setFont(ctx: Ctx, o: TextOpts, weight?: number) {
  const w = weight ?? undefined;
  ctx.font = w ? o.font.replace(/^\d+/, String(Math.round(w))) : o.font;
  ctx.fillStyle = o.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.direction = o.direction ?? 'rtl';
  (ctx as any).letterSpacing = `${o.letterSpacing ?? 0}px`;
}

function wrapLines(ctx: Ctx, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const cand = cur ? cur + ' ' + w : w;
    if (ctx.measureText(cand).width <= maxWidth || !cur) cur = cand;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Shrinks the type until the line fits the frame, then wraps to at most maxLines. */
function fitBlock(ctx: Ctx, text: string, maxW: number, startSize: number, minSize: number, maxLines: number, family: string, weight = 800) {
  let size = startSize;
  let lines: string[] = [text];
  while (size >= minSize) {
    ctx.font = `${weight} ${size}px ${family}`;
    lines = wrapLines(ctx, text, maxW);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if (lines.length <= maxLines && widest <= maxW) break;
    size -= 4;
  }
  return { size, lines };
}

/** Ink-box centre and width of a centred string (Arabic side bearings are not symmetric). */
function inkBox(ctx: Ctx, text: string, cx: number) {
  const m = ctx.measureText(text);
  const left = m.actualBoundingBoxLeft ?? m.width / 2;
  const right = m.actualBoundingBoxRight ?? m.width / 2;
  return { center: cx + (right - left) / 2, width: left + right };
}

/** Draws a line word by word, right to left, with per-word reveal progress. */
function drawWords(ctx: Ctx, line: string, cx: number, y: number, reveal: (i: number) => number, weight = 800, o?: TextOpts, scalePulse = 1) {
  const words = line.split(/\s+/).filter(Boolean);
  const space = ctx.measureText(' ').width;
  const widths = words.map((w) => ctx.measureText(w).width);
  const total = widths.reduce((a, b) => a + b, 0) + space * (words.length - 1);
  let x = cx + (total / 2) * scalePulse;
  ctx.save();
  ctx.translate(cx, y);
  ctx.scale(scalePulse, scalePulse);
  ctx.translate(-cx, -y);
  setFont(ctx, o ?? { font: ctx.font, size: 0, color: ctx.fillStyle as string }, weight);
  ctx.textAlign = 'left';
  for (let i = 0; i < words.length; i++) {
    const p = reveal(i);
    if (p > 0) {
      const w = widths[i];
      const dx = x - w - (1 - p) * 24;
      ctx.globalAlpha = clamp(p * 1.4);
      ctx.fillText(words[i], dx, y + (1 - p) * 18);
      if (o?.stroke && o.strokeWidth) {
        ctx.lineWidth = o.strokeWidth;
        ctx.strokeStyle = o.stroke;
        ctx.strokeText(words[i], dx, y + (1 - p) * 18);
      }
      ctx.globalAlpha = 1;
    }
    x -= widths[i] + space;
  }
  ctx.restore();
}

function smoothStops(g: CanvasGradient, keys: [number, number][], strength: number) {
  // dense stops with a smoothstep ramp between keys: no slope kink, no visible band
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, a0] = keys[i];
    const [t1, a1] = keys[i + 1];
    const steps = 8;
    for (let k = 0; k <= steps; k++) {
      const u = k / steps;
      const t = t0 + (t1 - t0) * u;
      const a = (a0 + (a1 - a0) * smooth(u)) * strength;
      g.addColorStop(Math.min(1, Math.max(0, t)), `rgba(8,8,10,${a.toFixed(4)})`);
    }
  }
}

function scrim(ctx: Ctx, strength = 0.5, where: 'full' | 'bottom' | 'top' = 'full') {
  const key = `scrim-${where}-${strength}`;
  const layer = cachedLayer(key, (c) => {
    const g0 = c.getContext('2d')!;
    const g = where === 'full'
      ? g0.createLinearGradient(0, 0, 0, H)
      : where === 'bottom'
        ? g0.createLinearGradient(0, H * 0.55, 0, H)
        : g0.createLinearGradient(0, 0, 0, H * 0.42);
    if (where === 'full') smoothStops(g, [[0, 0.85], [0.45, 0.35], [1, 1.0]], strength);
    else if (where === 'bottom') smoothStops(g, [[0, 0], [1, 1]], strength);
    else smoothStops(g, [[0, 1], [1, 0]], strength);
    g0.fillStyle = g;
    if (where === 'full') g0.fillRect(0, 0, W, H);
    else if (where === 'bottom') g0.fillRect(0, H * 0.55, W, H * 0.45);
    else g0.fillRect(0, 0, W, H * 0.42);
  });
  ctx.drawImage(layer, 0, 0);
}

function scrimOld(ctx: Ctx, strength = 0.5, where: 'full' | 'bottom' | 'top' = 'full') {
  if (where === 'full') {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, `rgba(8,8,10,${strength * 0.85})`);
    g.addColorStop(0.45, `rgba(8,8,10,${strength * 0.35})`);
    g.addColorStop(1, `rgba(8,8,10,${strength})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  } else if (where === 'bottom') {
    const g = ctx.createLinearGradient(0, H * 0.55, 0, H);
    g.addColorStop(0, 'rgba(8,8,10,0)');
    g.addColorStop(1, `rgba(8,8,10,${strength})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.55, W, H * 0.45);
  } else {
    const g = ctx.createLinearGradient(0, 0, 0, H * 0.42);
    g.addColorStop(0, `rgba(8,8,10,${strength})`);
    g.addColorStop(1, 'rgba(8,8,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H * 0.42);
  }
}

function vignette(ctx: Ctx, amount = 0.55) {
  const layer = cachedLayer('vig-' + amount, (c) => {
    const g0 = c.getContext('2d')!;
    const g = g0.createRadialGradient(W / 2, H * 0.46, H * 0.22, W / 2, H * 0.5, H * 0.78);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${amount})`);
    g0.fillStyle = g;
    g0.fillRect(0, 0, W, H);
  });
  ctx.drawImage(layer, 0, 0);
}

function grain(ctx: Ctx, frame: number, alpha = 0.055) {
  if (!grainTiles.length) return;
  const tile = grainTiles[frame % grainTiles.length];
  const rnd = mulberry32(frame * 7919 + 13);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = 'overlay';
  const ox = -rnd() * 512, oy = -rnd() * 512;
  for (let x = ox; x < W; x += 512) for (let y = oy; y < H; y += 512) ctx.drawImage(tile, x, y);
  ctx.restore();
}

// ---------- shot pieces ----------
function beatPulse(frame: number): { env: number; strong: boolean } {
  const beats = plan.music.beats;
  const t = frame / plan.fps + plan.music.t0 * 0;
  let best = 0, strong = false;
  for (const b of beats) {
    const dt = t - b.t;
    if (dt >= -0.01 && dt < 0.42) {
      const env = Math.pow(1 - dt / 0.42, 1.6) * (b.kind === 'kick' ? 1 : b.kind === 'snare' ? 0.7 : 0.35);
      if (env > best) { best = env; strong = b.index % 4 === 0; }
    }
  }
  return { env: best, strong };
}

function drawHook(ctx: Ctx, shot: Shot, f: number) {
  drawImageLayer(ctx, shot, f);
  // radial darkening only: a vertical gradient can band into a visible horizontal line
  const vig = cachedLayer('hook-vig-' + String(shot.params.scrim ?? 0.5), (c) => {
    const g0 = c.getContext('2d')!;
    g0.save();
    g0.translate(W / 2, H * 0.46);
    g0.scale(1, H / W);
    const rg = g0.createRadialGradient(0, 0, W * 0.12, 0, 0, W * 0.95);
    const a = Number(shot.params.scrim ?? 0.5);
    rg.addColorStop(0, `rgba(6,6,8,${a * 0.55})`);
    rg.addColorStop(0.55, `rgba(6,6,8,${a * 0.35})`);
    rg.addColorStop(1, `rgba(6,6,8,${a * 0.95})`);
    g0.fillStyle = rg;
    g0.fillRect(-W, -H, W * 2, H * 2);
    g0.restore();
  });
  ctx.drawImage(vig, 0, 0);
  const words = shot.text.find((t) => t.role === 'hook');
  if (!words) return;
  const local = f - shot.startFrame;
  const maxW = W * 0.86;
  const fit = fitBlock(ctx, words.text, maxW, 112, 58, 2, 'Alexandria', 800);
  const size = fit.size;
  const lines = fit.lines;
  const opts: TextOpts = { font: `800 ${size}px Alexandria`, size, color: plan.palette.cream, direction: 'rtl' };
  setFont(ctx, opts, 800);
  const lineH = size * 1.32;
  const blockH = lines.length * lineH;
  const top = H * 0.46 - blockH / 2;
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
  // Adaptive contrast: read what is actually behind the words on THIS frame and
  // only darken when the footage there is bright. A fixed plate dims good footage.
  const pad = Math.round(size * 0.95);
  const rx = Math.max(0, Math.round(W / 2 - widest / 2 - pad));
  const ry = Math.max(0, Math.round(top - pad));
  const rw = Math.min(W - rx, Math.round(widest + pad * 2));
  const rh = Math.min(H - ry, Math.round(blockH + pad * 2));
  let lum = 0;
  if (rw > 8 && rh > 8) {
    const d = ctx.getImageData(rx, ry, rw, rh).data;
    const step = 4 * 7;
    let sum = 0;
    let n = 0;
    for (let i = 0; i + 2 < d.length; i += step) {
      sum += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      n++;
    }
    lum = n ? sum / n : 0;
  }
  if (lum > 0.4) {
    const strength = Math.min(0.6, (lum - 0.4) * 1.5);
    const cy = top + blockH / 2;
    // A long, elliptical falloff: the edge has to die out well outside the words
    // or the eye reads a box instead of shadow.
    // Pure circular falloff, no vertical squash: a squashed gradient shows its
    // top and bottom edges as a box. The radius runs well past the words.
    const innerR = Math.min(rw, rh) * 0.12;
    const outerR = Math.max(rw, rh) * 0.95;
    const g = ctx.createRadialGradient(W / 2, cy, innerR, W / 2, cy, outerR);
    g.addColorStop(0, `rgba(6,6,8,${strength.toFixed(3)})`);
    g.addColorStop(0.3, `rgba(6,6,8,${(strength * 0.9).toFixed(3)})`);
    g.addColorStop(0.55, `rgba(6,6,8,${(strength * 0.6).toFixed(3)})`);
    g.addColorStop(0.75, `rgba(6,6,8,${(strength * 0.28).toFixed(3)})`);
    g.addColorStop(0.9, `rgba(6,6,8,${(strength * 0.09).toFixed(3)})`);
    g.addColorStop(1, 'rgba(6,6,8,0)');
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  const p = clamp(local / 7);
  ctx.save();
  ctx.globalAlpha = p;
  ctx.translate(0, (1 - p) * 22);
  setFont(ctx, opts, 800);
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], W / 2, top + i * lineH + size * 0.86);
  }
  ctx.restore();
}

function drawProduct(ctx: Ctx, shot: Shot, f: number) {
  drawImageLayer(ctx, shot, f);
  vignette(ctx, 0.42);
  drawTopBand(ctx);
  if (shot.params.sheen) drawSheen(ctx, f - shot.startFrame, shot.frames);
  drawCaption(ctx, shot, f);
}

function drawSheen(ctx: Ctx, local: number, frames: number) {
  // one pass only, clipped to the frame, screen blend (Q4: single, on the hero)
  const start = Math.round(frames * 0.18), dur = Math.round(frames * 0.5);
  const t = clamp((local - start) / dur);
  if (t <= 0 || t >= 1) return;
  const x = lerp(-W * 0.9, W * 1.6, outCubic(t));
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.translate(x, 0);
  ctx.rotate((-115 * Math.PI) / 180);
  const g = ctx.createLinearGradient(0, -H, 0, H);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.45, 'rgba(255,248,235,0.10)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.42)');
  g.addColorStop(0.56, 'rgba(255,248,235,0.10)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(-W, -H, W * 2.2, H * 3);
  ctx.restore();
}

function drawTopBand(ctx: Ctx) {
  const text = plan.coverTop;
  if (!text) return;
  const solid = Math.round(H * 0.175);
  const fade = Math.round(H * 0.05);
  const g = ctx.createLinearGradient(0, 0, 0, solid + fade);
  g.addColorStop(0, 'rgba(6,6,8,0.98)');
  g.addColorStop(1 - fade / (solid + fade), 'rgba(6,6,8,0.96)');
  g.addColorStop(1, 'rgba(6,6,8,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, solid + fade);
  ctx.strokeStyle = plan.palette.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W * 0.1, solid);
  ctx.lineTo(W * 0.9, solid);
  ctx.stroke();
  const opts: TextOpts = { font: `700 58px Cairo`, size: 58, color: plan.palette.cream, direction: 'rtl' };
  setFont(ctx, opts, 700);
  const lines = wrapLines(ctx, text, W * 0.8);
  const lineH = 64;
  const top = solid / 2 - ((lines.length - 1) * lineH) / 2;
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], W / 2, top + i * lineH);
}

function drawDetail(ctx: Ctx, shot: Shot, f: number) {
  const img = images[shot.imageIndex] ?? images[0];
  const local = f - shot.startFrame;
  const punch = beatPulse(f);
  const zoom = 1.0 + 0.18 * smooth(clamp(local / Math.max(1, shot.frames))) + 0.05 * punch.env;
  ctx.save();
  ctx.translate(W / 2, H * 0.46);
  ctx.scale(zoom, zoom);
  ctx.translate(-W / 2, -H * 0.46);
  if (img) drawCover(ctx, img, 1.18, 0.5, 0.45);
  ctx.restore();
  vignette(ctx, 0.5);
  drawTopBand(ctx);
  drawCaption(ctx, shot, f);
}

function drawPunch(ctx: Ctx, shot: Shot, f: number) {
  // paparazzi triple flash: three hard cuts, tightening, each on a closer crop
  const local = f - shot.startFrame;
  const n = shot.frames;
  const cuts = [0, Math.round(n * 0.3), Math.round(n * 0.62)];
  const lowRes = (images[shot.imageIndex]?.width ?? 0) < 1200;
  const crops = lowRes ? [1.0, 1.18, 1.38] : [1.0, 1.55, 2.6];
  let idx = 0;
  for (let i = 0; i < cuts.length; i++) if (local >= cuts[i]) idx = i;
  const img = images[shot.imageIndex] ?? images[0];
  if (img) {
    const zoom = crops[idx];
    ctx.save();
    ctx.translate(W / 2, H * 0.44);
    ctx.scale(zoom, zoom);
    ctx.translate(-W / 2, -H * 0.44);
    drawCover(ctx, img, 1.05, 0.5, 0.42);
    ctx.restore();
  }
  vignette(ctx, 0.45);
  // white flash decaying over 4 frames on each cut
  for (const c of cuts) {
    const dt = local - c;
    if (dt >= 0 && dt < 4) {
      ctx.fillStyle = `rgba(255,252,246,${0.92 * (1 - dt / 4)})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
  // shutter settle: 1.03 -> 1 and -16px drift on each cut
  const lastCut = cuts[idx];
  const st = clamp((local - lastCut) / 6);
  if (st < 1) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.translate(0, -16 * (1 - outCubic(st)));
    const s = 1 + 0.03 * (1 - outCubic(st));
    ctx.translate(W / 2, H / 2);
    ctx.scale(s, s);
    ctx.translate(-W / 2, -H / 2);
    ctx.restore();
  }
  drawCaption(ctx, shot, f);
}

function drawCaption(ctx: Ctx, shot: Shot, f: number) {
  for (const t of shot.text) {
    if (t.role !== 'caption') continue;
    const local = f - t.startFrame;
    if (local < 0 || local > t.frames) continue;
    const p = clamp(local / 8);
    const size = 52;
    const opts: TextOpts = { font: `600 ${size}px Cairo`, size, color: plan.palette.cream, direction: 'rtl' };
    setFont(ctx, opts);
    const lines = wrapLines(ctx, t.text, W * 0.82);
    const y = H - 190 - (lines.length - 1) * size * 1.3;
    ctx.save();
    ctx.globalAlpha = p;
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 18;
    scrim(ctx, 0.55, 'bottom');
    for (let i = 0; i < lines.length; i++) {
      const words = lines[i].split(/\s+/).length;
      const base = i * words;
      drawWords(ctx, lines[i], W / 2, y + i * size * 1.3, (k) => clamp((local - 6 - (base + k) * 3) / 5), 600, opts);
    }
    ctx.restore();
  }
}

function drawPrice(ctx: Ctx, shot: Shot, f: number) {
  drawImageLayer(ctx, shot, f);
  ctx.fillStyle = 'rgba(8,8,10,0.62)';
  ctx.fillRect(0, 0, W, H);
  const local = f - shot.startFrame;
  const priceText = shot.text.find((t) => t.role === 'price');
  const nameText = shot.text.find((t) => t.role === 'name');
  if (nameText) {
    const opts: TextOpts = { font: `600 58px Cairo`, size: 58, color: 'rgba(243,237,228,0.86)', direction: 'rtl' };
    setFont(ctx, opts);
    const p = clamp((local - 2) / 8);
    ctx.save();
    ctx.globalAlpha = p;
    const lines = wrapLines(ctx, nameText.text, W * 0.8);
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], W / 2, H * 0.4 - (lines.length - 1 - i) * 68);
    ctx.restore();
  }
  if (priceText) {
    const p = clamp((local - 4) / 10);
    const v = plan.product.priceValue;
    let shown = priceText.text;
    if (v && shot.params.countUp) {
      const k = outCubic(clamp((local - 4) / 14));
      shown = Math.round(v * k).toLocaleString('en-US') + (priceText.text.replace(/[\d.,٠-٩\s]/g, '').trim() ? ' ' + priceText.text.replace(/[\d.,٠-٩]/g, '').trim() : '');
    }
    const size = 148;
    const opts: TextOpts = { font: `900 ${size}px Cairo`, size, color: plan.palette.cream, direction: 'rtl' };
    setFont(ctx, opts);
    ctx.save();
    ctx.globalAlpha = p;
    const y = H * 0.5;
    ctx.fillText(shown, W / 2, y);
    const w = ctx.measureText(shown).width;
    // marker underline drawn left to right with a slight wobble
    const up = clamp((local - 12) / 14);
    if (up > 0) {
      ctx.strokeStyle = plan.palette.accent;
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const x0 = W / 2 - w / 2 - 18, x1 = x0 + (w + 36) * outCubic(up);
      for (let x = x0; x <= x1; x += 8) {
        const wob = Math.sin((x - x0) * 0.045) * 3.5;
        if (x === x0) ctx.moveTo(x, y + 34 + wob);
        else ctx.lineTo(x, y + 34 + wob);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawOutro(ctx: Ctx, shot: Shot, f: number) {
  const img = images[shot.imageIndex] ?? images[0];
  if (img) {
    const bg = cachedLayer('outro-' + (img.currentSrc || img.src), (c) => {
      const g = c.getContext('2d')!;
      g.filter = 'blur(40px) brightness(0.16) saturate(0.55)';
      const ir = img.width / img.height, fr = W / H;
      let dw: number, dh: number;
      if (ir > fr) { dh = H * 1.15; dw = dh * ir; } else { dw = W * 1.15; dh = dw / ir; }
      g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    });
    ctx.drawImage(bg, 0, 0);
  }
  ctx.fillStyle = 'rgba(8,8,10,0.66)';
  ctx.fillRect(0, 0, W, H);
  vignette(ctx, 0.5);
  const local = f - shot.startFrame;
  const n = shot.frames;
  const nameT = shot.text.find((t) => t.role === 'name');
  const priceT = shot.text.find((t) => t.role === 'price');
  const ctaT = shot.text.find((t) => t.role === 'cta');

  // lockup: name arrives large, settles into place while a rule draws
  if (nameT) {
    const p = clamp((local - 2) / 16);
    const settle = inOutCubic(clamp((local - 14) / 22));
    const fit = fitBlock(ctx, nameT.text, W * 0.86, 152, 76, 2, 'Alexandria', 800);
    const size = lerp(fit.size, fit.size * 0.84, settle);
    const opts: TextOpts = { font: `800 ${Math.round(size)}px Alexandria`, size, color: plan.palette.cream, direction: 'rtl' };
    setFont(ctx, opts, 800);
    const lines = fit.lines;
    ctx.save();
    ctx.globalAlpha = clamp(p * 1.2);
    const y = H * 0.45 - (lines.length - 1) * size * 0.6;
    for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], W / 2, y + i * size * 1.12 - (1 - p) * 26);
    ctx.restore();
    const rule = clamp((local - 24) / 18);
    if (rule > 0) {
      setFont(ctx, opts, 800);
      const box = inkBox(ctx, lines[lines.length - 1], W / 2);
      const rw = box.width * outCubic(rule);
      ctx.strokeStyle = plan.palette.accent;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(box.center - rw / 2, H * 0.45 + (lines.length - 1) * size * 1.12 + 58);
      ctx.lineTo(box.center + rw / 2, H * 0.45 + (lines.length - 1) * size * 1.12 + 58);
      ctx.stroke();
    }
  }
  if (priceT) {
    const p = clamp((local - 20) / 12);
    const opts: TextOpts = { font: `700 76px Cairo`, size: 76, color: plan.palette.accent2, direction: 'rtl' };
    setFont(ctx, opts);
    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillText(priceT.text, W / 2, H * 0.46 + 168);
    ctx.restore();
  }
  if (ctaT) {
    const p = clamp((local - 26) / 12);
    // The CTA is the money line: pick the largest size that still wraps to two
    // lines, capped at 75% of the title, instead of shrinking until it fits one.
    const cap = Math.round((nameT ? fitBlock(ctx, nameT.text, W * 0.86, 152, 76, 2, 'Alexandria', 800).size : 152) * 0.75);
    const fit = fitBlock(ctx, ctaT.text, W * 0.88, cap, 44, 2, 'Cairo', 700);
    const opts: TextOpts = { font: `700 ${Math.round(fit.size)}px Cairo`, size: fit.size, color: '#FFFFFF', direction: 'rtl' };
    setFont(ctx, opts, 700);
    ctx.save();
    ctx.globalAlpha = p;
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 16;
    const n = fit.lines.length;
    const y0 = H * 0.78 - ((n - 1) * fit.size * 1.3) / 2;
    for (let i = 0; i < n; i++) ctx.fillText(fit.lines[i], W / 2, y0 + i * fit.size * 1.3);
    ctx.restore();
  }
}

// ---------- transitions ----------
function transition(ctx: Ctx, shot: Shot, prev: Shot | undefined, f: number) {
  const local = f - shot.startFrame;
  const dur = shot.transitionIn === 'flash' ? 5 : shot.transitionIn === 'whip' ? 9 : shot.transitionIn === 'wipe' ? 12 : shot.transitionIn === 'push' ? 12 : shot.transitionIn === 'dissolve' ? 7 : 0;
  if (!prev || dur === 0 || local >= dur) return;
  const t = clamp(local / dur);
  const prevFrame = prev.startFrame + prev.frames - 1;
  switch (shot.transitionIn) {
    case 'flash': {
      ctx.fillStyle = `rgba(255,252,246,${0.9 * (1 - t)})`;
      ctx.fillRect(0, 0, W, H);
      break;
    }
    case 'whip': {
      const shift = (1 - outCubic(t)) * W * 1.05;
      ctx.save();
      ctx.globalAlpha = 1;
      ctx.filter = `blur(${(1 - t) * 14}px)`;
      ctx.translate(shift, 0);
      drawShotBody(ctx, prev, prevFrame, true);
      ctx.restore();
      ctx.save();
      ctx.filter = `blur(${(1 - t) * 8}px)`;
      ctx.translate(-shift * 0.35, 0);
      drawShotBody(ctx, shot, f, true);
      ctx.restore();
      break;
    }
    case 'wipe': {
      ctx.save();
      drawShotBody(ctx, prev, prevFrame, true);
      ctx.beginPath();
      const edge = W * outCubic(t);
      ctx.rect(0, 0, edge, H);
      ctx.clip();
      drawShotBody(ctx, shot, f, true);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,250,240,0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(edge, 0);
      ctx.lineTo(edge, H);
      ctx.stroke();
      break;
    }
    case 'push': {
      ctx.save();
      ctx.translate(0, -H * 0.35 * outCubic(t));
      drawShotBody(ctx, prev, prevFrame, true);
      ctx.restore();
      ctx.save();
      ctx.translate(0, H * (1 - outCubic(t)));
      drawShotBody(ctx, shot, f, true);
      ctx.restore();
      break;
    }
    case 'dissolve': {
      ctx.save();
      ctx.globalAlpha = 1 - t;
      drawShotBody(ctx, prev, prevFrame, true);
      ctx.restore();
      break;
    }
  }
}

function drawShotBody(ctx: Ctx, shot: Shot, f: number, bare = false) {
  switch (shot.kind) {
    case 'hook': drawHook(ctx, shot, f); break;
    case 'product': drawProduct(ctx, shot, f); break;
    case 'detail': drawDetail(ctx, shot, f); break;
    case 'punch': drawPunch(ctx, shot, f); break;
    case 'price': drawPrice(ctx, shot, f); break;
    case 'outro': drawOutro(ctx, shot, f); break;
  }
}

// ---------- public ----------
export function renderFrame(ctx: Ctx, frame: number, scale = 1) {
  if (!plan) return;
  if (!grainTiles.length) makeGrain();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineWidth = 1;
  ctx.direction = 'ltr';
  (ctx as any).letterSpacing = '0px';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = plan.palette.bg;
  ctx.fillRect(0, 0, W, H);
  const idx = plan.shots.findIndex((s) => frame >= s.startFrame && frame < s.startFrame + s.frames);
  const shot = plan.shots[Math.max(0, idx)];
  const prev = idx > 0 ? plan.shots[idx - 1] : undefined;
  drawShotBody(ctx, shot, frame);
  transition(ctx, shot, prev, frame);
  grain(ctx, frame);
}

export function planSummary(p: Plan) {
  return { frames: p.totalFrames, duration: p.durationSec, shots: p.shots.length, bpm: p.music.bpm };
}
