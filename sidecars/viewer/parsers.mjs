import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xlsm': 'application/vnd.ms-excel.sheet.macroEnabled.12',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.tab': 'text/tab-separated-values; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.md': 'text/markdown; charset=utf-8',
  '.mdx': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.weba': 'audio/webm',
  '.caf': 'audio/x-caf',
  '.wma': 'audio/x-ms-wma',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.tsx': 'text/plain; charset=utf-8',
  '.jsx': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
};

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.avif', '.ico']);
const SPREADSHEET_EXTS = new Set(['.xlsx', '.xlsm', '.csv', '.tsv', '.tab']);
const MARKDOWN_EXTS = new Set(['.md', '.mdx', '.markdown']);
const JSON_EXTS = new Set(['.json', '.jsonl', '.geojson']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.aiff', '.aif', '.weba', '.caf', '.wma']);
const TEXT_EXTS = new Set([
  '.txt', '.log', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.rs', '.go',
  '.java', '.c', '.cpp', '.cc', '.h', '.hpp', '.css', '.scss', '.less', '.html', '.htm',
  '.xml', '.yaml', '.yml', '.toml', '.ini', '.conf', '.cfg', '.sh', '.zsh', '.bash',
  '.sql', '.env', '.gitignore', '.gitattributes', '.vue', '.svelte', '.swift', '.kt',
  '.rb', '.php', '.r', '.lua', '.dockerfile', '.makefile', '.cmake', '.diff', '.patch',
]);

export function classifyFile(filePath) {
  const ext = extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  if (IMAGE_EXTS.has(ext)) return { kind: 'image', ext, mime };
  if (ext === '.pdf') return { kind: 'pdf', ext, mime };
  if (SPREADSHEET_EXTS.has(ext)) return { kind: 'spreadsheet', ext, mime };
  if (ext === '.docx') return { kind: 'docx', ext, mime };
  if (MARKDOWN_EXTS.has(ext)) return { kind: 'markdown', ext, mime };
  if (JSON_EXTS.has(ext)) return { kind: 'json', ext, mime };
  if (VIDEO_EXTS.has(ext)) return { kind: 'video', ext, mime };
  if (AUDIO_EXTS.has(ext)) return { kind: 'audio', ext, mime };
  if (TEXT_EXTS.has(ext)) return { kind: 'text', ext, mime };

  // Fallback sniff for extensionless or unknown small text files
  try {
    const st = statSync(filePath);
    if (st.isFile() && st.size <= 2 * 1024 * 1024) {
      const probe = readFileSync(filePath).subarray(0, 4096);
      if (!probe.includes(0)) {
        return { kind: 'text', ext, mime: 'text/plain; charset=utf-8' };
      }
    }
  } catch {
    // ignore stat/read errors during classification
  }
  return { kind: 'unsupported', ext, mime };
}

export function decodeXmlEntities(str) {
  if (!str || !str.includes('&')) return str || '';
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, ent) => {
    switch (ent) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'apos': return "'";
      default: {
        const code = ent.startsWith('#x')
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : _;
      }
    }
  });
}

function getAttr(attrText, name) {
  if (!attrText) return null;
  const re = new RegExp(`(?:^|\\s)(?:[a-zA-Z0-9_-]+:)?${name}\\s*=\\s*("([^"]*)"|'([^']*)')`);
  const m = attrText.match(re);
  return m ? decodeXmlEntities(m[2] ?? m[3] ?? '') : null;
}

/**
 * Minimal pure-Node ZIP archive reader supporting stored (0) and deflate (8) entries.
 */
export function readZipEntries(buffer) {
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('无效的 ZIP/OOXML 文件（未找到目录尾）');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const entries = new Map();
  let ptr = cdOffset;

  for (let idx = 0; idx < totalEntries && ptr + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(ptr + 10);
    const compSize = buffer.readUInt32LE(ptr + 20);
    const uncompSize = buffer.readUInt32LE(ptr + 24);
    const nameLen = buffer.readUInt16LE(ptr + 28);
    const extraLen = buffer.readUInt16LE(ptr + 30);
    const commentLen = buffer.readUInt16LE(ptr + 32);
    const localHeaderOffset = buffer.readUInt32LE(ptr + 42);
    const name = buffer.toString('utf8', ptr + 46, ptr + 46 + nameLen);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/') || localHeaderOffset + 30 > buffer.length) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = Math.min(buffer.length, dataStart + compSize);
    const compData = buffer.subarray(dataStart, dataEnd);

    if (method === 0) {
      entries.set(name, Buffer.from(compData));
    } else if (method === 8) {
      const inflated = inflateRawSync(compData);
      if (uncompSize > 0 && inflated.length !== uncompSize) {
        // Keep inflated output anyway; some generators write 0 or approximate sizes
      }
      entries.set(name, inflated);
    }
  }
  return entries;
}

