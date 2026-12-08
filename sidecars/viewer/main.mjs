import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import { classifyFile, parseDelimited, parseDocx, parseXlsx } from './parsers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GEMINI_DIR = process.env.ANTIGRAVITY_GEMINI_DIR || join(homedir(), '.gemini');
const DATA_DIR = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR
  || join(GEMINI_DIR, 'antigravity', 'plugin_data', 'rich-file-viewer');
const STATE_PATH = join(DATA_DIR, 'state.json');

const MAX_RAW_BYTES = 80 * 1024 * 1024;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

function ensureDataDir() {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadState() {
  ensureDataDir();
  if (!existsSync(STATE_PATH)) {
    return { recent: [], bookmarks: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    return {
      recent: Array.isArray(parsed.recent) ? parsed.recent : [],
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
      activePath: typeof parsed.activePath === 'string' ? parsed.activePath : undefined,
      comparePath: typeof parsed.comparePath === 'string' ? parsed.comparePath : undefined,
      activeUpdatedAt: typeof parsed.activeUpdatedAt === 'number' ? parsed.activeUpdatedAt : undefined,
    };
  } catch {
    return { recent: [], bookmarks: [] };
  }
}

function saveState(state) {
  ensureDataDir();
  const tmpPath = `${STATE_PATH}.tmp-${process.pid}`;
  writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  renameSync(tmpPath, STATE_PATH);
}

function normalizeUserPath(input) {
  if (!input || typeof input !== 'string') return '';
  let p = input.trim();
  if (!p) return '';
  if (p.startsWith('file://')) {
    try {
      p = fileURLToPath(p);
    } catch {
      p = decodeURIComponent(p.replace(/^file:\/\//, ''));
    }
  }
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return resolve(p);
}

function recordRecent(filePath) {
  const state = loadState();
  state.recent = [filePath, ...state.recent.filter((p) => p !== filePath)].slice(0, 30);
  saveState(state);
  return state;
}

const app = new SidecarApp();

app.page('/', () => new Response(
  readFileSync(join(HERE, 'index.html'), 'utf8'),
  { contentType: 'text/html; charset=utf-8' },
));

app.api('/api/state', () => {
  const state = loadState();
  return {
    ...state,
    homeDir: homedir(),
  };
}, 'GET');

app.api('/api/list', (data) => {
  const rawDir = data.dir || homedir();
  const dirPath = normalizeUserPath(rawDir);
  if (!dirPath || !existsSync(dirPath)) {
    return new Response(JSON.stringify({ error: `目录不存在: ${rawDir}` }), {
      status: 404,
      contentType: 'application/json',
    });
  }
  const st = statSync(dirPath);
  if (!st.isDirectory()) {
    return new Response(JSON.stringify({ error: `不是目录: ${dirPath}` }), {
      status: 400,
      contentType: 'application/json',
    });
  }

  const dirents = readdirSync(dirPath, { withFileTypes: true });
  const items = [];
  for (const d of dirents) {
    if (d.name.startsWith('._') || d.name === '.DS_Store') continue;
    const full = join(dirPath, d.name);
    let isDir = d.isDirectory();
    let size = 0;
    let mtimeMs = 0;
    try {
      const fst = statSync(full);
      isDir = fst.isDirectory();
      size = fst.size;
      mtimeMs = fst.mtimeMs;
    } catch {
      continue;
    }
    const kind = isDir ? 'dir' : classifyFile(full).kind;
    items.push({ name: d.name, path: full, isDir, size, mtimeMs, kind });
  }

  items.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  });

  return {
    dir: dirPath,
    parent: dirname(dirPath) !== dirPath ? dirname(dirPath) : null,
    items,
  };
}, 'GET');

app.api('/api/recent-dirs', (data) => {
  const rootPath = normalizeUserPath(data.root || homedir());
  if (!rootPath || !existsSync(rootPath)) return { dirs: [] };
  const candidates = [];
  const scanDir = (parent, prefix = '') => {
    try {
      for (const d of readdirSync(parent, { withFileTypes: true })) {
        if (!d.isDirectory() || d.name.startsWith('.') || d.name === 'node_modules' || d.name === '临时') continue;
        const full = join(parent, d.name);
        try {
          const st = statSync(full);
          candidates.push({ name: prefix ? `${prefix}/${d.name}` : d.name, path: full, mtimeMs: st.mtimeMs });
        } catch {}
      }
    } catch {}
  };
  scanDir(rootPath);
  for (const sub of ['输出', 'output', 'outputs', 'renders']) {
    const subPath = join(rootPath, sub);
    if (existsSync(subPath)) scanDir(subPath, sub);
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return { dirs: candidates.slice(0, 12) };
}, 'GET');

app.api('/api/siblings', (data) => {
  const filePath = normalizeUserPath(data.path);
  if (!filePath || !existsSync(filePath)) {
    return { images: [] };
  }
  const dirPath = dirname(filePath);
  const dirents = readdirSync(dirPath, { withFileTypes: true });
  const images = [];
  for (const d of dirents) {
    if (d.name.startsWith('._') || d.name === '.DS_Store' || d.isDirectory()) continue;
    const full = join(dirPath, d.name);
    if (classifyFile(full).kind === 'image') {
      images.push({ name: d.name, path: full });
    }
  }
  images.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
  return { dir: dirPath, images };
}, 'GET');

app.api('/api/preview', (data) => {
  const filePath = normalizeUserPath(data.path);
  if (!filePath || !existsSync(filePath)) {
    return new Response(JSON.stringify({ error: `文件不存在: ${data.path || ''}` }), {
      status: 404,
      contentType: 'application/json',
    });
  }
  const st = statSync(filePath);
  if (st.isDirectory()) {
    return { kind: 'dir', path: filePath, name: basename(filePath) };
  }

  const { kind, ext, mime } = classifyFile(filePath);
  recordRecent(filePath);

  const meta = {
    path: filePath,
    name: basename(filePath),
    dir: dirname(filePath),
    ext,
    mime,
    size: st.size,
    mtimeMs: st.mtimeMs,
    kind,
  };

  if (kind === 'image' || kind === 'pdf' || kind === 'video' || kind === 'audio') {
    return {
      ...meta,
      rawUrl: `/api/raw?path=${encodeURIComponent(filePath)}`,
    };
  }

  if (kind === 'spreadsheet') {
    if (ext === '.xlsx' || ext === '.xlsm') {
      const parsed = parseXlsx(filePath, { maxRows: 5000 });
      return { ...meta, ...parsed };
    }
    const parsed = parseDelimited(filePath, { maxRows: 5000 });
    return { ...meta, ...parsed };
  }

  if (kind === 'docx') {
    const parsed = parseDocx(filePath);
    return { ...meta, ...parsed };
  }

  if (kind === 'markdown' || kind === 'json' || kind === 'text') {
    const truncated = st.size > MAX_TEXT_BYTES;
    const buf = readFileSync(filePath);
    const slice = truncated ? buf.subarray(0, MAX_TEXT_BYTES) : buf;
    return {
      ...meta,
      text: slice.toString('utf8'),
      truncated,
    };
  }

  return meta;
}, 'GET');

app.api('/api/raw', (data) => {
  let targetPath = '';
  if (data.base && data.rel) {
    const baseFile = normalizeUserPath(data.base);
    if (!baseFile) {
      return new Response('Invalid base path', { status: 400, contentType: 'text/plain' });
    }
    const rel = String(data.rel).split('?')[0].split('#')[0];
    targetPath = resolve(dirname(baseFile), rel);
  } else {
    targetPath = normalizeUserPath(data.path);
  }

  if (!targetPath || !existsSync(targetPath)) {
    return new Response('Not found', { status: 404, contentType: 'text/plain' });
  }
  const st = statSync(targetPath);
  if (!st.isFile()) {
    return new Response('Not a file', { status: 400, contentType: 'text/plain' });
  }
  if (st.size > MAX_RAW_BYTES) {
    return new Response('File exceeds 80MB raw limit', { status: 413, contentType: 'text/plain' });
  }

  const { mime } = classifyFile(targetPath);
  const buf = readFileSync(targetPath);
  return new Response(buf, {
    status: 200,
    contentType: mime,
    headers: {
      'Cache-Control': 'no-cache',
      'Content-Disposition': 'inline',
      'Content-Length': String(buf.length),
    },
  });
}, 'GET');

app.api('/api/bookmark', (data) => {
  const targetPath = normalizeUserPath(data.path);
  if (!targetPath) return { error: 'path required' };
  const state = loadState();
  const exists = state.bookmarks.includes(targetPath);
  if (data.action === 'remove' || (data.action !== 'add' && exists)) {
    state.bookmarks = state.bookmarks.filter((p) => p !== targetPath);
  } else if (!exists) {
    state.bookmarks = [targetPath, ...state.bookmarks].slice(0, 50);
  }
  saveState(state);
  return { bookmarks: state.bookmarks };
}, 'POST');

app.api('/api/clear-active', () => {
  const state = loadState();
  delete state.activePath;
  delete state.comparePath;
  delete state.activeUpdatedAt;
  saveState(state);
  return { ok: true };
}, 'POST');

app.api('/api/open-external', (data) => {
  const targetPath = normalizeUserPath(data.path);
  if (!targetPath || !existsSync(targetPath)) {
    return new Response(JSON.stringify({ error: '文件不存在' }), {
      status: 404,
      contentType: 'application/json',
    });
  }
  const reveal = Boolean(data.reveal);
  if (process.platform === 'darwin') {
    execFileSync('open', reveal ? ['-R', targetPath] : [targetPath]);
  } else if (process.platform === 'win32') {
    if (reveal) {
      execFileSync('explorer.exe', [`/select,${targetPath}`]);
    } else {
      execFileSync('cmd.exe', ['/c', 'start', '', targetPath]);
    }
  } else {
    execFileSync('xdg-open', [reveal ? dirname(targetPath) : targetPath]);
  }
  return { ok: true };
}, 'POST');

app.run();
