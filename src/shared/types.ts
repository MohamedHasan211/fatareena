// Shared types between the main process, the renderer UI and the frame painter.

export interface ImageInfo {
  path: string;
  name: string;
  width: number;
  height: number;
  /** 0..1, higher = sharper. Laplacian variance normalised. */
  sharpness: number;
  /** 0..1 mean luminance. */
  brightness: number;
  /** 0..1 contrast (std-dev). */
  contrast: number;
  /** Dominant colour as [r,g,b]. */
  dominant: [number, number, number];
  /** 0..1 how much of the frame the subject occupies (edge density based). */
  subject: number;
  /** Focus point (0..1) used for cover-fit crops. */
  focus: { x: number; y: number };
  /** True when the picture is portrait enough to fill 9:16 without heavy cropping. */
  portrait: boolean;
  /** Ordering score chosen by the engine. */
  score: number;
}

export interface Beat {
  t: number;
  index: number;
  kind: 'kick' | 'snare' | 'hat' | 'none';
  strength: number;
}

export interface MusicAnalysis {
  file: string;
  durationSec: number;
  bpm: number;
  period: number;
  t0: number;
  residualMs: number;
  beats: Beat[];
  bars: { start: number; end: number; energy: number }[];
  sections: { start: number; end: number; label: string; energy: number }[];
  /** Loudness of the decoded signal, used to set the music bed level. */
  rms: number;
  generated: boolean;
}

export interface HookOption {
  id: string;
  formula: string;
  formulaName: string;
  spoken: string;
  onScreen: string;
  caption: string;
  score: number;
  checks: { name: string; value: number; note: string }[];
  reason: string;
}

export interface Shot {
  id: string;
  kind: 'hook' | 'product' | 'detail' | 'punch' | 'price' | 'outro';
  card: string;
  startFrame: number;
  frames: number;
  startSec: number;
  endSec: number;
  imageIndex: number;
  transitionIn: 'cut' | 'flash' | 'whip' | 'wipe' | 'push' | 'dissolve';
  text: ShotText[];
  params: Record<string, number | string | boolean>;
}

export interface ShotText {
  role: 'hook' | 'caption' | 'name' | 'price' | 'cta' | 'kicker';
  text: string;
  startFrame: number;
  frames: number;
  align: 'center' | 'start' | 'end';
  anchor: 'top' | 'middle' | 'bottom' | 'price';
}

export interface Plan {
  version: number;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  durationSec: number;
  language: 'ar' | 'en';
  product: { name: string; price: string; currency: string; priceValue: number | null };
  palette: { bg: string; ink: string; cream: string; accent: string; accent2: string };
  images: ImageInfo[];
  music: MusicAnalysis;
  hook: HookOption;
  shots: Shot[];
  captionLine: string;
  /** Text for a top band that covers burned-in foreign text from the source clip. */
  coverTop?: string;
  audio: { musicVolume: number; fadeIn: number; fadeOut: number };
  createdAt: string;
}

export interface BuildRequest {
  images: string[];
  name: string;
  price: string;
  currency: string;
  music: string | null;
  hookId: string | null;
  language: 'ar' | 'en';
  /** Outro comment prompt. Empty means the built-in default. */
  cta?: string;
}

export interface RenderProgress {
  phase: 'analyze' | 'plan' | 'render' | 'encode' | 'done' | 'error';
  frame?: number;
  total?: number;
  message?: string;
  output?: string;
}
