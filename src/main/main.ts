// Fatareena main process: window, dialogs, engine calls, ffmpeg pipe.

import { app, BrowserWindow, ipcMain, dialog, protocol, net, shell } from 'electron';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { analyzeMusic, synthGrid } from './engine/audio';
import { buildPlan, parsePrice, DEFAULT_CTA_AR } from './engine/plan';
import { buildHooks, inferCategory } from './engine/hooks';
import type { ImageInfo, Plan, BuildRequest } from '../shared/types';

const isSmoke = process.argv.includes('--smoke');
const isDev = !app.isPackaged;

protocol.registerSchemesAsPrivileged([
  { scheme: 'fatfile', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
]);

let win: BrowserWindow | null = null;
let ffmpegProc: ChildProcessWithoutNullStreams | null = null;
let outputPath = '';

function resourcesRoot(): string {
  return app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', '..');
}

function findFfmpeg(): string {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const candidates = [
    process.env.FATAREENA_FFMPEG,
    path.join(resourcesRoot(), 'bin', exe),
    path.join(resourcesRoot(), 'assets', 'bin', exe),
    path.join(__dirname, '..', '..', 'assets', 'bin', exe),
    isDev ? '/opt/instinct/media/bin/ffmpeg' : undefined,
  ].filter(Boolean) as string[];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return exe; // PATH
}

function userDataFile(name: string) {
  const dir = path.join(app.getPath('userData'));
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

function defaultOutputDir(): string {
  const docs = app.getPath('videos') || app.getPath('home');
  const dir = path.join(docs, 'Fatareena');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readSettings(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(userDataFile('settings.json'), 'utf8'));
  } catch {
    return {};
  }
}

function writeSettings(patch: Record<string, unknown>) {
  const next = { ...readSettings(), ...patch };
  fs.writeFileSync(userDataFile('settings.json'), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function ctaDefault(): string {
  return process.env.FATAREENA_CTA || (readSettings().cta as string) || DEFAULT_CTA_AR;
}

function send(channel: string, payload: unknown) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

async function createWindow(show = true) {
  win = new BrowserWindow({
    width: 1180,
    height: 860,
    minWidth: 980,
    minHeight: 720,
    show,
    backgroundColor: '#0B0B0C',
    title: 'فاترينة',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: false,
      backgroundThrottling: false,
    },
  });
  win.setMenuBarVisibility(false);
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  return win;
}

app.whenReady().then(async () => {
  protocol.handle('fatfile', async (req) => {
    const u = new URL(req.url);
    const p = decodeURIComponent(u.searchParams.get('p') || '');
    try {
      return await net.fetch(pathToFileURL(p).toString());
    } catch (e) {
      return new Response('not found', { status: 404 });
    }
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    ffmpeg: findFfmpeg(),
    assetsDir: path.join(resourcesRoot(), 'assets'),
    outputDir: defaultOutputDir(),
    smoke: isSmoke,
    coverTop: process.env.FATAREENA_COVER_TOP || '',
    cta: ctaDefault(),
    maxFrames: Number(process.env.FATAREENA_MAXFRAMES || 0),
    smokeInputs: isSmoke
      ? {
          images: (process.env.FATAREENA_IMAGES || '').split(path.delimiter).filter(Boolean),
          music: process.env.FATAREENA_MUSIC || '',
          name: process.env.FATAREENA_NAME || '',
          price: process.env.FATAREENA_PRICE || '',
          out: process.env.FATAREENA_OUT || '',
          shotsDir: process.env.FATAREENA_SHOTS || '',
        }
      : null,
  }));

  ipcMain.handle('dialog:pickImages', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'اختار صور المنتج',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'صور', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'bmp'] }],
    });
    return r.canceled ? [] : r.filePaths;
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'اختار فولدر الصور', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return [];
    const dir = r.filePaths[0];
    const files = await fsp.readdir(dir);
    return files
      .filter((f) => /\.(jpe?g|png|webp|heic|bmp)$/i.test(f))
      .map((f) => path.join(dir, f))
      .sort();
  });

  ipcMain.handle('dialog:pickMusic', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'اختار موسيقى',
      properties: ['openFile'],
      filters: [{ name: 'صوت', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }],
    });
    return r.canceled ? [] : r.filePaths;
  });

  ipcMain.handle('dialog:pickOutput', async () => {
    const r = await dialog.showOpenDialog(win!, { title: 'فولدر المخرجات', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? [] : r.filePaths;
  });

  ipcMain.handle('engine:plan', async (_e, req: BuildRequest & { images: ImageInfo[]; outDir?: string }) => {
    const ffmpeg = findFfmpeg();
    const language = req.language || 'ar';
    const priceValue = parsePrice(req.price);
    const ctx = { name: req.name, price: req.price, priceValue, currency: req.currency || 'ج.م', category: inferCategory(req.name), language };
    const hooks = buildHooks(ctx, 3);

    let music;
    if (req.music) {
      try {
        music = await analyzeMusic(ffmpeg, req.music);
        if (music.beats.length < 8) music = synthGrid(req.music, 120, 15, true);
      } catch (err) {
        music = synthGrid(req.music, 120, 15, true);
      }
    } else {
      music = synthGrid('', 122, 15, true);
    }

    const plan = buildPlan({
      images: req.images,
      name: req.name,
      price: req.price,
      currency: req.currency || 'ج.م',
      language,
      hookId: req.hookId,
      music,
      coverTop: (req as any).coverTop,
      cta: (req as any).cta,
    });
    return { plan, hooks, bpm: music.bpm, residualMs: music.residualMs };
  });

  ipcMain.handle('render:start', async (_e, payload: { plan: Plan; music: string | null; outDir: string; name: string }) => {
    const ffmpeg = findFfmpeg();
    const outDir = payload.outDir || defaultOutputDir();
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safe = (payload.name || 'reel').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 40).trim() || 'reel';
    outputPath = path.join(outDir, `${safe}-${stamp}.mp4`);

    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${payload.plan.width}x${payload.plan.height}`, '-framerate', String(payload.plan.fps), '-i', '-'];
    const hasMusic = !!payload.music && fs.existsSync(payload.music);
    if (hasMusic) args.push('-i', payload.music as string);
    const dur = payload.plan.durationSec;
    const fadeOutStart = Math.max(0, dur - payload.plan.audio.fadeOut);
    const filters = [
      hasMusic ? `[1:a]afade=t=in:st=0:d=${payload.plan.audio.fadeIn},afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${payload.plan.audio.fadeOut},volume=${payload.plan.audio.musicVolume},loudnorm=I=-14:TP=-1.5:LRA=11[aout]` : null,
    ].filter(Boolean) as string[];
    args.push(
      '-map', '0:v:0',
      ...(hasMusic ? ['-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'] : []),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '17',
      '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.2',
      '-r', String(payload.plan.fps),
      '-movflags', '+faststart',
      ...(filters.length ? ['-filter_complex', filters.join(';')] : []),
      '-t', dur.toFixed(3),
      outputPath,
    );

    ffmpegProc = spawn(ffmpeg, args, { windowsHide: true });
    let stderr = '';
    ffmpegProc.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    ffmpegProc.on('error', (err) => send('render:error', String(err)));
    (ffmpegProc as any).__stderr = () => stderr;
    return { output: outputPath };
  });

  ipcMain.handle('render:frame', async (_e, buf: Uint8Array) => {
    if (!ffmpegProc || !ffmpegProc.stdin.writable) throw new Error('ffmpeg not running');
    const ok = ffmpegProc.stdin.write(Buffer.from(buf));
    if (!ok) await once(ffmpegProc.stdin, 'drain');
    return true;
  });

  ipcMain.handle('render:finish', async () => {
    if (!ffmpegProc) throw new Error('ffmpeg not running');
    const p = ffmpegProc;
    ffmpegProc = null;
    p.stdin.end();
    const [code] = (await once(p, 'close')) as [number];
    const stderr = (p as any).__stderr?.() ?? '';
    if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${stderr.slice(0, 600)}`);
    const stat = fs.existsSync(outputPath) ? fs.statSync(outputPath) : null;
    return { output: outputPath, bytes: stat?.size ?? 0 };
  });

  ipcMain.handle('render:abort', async () => {
    if (ffmpegProc) { ffmpegProc.kill('SIGKILL'); ffmpegProc = null; }
    return true;
  });

  ipcMain.handle('shell:openPath', async (_e, p: string) => { await shell.openPath(p); return true; });
  ipcMain.handle('shell:showItem', async (_e, p: string) => { shell.showItemInFolder(p); return true; });

  ipcMain.handle('fs:saveJson', async (_e, payload: { path: string; data: unknown }) => {
    await fsp.writeFile(payload.path, JSON.stringify(payload.data, null, 2), 'utf8');
    return true;
  });

  ipcMain.handle('fs:readFileBase64', async (_e, p: string) => {
    const b = await fsp.readFile(p);
    return b.toString('base64');
  });

  ipcMain.handle('settings:get', () => readSettings());
  ipcMain.handle('settings:set', (_e, patch: Record<string, unknown>) => writeSettings(patch || {}));

  ipcMain.handle('fonts:load', async () => {
    const dir = path.join(resourcesRoot(), 'assets', 'fonts');
    const map: [string, string, string][] = [
      ['Alexandria', 'Alexandria', '100 900'],
      ['Cairo', 'Cairo', '200 1000'],
      ['Archivo', 'Archivo', '100 900'],
      ['Inter', 'Inter', '100 900'],
      ['BebasNeue', 'Bebas Neue', '400'],
      ['Tajawal', 'Tajawal', '700'],
      ['IBMPlexSansArabic', 'IBM Plex Sans Arabic', '700'],
    ];
    const out: { family: string; weight: string; base64: string }[] = [];
    for (const [prefix, family, weight] of map) {
      const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.ttf')) : [];
      for (const f of files) {
        const b = await fsp.readFile(path.join(dir, f));
        out.push({ family, weight, base64: b.toString('base64') });
        break;
      }
    }
    return out;
  });

  ipcMain.handle('fs:importFiles', async (_e, files: { name: string; bytes: ArrayBuffer }[]) => {
    const dir = path.join(app.getPath('userData'), 'inbox');
    fs.mkdirSync(dir, { recursive: true });
    const paths: string[] = [];
    for (const f of files) {
      const safe = f.name.replace(/[\\/:*?"<>|]+/g, '-');
      const p = path.join(dir, `${Date.now()}-${safe}`);
      await fsp.writeFile(p, Buffer.from(f.bytes));
      paths.push(p);
    }
    return paths;
  });

  ipcMain.handle('smoke:screenshot', async (_e, p: string) => {
    if (!win) return false;
    const img = await win.webContents.capturePage();
    await fsp.writeFile(p, img.toPNG());
    return true;
  });

  ipcMain.handle('smoke:quit', async () => { setTimeout(() => app.quit(), 200); return true; });

  await createWindow(!isSmoke);

  if (isSmoke) {
    win?.webContents.on('console-message', (_e, level, message) => {
      console.log('[renderer]', message);
    });
  }
});

app.on('window-all-closed', () => app.quit());
