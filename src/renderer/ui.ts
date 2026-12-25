// Renderer UI: input, hooks, preview and the frame-by-frame render loop.

import type { ImageInfo, Plan, HookOption, RenderProgress } from '../shared/types';

declare const Painter: {
  setPlan: (p: Plan, imgs: HTMLImageElement[]) => void;
  loadFonts: (f: { family: string; weight: string; data: ArrayBuffer }[]) => Promise<void>;
  renderFrame: (ctx: CanvasRenderingContext2D, frame: number, scale?: number) => void;
};

interface FatApi {
  info: () => Promise<any>;
  pickImages: () => Promise<string[]>;
  pickFolder: () => Promise<string[]>;
  pickMusic: () => Promise<string[]>;
  pickOutput: () => Promise<string[]>;
  plan: (req: unknown) => Promise<{ plan: Plan; hooks: HookOption[]; bpm: number; residualMs: number }>;
  startRender: (req: unknown) => Promise<{ output: string }>;
  pushFrame: (buf: Uint8Array) => Promise<boolean>;
  finishRender: () => Promise<{ output: string; bytes: number }>;
  abortRender: () => Promise<boolean>;
  openPath: (p: string) => Promise<boolean>;
  showItem: (p: string) => Promise<boolean>;
  saveJson: (p: string, data: unknown) => Promise<boolean>;
  readBase64: (p: string) => Promise<string>;
  screenshot: (p: string) => Promise<boolean>;
  quit: () => Promise<boolean>;
  importFiles: (files: { name: string; bytes: ArrayBuffer }[]) => Promise<string[]>;
  fonts: () => Promise<{ family: string; weight: string; base64: string }[]>;
  settingsGet: () => Promise<Record<string, unknown>>;
  settingsSet: (patch: Record<string, unknown>) => Promise<Record<string, unknown>>;
  onProgress: (cb: (p: RenderProgress) => void) => void;
  onError: (cb: (p: string) => void) => void;
}
declare const fat: FatApi;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** Latin digits read as a different font next to Arabic text; use Arabic-Indic. */
const toArabicDigits = (n: number | string) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

const state = {
  paths: [] as string[],
  images: [] as ImageInfo[],
  music: '' as string,
  hookId: null as string | null,
  hooks: [] as HookOption[],
  plan: null as Plan | null,
  outDir: '',
  busy: false,
  info: null as any,
};

const FONT_FILES: { file: string; family: string; weight: string }[] = [
  { file: 'Alexandria[wght].ttf', family: 'Alexandria', weight: '100 900' },
  { file: 'Cairo[slnt,wght].ttf', family: 'Cairo', weight: '200 1000' },
  { file: 'Archivo[wdth,wght].ttf', family: 'Archivo', weight: '100 900' },
  { file: 'Inter[opsz,wght].ttf', family: 'Inter', weight: '100 900' },
  { file: 'BebasNeue-Regular.ttf', family: 'Bebas Neue', weight: '400' },
  { file: 'Tajawal-Bold.ttf', family: 'Tajawal', weight: '700' },
];

async function boot() {
  const info = await fat.info();
  state.info = info;
  const ctaEl = $('cta') as HTMLInputElement;
  if (ctaEl) {
    ctaEl.value = (info as any).cta || '';
    ctaEl.addEventListener('change', () => {
      fat.settingsSet({ cta: ctaEl.value.trim() }).catch(() => {});
    });
  }
  state.outDir = info.outputDir;
  $('version-pill').textContent = 'v' + info.version;
  $('engine-pill').textContent = info.ffmpeg.includes('/') || info.ffmpeg.includes('\\') ? 'ffmpeg ✓' : 'ffmpeg';
  $('outdir').textContent = state.outDir;

  const fonts = await fat.fonts();
  await Painter.loadFonts(fonts.map((f) => ({ family: f.family, weight: f.weight, data: b64ToBuf(f.base64) })));

  renderMusicChips();
  bindEvents();
  if (info.smoke) {
    await runSmoke(info.smokeInputs);
    return;
  }
  setStatus('جاهز');
}

function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

function setStatus(t: string) { $('status').textContent = t; }