function colLettersToIndex(letters) {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const list = [];
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = siRe.exec(xml)) !== null) {
    const inner = m[1];
    const parts = [];
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let tm;
    while ((tm = tRe.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tm[1]));
    }
    list.push(parts.join(''));
  }
  return list;
}

function parseWorksheetXml(xml, sharedStrings, maxRows) {
  const rowsMap = new Map();
  let maxCol = 0;
  let maxRowSeen = -1;

  // Match cells with or without inner body
  const cellRe = /<c(\s[^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let m;
  let seqRow = 0;

  // Also track row tags when cell ref omits `r`
  const rowRe = /<row(\s[^>]*)?>([\s\S]*?)<\/row>/g;
  let rm;
  let hasRowTags = false;

  while ((rm = rowRe.exec(xml)) !== null) {
    hasRowTags = true;
    const rowAttrs = rm[1] || '';
    const rowBody = rm[2] || '';
    const rAttr = getAttr(rowAttrs, 'r');
    const rowIdx = rAttr ? Math.max(0, parseInt(rAttr, 10) - 1) : seqRow;
    seqRow = rowIdx + 1;
    maxRowSeen = Math.max(maxRowSeen, rowIdx);

    if (rowIdx >= maxRows) continue;

    let rowArr = rowsMap.get(rowIdx);
    if (!rowArr) {
      rowArr = [];
      rowsMap.set(rowIdx, rowArr);
    }

    let seqCol = 0;
    cellRe.lastIndex = 0;
    while ((m = cellRe.exec(rowBody)) !== null) {
      const attrs = m[1] || '';
      const body = m[2] || '';
      const ref = getAttr(attrs, 'r');
      let colIdx = seqCol;
      if (ref) {
        const refMatch = ref.match(/^([A-Z]+)[0-9]+$/i);
        if (refMatch) {
          colIdx = colLettersToIndex(refMatch[1].toUpperCase());
        }
      }
      seqCol = colIdx + 1;

      const type = getAttr(attrs, 't') || '';
      let val = '';

      if (type === 'inlineStr') {
        const parts = [];
        const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tm;
        while ((tm = tRe.exec(body)) !== null) {
          parts.push(decodeXmlEntities(tm[1]));
        }
        val = parts.join('');
      } else {
        const vm = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/);
        const rawVal = vm ? decodeXmlEntities(vm[1]) : '';
        if (type === 's') {
          const sIdx = parseInt(rawVal, 10);
          val = Number.isFinite(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : '';
        } else if (type === 'b') {
          val = rawVal === '1' ? 'TRUE' : rawVal === '0' ? 'FALSE' : rawVal;
        } else {
          val = rawVal;
        }
      }

      if (val !== '') {
        rowArr[colIdx] = val;
        if (colIdx + 1 > maxCol) maxCol = colIdx + 1;
      }
    }
  }

  if (!hasRowTags) {
    return { rows: [], totalRows: 0, truncated: false };
  }

  const totalRows = maxRowSeen + 1;
  const limit = Math.min(totalRows, maxRows);
  const rows = [];
  for (let r = 0; r < limit; r++) {
    const src = rowsMap.get(r) || [];
    const normalized = new Array(maxCol);
    for (let c = 0; c < maxCol; c++) {
      normalized[c] = src[c] ?? '';
    }
    rows.push(normalized);
  }

  return {
    rows,
    totalRows,
    truncated: totalRows > maxRows,
  };
}

export function parseXlsx(filePath, { maxRows = 5000 } = {}) {
  const buf = readFileSync(filePath);
  const entries = readZipEntries(buf);

  const sharedBuf = entries.get('xl/sharedStrings.xml');
  const sharedStrings = sharedBuf ? parseSharedStrings(sharedBuf.toString('utf8')) : [];

  const relsBuf = entries.get('xl/_rels/workbook.xml.rels');
  const relMap = new Map();
  if (relsBuf) {
    const relsXml = relsBuf.toString('utf8');
    const relRe = /<Relationship(\s[^>]*?)\/?>/g;
    let rm;
    while ((rm = relRe.exec(relsXml)) !== null) {
      const id = getAttr(rm[1], 'Id');
      const target = getAttr(rm[1], 'Target');
      if (id && target) {
        let norm = target.replace(/^\/+/, '');
        if (!norm.startsWith('xl/')) norm = `xl/${norm}`;
        relMap.set(id, norm);
      }
    }
  }

  const wbBuf = entries.get('xl/workbook.xml');
  const sheets = [];

  if (wbBuf) {
    const wbXml = wbBuf.toString('utf8');
    const sheetRe = /<sheet(\s[^>]*?)\/?>/g;
    let sm;
    while ((sm = sheetRe.exec(wbXml)) !== null) {
      const attrs = sm[1];
      const name = getAttr(attrs, 'name') || `Sheet${sheets.length + 1}`;
      const rid = getAttr(attrs, 'id');
      const targetPath = (rid && relMap.get(rid)) || `xl/worksheets/sheet${sheets.length + 1}.xml`;
      const sheetBuf = entries.get(targetPath);
      if (!sheetBuf) continue;
      const parsed = parseWorksheetXml(sheetBuf.toString('utf8'), sharedStrings, maxRows);
      sheets.push({ name, ...parsed });
    }
  }

  if (sheets.length === 0) {
    for (const [entryName, entryBuf] of entries.entries()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(entryName)) {
        const parsed = parseWorksheetXml(entryBuf.toString('utf8'), sharedStrings, maxRows);
        sheets.push({ name: entryName.split('/').pop().replace(/\.xml$/i, ''), ...parsed });
      }
    }
  }

  return { sheets };
}

function detectDelimiter(text, ext) {
  if (ext === '.tsv' || ext === '.tab') return '\t';
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 6);
  if (lines.length === 0) return ',';
  const candidates = [',', '\t', ';'];
  let best = ',';
  let bestScore = -1;
  for (const delim of candidates) {
    const counts = lines.map((line) => {
      let inQuotes = false;
      let count = 1;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (!inQuotes && ch === delim) count++;
      }
      return count;
    });
    const minCount = Math.min(...counts);
    const maxCount = Math.max(...counts);
    if (minCount > 1) {
      const score = minCount * 10 - (maxCount - minCount);
      if (score > bestScore) {
        bestScore = score;
        best = delim;
      }
    }
  }
  return best;
}

