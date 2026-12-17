import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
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

const INDEX_HTML_PATH = join(HERE, 'index.html');

app.page('/', () => new Response(
  readFileSync(INDEX_HTML_PATH, 'utf8'),
  {
    contentType: 'text/html; charset=utf-8',
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Pragma': 'no-cache',
    },
  },
));

app.api('/api/state', () => {
  const state = loadState();
  let uiVersion = 0;
  try { uiVersion = Math.floor(statSync(INDEX_HTML_PATH).mtimeMs); } catch {}
  return {
    ...state,
    homeDir: homedir(),
    uiVersion,
  };
}, 'GET');

const SKIP_RECURSIVE_DIRS = new Set([
  '.git', 'node_modules', 'target', 'dist', 'build', '.venv', '__pycache__', '99_待删除',
]);

function listDirRecursive(rootDir, maxDepth = 5, limit = 3000) {
  const items = [];
  let scannedDirs = 0;
  let truncated = false;
  const queue = [{ dir: rootDir, depth: 0 }];

  while (queue.length > 0) {
    if (items.length >= limit) {
      truncated = true;
      break;
    }
    const { dir, depth } = queue.shift();
    scannedDirs++;
    let dirents;
    try {
      dirents = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirents) {
      if (d.name.startsWith('._') || d.name === '.DS_Store') continue;
      const full = join(dir, d.name);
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
      if (isDir) {
        if (d.name.startsWith('.') || SKIP_RECURSIVE_DIRS.has(d.name)) continue;
        if (depth < maxDepth) {
          queue.push({ dir: full, depth: depth + 1 });
        }
        continue;
      }
      if (items.length >= limit) {
        truncated = true;
        break;
      }
      const rel = relative(rootDir, dir).replace(/\\/g, '/');
      const kind = classifyFile(full).kind;
      items.push({
        name: d.name,
        path: full,
        isDir: false,
        size,
        mtimeMs,
        kind,
        relDir: rel === '.' ? '' : rel,
      });
    }
  }

  items.sort((a, b) => {
    if (a.relDir !== b.relDir) {
      return a.relDir.localeCompare(b.relDir, 'zh-CN', { numeric: true, sensitivity: 'base' });
    }
    return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  });

  return { items, scannedDirs, truncated };
}