function bindEvents() {
  $('btn-pick-images').addEventListener('click', async () => {
    const paths = await fat.pickImages();
    if (paths.length) await addPaths(paths);
  });
  $('btn-pick-folder').addEventListener('click', async () => {
    const paths = await fat.pickFolder();
    if (paths.length) await addPaths(paths);
  });
  $('btn-outdir').addEventListener('click', async () => {
    const p = await fat.pickOutput();
    if (p[0]) { state.outDir = p[0]; $('outdir').textContent = p[0]; }
  });
  const drop = $('drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('hot'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('hot'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    drop.classList.remove('hot');
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => /image\//.test(f.type));
    if (!files.length) return;
    setStatus('بستورد الصور…');
    const payload = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: await f.arrayBuffer() })));
    const paths = await fat.importFiles(payload);
    await addPaths(paths);
  });
  for (const id of ['name', 'price', 'currency', 'lang']) {
    $(id).addEventListener('input', () => scheduleReplan());
  }
  $('hook-custom').addEventListener('input', () => { state.hookId = null; scheduleReplan(); });
  $('btn-make').addEventListener('click', () => void makeVideo());
  $('btn-play').addEventListener('click', () => togglePreview());
  $('btn-open-video').addEventListener('click', () => fat.showItem(lastOutput));
  $('btn-open-folder').addEventListener('click', () => fat.openPath(state.outDir));
}

function renderMusicChips() {
  const el = $('music-chips');
  el.innerHTML = '';
  const tracks = [
    { id: '', label: 'بدون موسيقى' },
    { id: 'cat-walk.mp3', label: 'Cat Walk · 129' },
    { id: 'house-vibez.mp3', label: 'House Vibez · 123' },
    { id: 'tonight-hiphop.mp3', label: 'Tonight · 103' },
    { id: 'custom', label: 'من جهازك…' },
  ];
  for (const t of tracks) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.music === t.id ? ' on' : '');
    b.textContent = t.label;
    b.dataset.id = t.id;
    b.addEventListener('click', async () => {
      if (t.id === 'custom') {
        const p = await fat.pickMusic();
        if (!p[0]) return;
        state.music = p[0];
        $('music-hint').textContent = p[0].split(/[\\/]/).pop() || 'ملف';
      } else {
        state.music = t.id;
        $('music-hint').textContent = t.id ? 'من المكتبة المدمجة' : 'إيقاع داخلي';
      }
      for (const c of Array.from(el.children)) c.classList.toggle('on', (c as HTMLElement).dataset.id === (t.id === 'custom' ? 'custom' : state.music));
      scheduleReplan();
    });
    el.appendChild(b);
  }
}

function musicPath(): string {
  if (!state.music) return '';
  if (state.music.includes('/') || state.music.includes('\\')) return state.music;
  return state.info.assetsDir + '/bgm/' + state.music;
}

// ---------------- images ----------------
async function addPaths(paths: string[]) {
  state.paths = [...new Set([...state.paths, ...paths])];
  await analyze();
}

function imgUrl(p: string) {
  return `fatfile://local/?p=${encodeURIComponent(p)}`;
}

function loadImage(p: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('cannot load ' + p));
    img.src = imgUrl(p);
  });
}

async function analyzeOne(p: string): Promise<ImageInfo> {
  const img = await loadImage(p);
  const cw = 192, ch = Math.max(1, Math.round((img.height / img.width) * cw));
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, cw, ch);
  const data = g.getImageData(0, 0, cw, ch).data;
  const gray = new Float32Array(cw * ch);
  let sum = 0, sum2 = 0;
  let rs = 0, gs = 0, bs = 0, ws = 0;
  let p4 = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], gg = data[i + 1], b = data[i + 2];
    const y = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    gray[p4++] = y;
    sum += y; sum2 += y * y;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    const sat = mx === 0 ? 0 : (mx - mn) / mx;
    const w = 0.25 + sat * 1.6;
    rs += r * w; gs += gg * w; bs += b * w; ws += w;
  }
  const n = cw * ch;
  const mean = sum / n;
  const contrast = Math.sqrt(Math.max(0, sum2 / n - mean * mean)) / 255;
  // laplacian variance
  let lapSum = 0, lapSum2 = 0, lapN = 0;
  let edgeX = 0, edgeY = 0, edgeW = 0;
  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      const i = y * cw + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - cw] - gray[i + cw];
      lapSum += lap; lapSum2 += lap * lap; lapN++;
      const gx = Math.abs(gray[i + 1] - gray[i - 1]);
      const gy = Math.abs(gray[i + cw] - gray[i - cw]);
      const mag = gx + gy;
      if (mag > 24) { edgeX += x * mag; edgeY += y * mag; edgeW += mag; }
    }
  }
  const lapVar = Math.max(0, lapSum2 / Math.max(1, lapN) - Math.pow(lapSum / Math.max(1, lapN), 2));
  const sharpness = Math.min(1, lapVar / 900);
  const subject = Math.min(1, edgeW / (n * 40));
  const focus = edgeW > 0 ? { x: edgeX / edgeW / cw, y: edgeY / edgeW / ch } : { x: 0.5, y: 0.45 };
  const ar = img.width / img.height;
  const portrait = ar < 0.85;
  const score = 0.45 * sharpness + 0.25 * Math.min(1, contrast * 1.6) + 0.15 * subject + 0.15 * (portrait ? 1 : 0.55);
  return {
    path: p, name: p.split(/[\\/]/).pop() || p,
    width: img.width, height: img.height,
    sharpness, brightness: mean / 255, contrast, subject,
    dominant: [Math.round(rs / ws), Math.round(gs / ws), Math.round(bs / ws)],
    focus, portrait, score,
  };
}