export function parseDelimited(filePath, { maxRows = 5000 } = {}) {
  let text = readFileSync(filePath, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const ext = extname(filePath).toLowerCase();
  const delimiter = detectDelimiter(text, ext);

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let totalRows = 0;
  let maxCols = 0;

  const pushRow = () => {
    row.push(field);
    field = '';
    totalRows++;
    if (rows.length < maxRows) {
      if (row.length > maxCols) maxCols = row.length;
      rows.push(row);
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      pushRow();
    } else if (ch === '\n') {
      pushRow();
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    pushRow();
  }

  // Normalize rectangular row length
  for (let r = 0; r < rows.length; r++) {
    while (rows[r].length < maxCols) rows[r].push('');
  }

  return {
    sheets: [{
      name: 'Sheet1',
      rows,
      totalRows,
      truncated: totalRows > maxRows,
    }],
  };
}

function parseDocxParagraph(pXml) {
  let headingLevel = 0;
  let isList = false;

  const pPrMatch = pXml.match(/<w:pPr(?:\s[^>]*)?>([\s\S]*?)<\/w:pPr>/);
  if (pPrMatch) {
    const pPr = pPrMatch[1];
    const styleMatch = pPr.match(/<w:pStyle\b([^>]*)\/?>/);
    if (styleMatch) {
      const val = getAttr(styleMatch[1], 'val') || '';
      if (/^Title$/i.test(val)) headingLevel = 1;
      else if (/^Subtitle$/i.test(val)) headingLevel = 2;
      else {
        const hm = val.match(/^(?:Heading|标题|heading)\s*([1-6])$/i) || val.match(/^([1-6])$/);
        if (hm) headingLevel = parseInt(hm[1], 10);
      }
    }
    if (/<w:numPr\b/.test(pPr)) {
      isList = true;
    }
  }

  const runs = [];
  const runRe = /<w:r(?:\s[^>]*)?>([\s\S]*?)<\/w:r>/g;
  let rm;
  while ((rm = runRe.exec(pXml)) !== null) {
    const rBody = rm[1];
    const rPrMatch = rBody.match(/<w:rPr(?:\s[^>]*)?>([\s\S]*?)<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[1] : '';
    const bold = /<w:b(?:\s[^>]*)?(?:\/>|>[^<]*<\/w:b>)/.test(rPr) && !/<w:b\b[^>]*w:val="(?:0|false)"/i.test(rPr);
    const italic = /<w:i(?:\s[^>]*)?(?:\/>|>[^<]*<\/w:i>)/.test(rPr) && !/<w:i\b[^>]*w:val="(?:0|false)"/i.test(rPr);

    // Extract text, tabs, and breaks in order
    const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
    let tm;
    let runText = '';
    while ((tm = tokenRe.exec(rBody)) !== null) {
      if (tm[1] !== undefined) {
        runText += decodeXmlEntities(tm[1]);
      } else if (tm[0].startsWith('<w:tab')) {
        runText += '    ';
      } else {
        runText += '\n';
      }
    }
    if (runText) {
      runs.push({ text: runText, bold, italic });
    }
  }

  const text = runs.map((r) => r.text).join('');
  if (headingLevel > 0) {
    return { type: 'heading', level: headingLevel, text, runs };
  }
  return { type: 'paragraph', isList, text, runs };
}

function parseDocxTable(tblXml) {
  const rows = [];
  const trRe = /<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g;
  let trm;
  while ((trm = trRe.exec(tblXml)) !== null) {
    const cells = [];
    const tcRe = /<w:tc(?:\s[^>]*)?>([\s\S]*?)<\/w:tc>/g;
    let tcm;
    while ((tcm = tcRe.exec(trm[1])) !== null) {
      const pTexts = [];
      const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
      let pm;
      while ((pm = pRe.exec(tcm[1])) !== null) {
        const p = parseDocxParagraph(pm[0]);
        if (p.text) pTexts.push(p.text);
      }
      cells.push(pTexts.join('\n'));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return { type: 'table', rows };
}

export function parseDocx(filePath) {
  const buf = readFileSync(filePath);
  const entries = readZipEntries(buf);
  const docBuf = entries.get('word/document.xml');
  if (!docBuf) {
    throw new Error('无效的 DOCX 文件（缺少 word/document.xml）');
  }
  const xml = docBuf.toString('utf8');
  const bodyMatch = xml.match(/<w:body(?:\s[^>]*)?>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const blocks = [];
  // Scan top-level <w:p> and <w:tbl> blocks by nesting depth to preserve document order
  let pos = 0;
  while (pos < bodyXml.length) {
    const nextP = bodyXml.indexOf('<w:p', pos);
    const nextTbl = bodyXml.indexOf('<w:tbl', pos);
    let next = -1;
    let tag = '';

    // Ensure exact tag boundary (<w:p> or <w:p ...>, not <w:pPr>)
    const validTagAt = (idx, name) => {
      if (idx === -1) return false;
      const ch = bodyXml[idx + name.length];
      return ch === '>' || ch === ' ' || ch === '/' || ch === '\t' || ch === '\n' || ch === '\r';
    };

    const pOk = validTagAt(nextP, '<w:p');
    const tblOk = validTagAt(nextTbl, '<w:tbl');

    if (pOk && (!tblOk || nextP < nextTbl)) {
      next = nextP;
      tag = 'w:p';
    } else if (tblOk) {
      next = nextTbl;
      tag = 'w:tbl';
    } else {
      // Advance past invalid prefix match like <w:pPr>
      const candidates = [nextP, nextTbl].filter((x) => x !== -1);
      if (candidates.length === 0) break;
      pos = Math.min(...candidates) + 4;
      continue;
    }

    // Handle self-closing <w:p/>
    const closeBracket = bodyXml.indexOf('>', next);
    if (closeBracket === -1) break;
    if (bodyXml[closeBracket - 1] === '/') {
      pos = closeBracket + 1;
      continue;
    }

    // Find matching closing tag accounting for nested tables/paragraphs
    const openToken = `<${tag}`;
    const closeToken = `</${tag}>`;
    let depth = 1;
    let scan = closeBracket + 1;
    while (depth > 0 && scan < bodyXml.length) {
      const o = bodyXml.indexOf(openToken, scan);
      const c = bodyXml.indexOf(closeToken, scan);
      if (c === -1) {
        scan = bodyXml.length;
        break;
      }
      if (o !== -1 && o < c && validTagAt(o, openToken)) {
        const ob = bodyXml.indexOf('>', o);
        if (ob !== -1 && bodyXml[ob - 1] !== '/') {
          depth++;
        }
        scan = (ob !== -1 ? ob : o) + 1;
      } else {
        depth--;
        scan = c + closeToken.length;
      }
    }

    const blockXml = bodyXml.slice(next, scan);
    if (tag === 'w:p') {
      const parsed = parseDocxParagraph(blockXml);
      if (parsed.text.trim().length > 0) blocks.push(parsed);
    } else {
      const tbl = parseDocxTable(blockXml);
      if (tbl.rows.length > 0) blocks.push(tbl);
    }
    pos = scan;
  }

  return { blocks };
}