function findSafeRmBinary() {
  if (process.platform === 'win32') return null;
  if (process.env.SAFE_RM_BIN && existsSync(process.env.SAFE_RM_BIN)) {
    return process.env.SAFE_RM_BIN;
  }
  try {
    const out = execFileSync('which', ['safe-rm'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (out && existsSync(out)) return out;
  } catch {}
  const localBin = join(homedir(), '.local', 'bin', 'safe-rm');
  if (existsSync(localBin)) return localBin;
  return null;
}

function uniqueDestPath(destDir, fileName) {
  let candidate = join(destDir, fileName);
  if (!existsSync(candidate)) return candidate;
  const ext = extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;
  for (let i = 1; i < 1000; i++) {
    candidate = join(destDir, `${stem}-${i}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
  return join(destDir, `${stem}-${Date.now()}${ext}`);
}

function safeTrashFiles(validPaths) {
  const safeRm = findSafeRmBinary();
  if (safeRm) {
    execFileSync(safeRm, ['--原因', '用户通过增强文件预览面板删除', ...validPaths], { encoding: 'utf8' });
    return { method: 'safe-rm', message: `已通过 safe-rm 安全移入 99_待删除（共 ${validPaths.length} 项）` };
  }
  if (process.platform === 'darwin') {
    const trashDir = join(homedir(), '.Trash');
    for (const p of validPaths) {
      try {
        const script = `on run argv\ntell application "Finder" to delete POSIX file (item 1 of argv)\nend run`;
        execFileSync('osascript', ['-e', script, p], { stdio: 'ignore' });
      } catch {
        const dst = uniqueDestPath(trashDir, basename(p));
        renameSync(p, dst);
      }
    }
    return { method: 'macos-trash', message: `已移入废纸篓（共 ${validPaths.length} 项）` };
  }
  if (process.platform === 'win32') {
    for (const p of validPaths) {
      const escaped = p.replace(/'/g, "''");
      const ps = `Add-Type -AssemblyName Microsoft.VisualBasic; if (Test-Path -LiteralPath '${escaped}' -PathType Container) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escaped}','OnlyErrorDialogs','SendToRecycleBin') } else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escaped}','OnlyErrorDialogs','SendToRecycleBin') }`;
      execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
    }
    return { method: 'win-recycle-bin', message: `已移入回收站（共 ${validPaths.length} 项）` };
  }
  try {
    execFileSync('gio', ['trash', ...validPaths], { stdio: 'ignore' });
    return { method: 'gio-trash', message: `已移入回收站（共 ${validPaths.length} 项）` };
  } catch {
    execFileSync('trash-put', validPaths, { stdio: 'ignore' });
    return { method: 'trash-put', message: `已移入回收站（共 ${validPaths.length} 项）` };
  }
}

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

  const recursive = data.recursive === '1' || data.recursive === 'true';
  if (recursive) {
    const maxDepth = Math.min(10, Math.max(1, parseInt(data.maxDepth || '5', 10) || 5));
    const limit = Math.min(5000, Math.max(100, parseInt(data.limit || '3000', 10) || 3000));
    const { items, scannedDirs, truncated } = listDirRecursive(dirPath, maxDepth, limit);
    return {
      dir: dirPath,
      parent: dirname(dirPath) !== dirPath ? dirname(dirPath) : null,
      recursive: true,
      scannedDirs,
      truncated,
      items,
    };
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
    recursive: false,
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
    return { images: [], audios: [] };
  }
  const dirPath = dirname(filePath);
  const dirents = readdirSync(dirPath, { withFileTypes: true });
  const images = [];
  const audios = [];
  for (const d of dirents) {
    if (d.name.startsWith('._') || d.name === '.DS_Store' || d.isDirectory()) continue;
    const full = join(dirPath, d.name);
    const kind = classifyFile(full).kind;
    if (kind === 'image') {
      images.push({ name: d.name, path: full });
    } else if (kind === 'audio') {
      let size = 0;
      try { size = statSync(full).size; } catch {}
      audios.push({ name: d.name, path: full, size });
    }
  }
  const cmp = (a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
  images.sort(cmp);
  audios.sort(cmp);
  return { dir: dirPath, images, audios };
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

app.api('/api/files/delete', (data) => {
  const rawPaths = Array.isArray(data.paths) ? data.paths : [];
  const validPaths = [];
  for (const raw of rawPaths) {
    const p = normalizeUserPath(raw);
    if (!p || p === '/' || p === homedir() || basename(p) === '.git') continue;
    if (existsSync(p)) validPaths.push(p);
  }
  if (validPaths.length === 0) {
    return new Response(JSON.stringify({ error: '没有可删除的有效文件' }), {
      status: 400,
      contentType: 'application/json',
    });
  }
  const res = safeTrashFiles(validPaths);
  const removedSet = new Set(validPaths);
  const state = loadState();
  state.recent = state.recent.filter((p) => !removedSet.has(p));
  state.bookmarks = state.bookmarks.filter((p) => !removedSet.has(p));
  saveState(state);
  return { ok: true, count: validPaths.length, ...res };
}, 'POST');

app.api('/api/files/move', (data) => {
  const rawPaths = Array.isArray(data.paths) ? data.paths : [];
  const destDir = normalizeUserPath(data.destDir);
  if (!destDir) {
    return new Response(JSON.stringify({ error: '请填写目标文件夹路径' }), {
      status: 400,
      contentType: 'application/json',
    });
  }
  if (!existsSync(destDir)) {
    if (data.createDest) {
      mkdirSync(destDir, { recursive: true });
    } else {
      return new Response(JSON.stringify({ error: `目标文件夹不存在: ${destDir}` }), {
        status: 404,
        contentType: 'application/json',
      });
    }
  }
  if (!statSync(destDir).isDirectory()) {
    return new Response(JSON.stringify({ error: `目标路径不是文件夹: ${destDir}` }), {
      status: 400,
      contentType: 'application/json',
    });
  }

  const moved = [];
  const skipped = [];
  const errors = [];
  const renameMap = new Map();

  for (const raw of rawPaths) {
    const src = normalizeUserPath(raw);
    if (!src || !existsSync(src)) {
      errors.push({ path: raw, error: '源文件不存在' });
      continue;
    }
    if (dirname(src) === destDir) {
      skipped.push(src);
      continue;
    }
    if (destDir === src || destDir.startsWith(src + '/')) {
      errors.push({ path: src, error: '不能把文件夹移动到其自身内部' });
      continue;
    }
    const dst = uniqueDestPath(destDir, basename(src));
    try {
      renameSync(src, dst);
      moved.push({ from: src, to: dst });
      renameMap.set(src, dst);
    } catch (err) {
      if (err && err.code === 'EXDEV' && statSync(src).isFile()) {
        try {
          copyFileSync(src, dst);
          if (statSync(src).size !== statSync(dst).size) {
            throw new Error('跨卷复制后文件大小校验不一致');
          }
          safeTrashFiles([src]);
          moved.push({ from: src, to: dst });
          renameMap.set(src, dst);
        } catch (exErr) {
          errors.push({ path: src, error: exErr.message });
        }
      } else {
        errors.push({ path: src, error: err.message });
      }
    }
  }

  if (renameMap.size > 0) {
    const state = loadState();
    state.recent = state.recent.map((p) => renameMap.get(p) || p);
    state.bookmarks = state.bookmarks.map((p) => renameMap.get(p) || p);
    saveState(state);
  }

  return { ok: true, destDir, moved, skipped, errors };
}, 'POST');

app.api('/api/files/rename', (data) => {
  const src = normalizeUserPath(data.path);
  const newName = typeof data.newName === 'string' ? data.newName.trim() : '';
  if (!src || !existsSync(src)) {
    return new Response(JSON.stringify({ error: '源文件不存在' }), {
      status: 404,
      contentType: 'application/json',
    });
  }
  if (!newName || /[\\/:*?"<>|]/.test(newName) || newName.startsWith('._') || newName === '.' || newName === '..') {
    return new Response(JSON.stringify({ error: '文件名不合法' }), {
      status: 400,
      contentType: 'application/json',
    });
  }
  const dst = join(dirname(src), newName);
  if (dst === src) return { ok: true, from: src, to: dst };
  if (existsSync(dst)) {
    return new Response(JSON.stringify({ error: `目标文件已存在: ${newName}` }), {
      status: 409,
      contentType: 'application/json',
    });
  }
  renameSync(src, dst);
  const state = loadState();
  state.recent = state.recent.map((p) => (p === src ? dst : p));
  state.bookmarks = state.bookmarks.map((p) => (p === src ? dst : p));
  saveState(state);
  return { ok: true, from: src, to: dst };
}, 'POST');

app.api('/api/files/duplicate', (data) => {
  const src = normalizeUserPath(data.path);
  if (!src || !existsSync(src)) {
    return new Response(JSON.stringify({ error: '源文件不存在' }), {
      status: 404,
      contentType: 'application/json',
    });
  }
  const st = statSync(src);
  if (!st.isFile()) {
    return new Response(JSON.stringify({ error: '暂仅支持复制单个文件副本' }), {
      status: 400,
      contentType: 'application/json',
    });
  }
  const dst = uniqueDestPath(dirname(src), basename(src));
  copyFileSync(src, dst);
  return { ok: true, from: src, to: dst, name: basename(dst) };
}, 'POST');

app.run();