async function analyze() {
  if (!state.paths.length) { state.images = []; renderThumbs(); return; }
  setStatus('بحلّل الصور…');
  const out: ImageInfo[] = [];
  for (const p of state.paths) {
    try { out.push(await analyzeOne(p)); } catch { /* skip unreadable */ }
  }
  state.images = out;
  renderThumbs();
  await replan();
}

function renderThumbs() {
  const el = $('thumbs');
  el.innerHTML = '';
  $('img-count').textContent = `${toArabicDigits(state.images.length)} صورة`;
  state.images.forEach((im, i) => {
    const d = document.createElement('div');
    d.className = 'thumb';
    const img = document.createElement('img');
    img.src = imgUrl(im.path);
    d.appendChild(img);
    if (i === 0) {
      const b = document.createElement('span');
      b.className = 'badge'; b.textContent = 'الأساسية';
      d.appendChild(b);
    }
    const x = document.createElement('button');
    x.className = 'x'; x.textContent = '×';
    x.addEventListener('click', () => {
      state.paths = state.paths.filter((p) => p !== im.path);
      state.images = state.images.filter((p) => p.path !== im.path);
      renderThumbs();
      void replan();
    });
    d.appendChild(x);
    el.appendChild(d);
  });
}

// ---------------- plan ----------------
let replanTimer: number | null = null;
function scheduleReplan() {
  if (replanTimer) window.clearTimeout(replanTimer);
  replanTimer = window.setTimeout(() => void replan(), 350);
}

async function replan() {
  const name = ($('name') as HTMLInputElement).value.trim();
  if (!state.images.length || !name) {
    $('plan-hint').textContent = state.images.length ? 'اكتب اسم المنتج' : 'لسه مفيش صور';
    return;
  }
  const req = {
    images: state.images,
    name,
    price: ($('price') as HTMLInputElement).value.trim(),
    currency: ($('currency') as HTMLSelectElement).value,
    language: ($('lang') as HTMLSelectElement).value as 'ar' | 'en',
    music: musicPath(),
    hookId: state.hookId,
    coverTop: (state.info as any).coverTop || '',
    cta: (($('cta') as HTMLInputElement)?.value || '').trim(),
  };
  try {
    const res = await fat.plan(req);
    state.plan = res.plan;
    state.hooks = res.hooks;
    renderHooks();
    $('plan-hint').textContent = `${res.plan.durationSec.toFixed(1)} ث · ${res.bpm.toFixed(1)} BPM · ${res.plan.shots.length} لقطة`;
    await prepareImages(res.plan);
    drawPreviewFrame(0);
    $('preview-empty').hidden = true;
    $('result').hidden = true;
  } catch (err) {
    setStatus('خطأ في التخطيط: ' + String(err).slice(0, 160));
  }
}

function renderHooks() {
  const el = $('hooks');
  el.innerHTML = '';
  state.hooks.forEach((h, i) => {
    const d = document.createElement('div');
    d.className = 'hook' + (i === 0 && !state.hookId ? ' on' : state.hookId === h.id ? ' on' : '');
    d.innerHTML = `
      <div class="hook-top"><span class="hook-text"></span><span class="score"></span></div>
      <div class="hook-meta"></div>
      <div class="scorebar"><i style="width:${h.score}%"></i></div>`;
    (d.querySelector('.hook-text') as HTMLElement).textContent = h.onScreen;
    (d.querySelector('.score') as HTMLElement).textContent = h.score + '/100';
    (d.querySelector('.hook-meta') as HTMLElement).textContent = h.formulaName + ' · ' + h.reason;
    d.addEventListener('click', () => {
      state.hookId = h.id;
      ($('hook-custom') as HTMLInputElement).value = '';
      renderHooks();
      void replan();
    });
    el.appendChild(d);
  });
  if ($('hook-custom') && (state.hookId === null) && state.hooks[0]) {
    // keep first hook selected visually
  }
}

// ---------------- preview ----------------
let previewTimer = 0;
let previewPlaying = false;
let cachedImages: HTMLImageElement[] = [];

async function prepareImages(plan: Plan) {
  cachedImages = await Promise.all(plan.images.map((im) => loadImage(im.path).catch(() => null as any)));
  cachedImages = cachedImages.map((im, i) => {
    if (!im) return im;
    im.dataset.fx = String(plan.images[i].focus.x);
    im.dataset.fy = String(plan.images[i].focus.y);
    return im;
  });
  Painter.setPlan(plan, cachedImages);
}

