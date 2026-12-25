// Music analysis: decode with ffmpeg, onset envelope by spectral flux, tempo by
// autocorrelation, beat grid by phase search + least squares fit, drum classes by
// band energy. Follows references/music-beat-sync.md from video-shotcraft:
// never trust the tempo scalar, fit the grid to the whole beat sequence.

import { spawn } from 'node:child_process';
import type { Beat, MusicAnalysis } from '../../shared/types';

const SR = 22050;
const WIN = 1024;
const HOP = 512;

export function decodePcm(ffmpeg: string, file: string, sr = SR): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-'];
    const p = spawn(ffmpeg, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let err = '';
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    p.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg decode failed (${code}): ${err.slice(0, 400)}`));
      const buf = Buffer.concat(chunks);
      const n = Math.floor(buf.length / 4);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = buf.readFloatLE(i * 4);
      resolve(out);
    });
  });
}

// ---------- FFT ----------
class Fft {
  private n: number;
  private rev: Uint32Array;
  private cos: Float32Array;
  private sin: Float32Array;
  constructor(n: number) {
    this.n = n;
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n) | 0;
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float32Array(n / 2);
    this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
  }
  /** In-place complex FFT. re/im length n. */
  transform(re: Float32Array, im: Float32Array) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const c = this.cos[k], s = this.sin[k];
          const ar = re[i + j + half], ai = im[i + j + half];
          const tr = ar * c - ai * s;
          const ti = ar * s + ai * c;
          re[i + j + half] = re[i + j] - tr;
          im[i + j + half] = im[i + j] - ti;
          re[i + j] += tr;
          im[i + j] += ti;
        }
      }
    }
  }
}

const hann = (() => {
  const w = new Float32Array(WIN);
  for (let i = 0; i < WIN; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WIN - 1));
  return w;
})();

function bandBins(lo: number, hi: number, sr: number) {
  const per = sr / WIN;
  return [Math.max(1, Math.floor(lo / per)), Math.min(WIN / 2 - 1, Math.ceil(hi / per))];
}

function percentile(arr: Float32Array | number[], p: number): number {
  const a = Array.from(arr as ArrayLike<number>).slice().sort((x, y) => x - y);
  if (!a.length) return 0;
  const idx = Math.min(a.length - 1, Math.max(0, Math.round((p / 100) * (a.length - 1))));
  return a[idx];
}

export async function analyzeMusic(ffmpeg: string, file: string, opts?: { fallbackBpm?: number; durationSec?: number }): Promise<MusicAnalysis> {
  let pcm: Float32Array;
  try {
    pcm = await decodePcm(ffmpeg, file);
  } catch {
    pcm = new Float32Array(0);
  }
  const generated = pcm.length === 0;
  if (generated) {
    // No decodable audio: build a synthetic grid so the reel still cuts on a pulse.
    const bpm = opts?.fallbackBpm ?? 120;
    const duration = opts?.durationSec ?? 15;
    return synthGrid(file, bpm, duration, true);
  }
  const dur = pcm.length / SR;
  const frames = Math.max(1, Math.floor((pcm.length - WIN) / HOP));
  const fft = new Fft(WIN);
  const re = new Float32Array(WIN);
  const im = new Float32Array(WIN);
  const [kLo, kHi] = bandBins(40, 160, SR);
  const [sLo, sHi] = bandBins(150, 500, SR);
  const [s2Lo, s2Hi] = bandBins(1200, 3000, SR);
  const [hLo, hHi] = bandBins(6000, 11000, SR);

  const flux = new Float32Array(frames);
  const kick = new Float32Array(frames);
  const snare = new Float32Array(frames);
  const hat = new Float32Array(frames);
  const rms = new Float32Array(frames);
  let prev = new Float32Array(WIN / 2);

  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < WIN; i++) {
      re[i] = (pcm[off + i] || 0) * hann[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    const mag = new Float32Array(WIN / 2);
    for (let k = 0; k < WIN / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
    let fl = 0;
    for (let k = 1; k < WIN / 2; k++) {
      const d = mag[k] - prev[k];
      if (d > 0) fl += d * (k < 200 ? 1.6 : 1); // weight low end, kick drives the pulse
    }
    flux[f] = fl;
    let ek = 0, es = 0, es2 = 0, eh = 0, er = 0;
    for (let k = kLo; k <= kHi; k++) ek += mag[k];
    for (let k = sLo; k <= sHi; k++) es += mag[k];
    for (let k = s2Lo; k <= s2Hi; k++) es2 += mag[k];
    for (let k = hLo; k <= hHi; k++) eh += mag[k];
    for (let k = 0; k < WIN / 2; k++) er += mag[k] * mag[k];
    kick[f] = ek; snare[f] = es + es2; hat[f] = eh; rms[f] = Math.sqrt(er);
    prev = mag;
  }

  const norm = (a: Float32Array) => {
    const hi = percentile(a, 98) || 1;
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = Math.min(1, a[i] / hi);
    return out;
  };
  const onset = norm(flux);
  const kE = norm(kick), sE = norm(snare), hE = norm(hat);
  const fps = SR / HOP;

  // ---------- tempo ----------
  const ac = autocorr(onset);
  const lagMin = Math.floor((60 / 190) * fps);
  const lagMax = Math.ceil((60 / 60) * fps);
  let best = { lag: lagMin, val: -1 };
  for (let lag = lagMin; lag <= lagMax; lag++) {
    const v = ac[lag] + 0.5 * (ac[lag * 2] || 0);
    if (v > best.val) best = { lag, val: v };
  }
  // parabolic refine
  const y0 = ac[best.lag - 1] ?? 0, y1 = ac[best.lag] ?? 0, y2 = ac[best.lag + 1] ?? 0;
  const denom = y0 - 2 * y1 + y2;
  const delta = Math.abs(denom) > 1e-9 ? (0.5 * (y0 - y2)) / denom : 0;
  let period = (best.lag + delta) / fps;

  // 2x / 0.5x disambiguation by kick coverage (beat-sync doc §1)
  const candidates = [period * 0.5, period, period * 2].filter((p) => p > 60 / 190 && p < 60 / 60);
  let chosen = { period, score: -1, phase: 0 };
  for (const p of candidates) {
    const g = bestPhase(onset, p, fps);
    const score = g.score * (1 - Math.min(0.35, Math.abs(p - 0.5) * 0.6));
    if (score > chosen.score) chosen = { period: p, score, phase: g.phase };
  }
  period = chosen.period;

  // least squares fit of the whole beat sequence (t_i = t0 + i*T)
  const beatsRaw: number[] = [];
  for (let t = chosen.phase; t < dur; t += period) {
    const peak = localPeak(onset, t, fps, 0.045);
    beatsRaw.push(peak ?? t);
  }
  const fit = leastSquares(beatsRaw, chosen.phase, period);
  period = fit.period;
  let t0 = fit.t0 % period;

  // ---------- beats ----------
  const beats: Beat[] = [];
  for (let i = 0, t = t0; t < dur - 0.02; i++, t = t0 + i * period) {
    const idx = Math.round(t * fps);
    const w = Math.round(0.05 * fps);
    const k = win(kE, idx, w), s = win(sE, idx, w), h = win(hE, idx, w);
    const strength = win(onset, idx, w);
    let kind: Beat['kind'] = 'none';
    if (k > s * 1.15 && k > 0.18) kind = 'kick';
    else if (s > k * 1.1 && s > 0.2) kind = 'snare';
    else if (h > 0.25) kind = 'hat';
    beats.push({ t, index: i, kind, strength });
  }
  // downbeat: shift grid so bar starts carry the most kick energy
  let shift = 0, bestDown = -1;
  for (let s = 0; s < 4; s++) {
    let sum = 0;
    for (let i = s; i < beats.length; i += 4) sum += beats[i].strength;
    if (sum > bestDown) { bestDown = sum; shift = s; }
  }
  if (shift) {
    t0 = t0 + shift * period;
    for (const b of beats) b.index -= shift;
    for (let i = beats.length - 1; i >= 0; i--) if (beats[i].index < 0) beats.splice(i, 1);
  }

  const bars = [];
  for (let i = 0; i < beats.length; i += 4) {
    const start = beats[i].t;
    const end = beats[Math.min(beats.length - 1, i + 4)].t;
    let e = 0, n = 0;
    for (let t = start; t < end; t += 0.05) { e += rms[Math.min(rms.length - 1, Math.round(t * fps))]; n++; }
    bars.push({ start, end, energy: n ? e / n : 0 });
  }

  const medBar = percentile(bars.map((b) => b.energy), 60) || 1;
  const sections = bars.map((b, i) => {
    const rel = b.energy / medBar;
    let label = 'steady';
    if (i === 0 && rel < 0.95) label = 'intro';
    if (rel > 1.18) label = 'drop';
    if (i >= bars.length - 2) label = 'outro';
    return { start: b.start, end: b.end, label, energy: b.energy };
  });

  const totalRms = Math.sqrt(pcm.reduce((a, v) => a + v * v, 0) / Math.max(1, pcm.length));
  return {
    file,
    durationSec: dur,
    bpm: 60 / period,
    period,
    t0,
    residualMs: fit.residualMs,
    beats,
    bars,
    sections,
    rms: totalRms,
    generated: false,
  };
}

function win(a: Float32Array, idx: number, w: number): number {
  let m = 0;
  for (let i = Math.max(0, idx - w); i <= Math.min(a.length - 1, idx + w); i++) m = Math.max(m, a[i]);
  return m;
}

function localPeak(a: Float32Array, t: number, fps: number, tol: number): number | null {
  const c = Math.round(t * fps);
  const w = Math.round(tol * fps);
  let bi = -1, bv = -1;
  for (let i = Math.max(0, c - w); i <= Math.min(a.length - 1, c + w); i++) {
    if (a[i] > bv) { bv = a[i]; bi = i; }
  }
  return bi >= 0 && bv > 0.05 ? bi / fps : null;
}

function bestPhase(onset: Float32Array, period: number, fps: number): { phase: number; score: number } {
  let best = { phase: 0, score: -1 };
  const steps = 200;
  for (let i = 0; i < steps; i++) {
    const phase = (i / steps) * period;
    let sum = 0, n = 0;
    for (let t = phase; t < onset.length / fps; t += period) {
      sum += win(onset, Math.round(t * fps), Math.round(0.04 * fps));
      n++;
    }
    const score = n ? sum / n : 0;
    if (score > best.score) best = { phase, score };
  }
  return best;
}

function leastSquares(beats: number[], fallbackT0: number, fallbackPeriod: number) {
  const n = beats.length;
  if (n < 4) return { period: fallbackPeriod, t0: fallbackT0, residualMs: 0 };
  let si = 0, st = 0, sii = 0, sit = 0;
  for (let i = 0; i < n; i++) { si += i; st += beats[i]; sii += i * i; sit += i * beats[i]; }
  const denom = n * sii - si * si;
  const T = denom !== 0 ? (n * sit - si * st) / denom : fallbackPeriod;
  const t0 = (st - T * si) / n;
  let maxRes = 0;
  for (let i = 0; i < n; i++) maxRes = Math.max(maxRes, Math.abs(beats[i] - (t0 + i * T)));
  return { period: T, t0, residualMs: maxRes * 1000 };
}

function autocorr(a: Float32Array): Float32Array {
  const n = Math.min(a.length, 22050); // ~1s of lag is enough for 60 BPM
  const out = new Float32Array(n);
  for (let lag = 0; lag < n; lag++) {
    let s = 0;
    for (let i = 0; i + lag < a.length && i < 22050; i++) s += a[i] * a[i + lag];
    out[lag] = s;
  }
  return out;
}

export function synthGrid(file: string, bpm: number, duration: number, generated: boolean): MusicAnalysis {
  const period = 60 / bpm;
  const beats: Beat[] = [];
  for (let i = 0, t = 0; t < duration; i++, t = i * period) {
    beats.push({ t, index: i, kind: i % 4 === 0 ? 'kick' : i % 2 === 0 ? 'snare' : 'hat', strength: i % 4 === 0 ? 0.9 : 0.5 });
  }
  const bars = [];
  for (let i = 0; i < beats.length; i += 4) bars.push({ start: beats[i].t, end: beats[Math.min(beats.length - 1, i + 4)].t, energy: 0.5 });
  return {
    file, durationSec: duration, bpm, period, t0: 0, residualMs: 0, beats, bars,
    sections: bars.map((b, i) => ({ start: b.start, end: b.end, label: i === 0 ? 'intro' : i >= bars.length - 2 ? 'outro' : 'drop', energy: 0.5 })),
    rms: 0.1, generated,
  };
}