function drawPreviewFrame(frame: number) {
  if (!state.plan) return;
  const c = $('preview') as HTMLCanvasElement;
  const ctx = c.getContext('2d')!;
  Painter.renderFrame(ctx, frame, c.width / 1080);
}

function togglePreview() {
  if (!state.plan) return;
  previewPlaying = !previewPlaying;
  $('btn-play').textContent = previewPlaying ? 'وقّف المعاينة' : 'شغّل المعاينة';
  if (!previewPlaying) { window.clearInterval(previewTimer); return; }
  const start = performance.now();
  const total = state.plan.totalFrames;
  previewTimer = window.setInterval(() => {
    if (!state.plan) return;
    const f = Math.floor(((performance.now() - start) / 1000) * state.plan.fps) % total;
    drawPreviewFrame(f);
  }, 33);
}

// ---------------- render ----------------
let lastOutput = '';

async function makeVideo() {
  if (state.busy) return;
  if (!state.plan) { setStatus('محتاج صور واسم المنتج الأول'); return; }
  if (previewPlaying) togglePreview();
  state.busy = true;
  $('btn-make').setAttribute('disabled', 'true');
  $('result').hidden = true;
  const plan = state.plan;
  try {
    setStatus('بجهّز الرندر…');
    const { output } = await fat.startRender({ plan, music: musicPath(), outDir: state.outDir, name: plan.product.name });
    lastOutput = output;
    const canvas = document.createElement('canvas');
    canvas.width = plan.width; canvas.height = plan.height;
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const t0 = performance.now();
    const maxF = Number((state.info as any).maxFrames || 0) || plan.totalFrames;
    for (let f = 0; f < Math.min(plan.totalFrames, maxF); f++) {
      const tA = performance.now();
      Painter.renderFrame(ctx, f);
      const tB = performance.now();
      const frameData = ctx.getImageData(0, 0, plan.width, plan.height);
      const buf = new Uint8Array(frameData.data.buffer);
      if (f < 30) console.log('timing', f, 'draw', (tB - tA).toFixed(0), 'read', (performance.now() - tB).toFixed(0));
      await fat.pushFrame(buf);
      if (f % 4 === 0) {
        const pct = (f / plan.totalFrames) * 100;
        ($('bar') as HTMLElement).style.width = pct.toFixed(1) + '%';
        const fps = (f + 1) / ((performance.now() - t0) / 1000);
        setStatus(`برسم ${f + 1}/${plan.totalFrames} · ${fps.toFixed(1)} فريم/ث`);
        console.log('frame', f + 1, plan.totalFrames, fps.toFixed(1));
        drawPreviewFrame(f);
      }
    }
    setStatus('بجمّع الصوت والصورة…');
    const res = await fat.finishRender();
    ($('bar') as HTMLElement).style.width = '100%';
    lastOutput = res.output;
    setStatus(`تم · ${(res.bytes / 1024 / 1024).toFixed(1)} ميجا · ${(plan.durationSec).toFixed(1)} ثانية`);
    $('result').hidden = false;
    if (state.info?.smoke) {
      await fat.saveJson(res.output.replace(/\.mp4$/, '.plan.json'), { plan, hooks: state.hooks });
    }
    if (!state.info?.smoke) await fat.showItem(res.output);
  } catch (err) {
    setStatus('فشل الرندر: ' + String(err).slice(0, 200));
    await fat.abortRender().catch(() => {});
  } finally {
    state.busy = false;
    $('btn-make').removeAttribute('disabled');
  }
}

// ---------------- smoke ----------------
async function runSmoke(inputs: any) {
  const shots = inputs.shotsDir || '/tmp/fat-shots';
  try {
    state.paths = inputs.images;
    await analyze();
    ($('name') as HTMLInputElement).value = inputs.name;
    ($('price') as HTMLInputElement).value = inputs.price;
    if (inputs.music) state.music = inputs.music;
    renderMusicChips();
    if (inputs.out) state.outDir = inputs.out;
    await replan();
    await new Promise((r) => setTimeout(r, 400));
    await fat.screenshot(shots + '/ui-01-ready.png');
    drawPreviewFrame(Math.round((state.plan!.totalFrames ?? 0) * 0.15));
    await fat.screenshot(shots + '/ui-02-hooks.png');
    await makeVideo();
    await new Promise((r) => setTimeout(r, 300));
    await fat.screenshot(shots + '/ui-03-done.png');
  } catch (err) {
    console.error('smoke failed', err);
    setStatus('smoke: ' + String(err));
    await fat.screenshot(shots + '/ui-99-error.png').catch(() => {});
  }
  await fat.quit();
}

void boot();
