// Fetcher library for the agri page (Task 5). Every data script that turns a public source into a
// derived file under data/agri/ goes through fetchOrFlag, so a broken source is handled one way:
//   - HTTP error, network error, empty body, parser exception or too few rows = FLAG
//   - on a FLAG the existing derived file is left alone, the manifest entry says status "flag" with the
//     reason, a FLAG line is appended to docs/BUILD_LOG.md, and process.exitCode is set to 1
//   - nothing guesses an alternate endpoint or swallows the error silently
// Also here: manifest and build-log helpers, writeDerived, and a small zip reader (node:zlib only).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DATA = path.join(ROOT, 'data/agri');
export const RAW = path.join(DATA, 'raw');
export const PATHS = { manifest: path.join(DATA, 'manifest.json'), buildLog: path.join(ROOT, 'docs/BUILD_LOG.md') };

const today = () => new Date().toISOString().slice(0, 10);

// Pretty JSON with a trailing newline; creates the folder. Atomic: written to a temp file in the same
// folder, then renamed, so a crash or full disk never leaves half a file where the page reads one.
export function writeDerived(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

// manifest: {sources: {id: {url, fetchedAt, rows, licence, status: "ok"|"flag", note?}}}
export function readManifest(file = PATHS.manifest) {
  const m = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  m.sources ||= {};
  return m;
}
export function updateManifest(id, entry, file = PATHS.manifest) {
  const m = readManifest(file);
  m.sources[id] = entry;
  writeDerived(file, m);
}

// Appends "- **FLAG** `id`: reason (date)" to the bottom of the "## <date> · agri page" section of the
// build log (never the top: the weekly routine writes there). Creates the section below the newest
// entry if today has none. The same flag is not written twice.
export function appendFlag(id, reason, file = PATHS.buildLog, date = today()) {
  const line = `- **FLAG** \`${id}\`: ${reason.replace(/\s+/g, ' ')}`;
  let text = fs.readFileSync(file, 'utf8');
  const head = `## ${date} · agri page`;
  let start = text.indexOf(`\n${head}`);
  if (start < 0) {
    const heads = [...text.matchAll(/^## /gm)];
    const at = heads[1]?.index ?? text.length; // below the newest (first) entry
    text = `${text.slice(0, at)}${head}\n\n${text.slice(at)}`.replace(/\n{3,}/g, '\n\n');
    start = text.indexOf(`\n${head}`);
  }
  const bodyStart = start + 1 + head.length;
  const next = text.indexOf('\n## ', bodyStart);
  const end = next < 0 ? text.length : next;
  const section = text.slice(bodyStart, end);
  if (section.includes(line)) return;
  const tail = section.replace(/\s+$/, '');
  text = `${text.slice(0, bodyStart)}${tail}\n${line}\n${next < 0 ? '' : '\n'}${text.slice(end).replace(/^\n+/, '')}`;
  fs.writeFileSync(file, text);
}

// fetchOrFlag({id, url, licence, parse, out, minRows, binary?, count?, asOf?, manifestPath?, logPath?})
//   url     one URL or a list, or an (async) function returning either (for a link that changes, such as a
//           monthly file scraped from an index page; a throw in it is a FLAG). parse gets the body (text, or
//           Buffer if binary) or the list of bodies.
//   parse   (body) => data (object, or array). Throw on a changed shape: that is a FLAG.
//   count   (data) => derived row count for minRows and the manifest; default array length or key count.
//   asOf    (data) => "YYYY-MM-DD"; default the newest Last-Modified header, else the fetch date.
// timeoutMs  per-request timeout, default 60 s (a hung server is a FLAG).
// Output file: {...data, source, licence, asOf, fetchedAt} (an array is stored as `data`); the metadata
// always wins over parsed keys of the same name.
// Returns {status: "ok"|"flag", rows, note?}.
export async function fetchOrFlag({ id, url, licence, parse, out, minRows = 1, binary = false, count, asOf, timeoutMs = 60_000, manifestPath = PATHS.manifest, logPath = PATHS.buildLog }) {
  let urls = [], source = typeof url === 'function' ? '(link not resolved)' : [].concat(url).join(' ; ');
  const fetchedAt = new Date().toISOString();
  const flag = (note) => {
    const prev = readManifest(manifestPath).sources[id];
    // fetchedAt stays the last good fetch; the failed attempt is lastAttempt
    updateManifest(id, { url: source, fetchedAt: prev?.fetchedAt ?? fetchedAt, lastAttempt: fetchedAt, rows: prev?.rows ?? 0, licence, status: 'flag', note }, manifestPath);
    appendFlag(id, note, logPath);
    console.error(`FLAG ${id}: ${note}${fs.existsSync(out) ? ` (kept ${path.relative(ROOT, out)})` : ''}`);
    process.exitCode = 1;
    return { status: 'flag', rows: 0, note };
  };
  let multi = Array.isArray(url);
  try { if (typeof url === 'function') { const r = await url(); multi = Array.isArray(r); urls = [].concat(r); source = urls.join(' ; '); } else urls = [].concat(url); }
  catch (e) { return flag(`could not find the source link: ${e.message}`); }
  const bodies = [];
  let modified = null;
  for (const u of urls) {
    let res, buf;
    try {
      const signal = AbortSignal.timeout(timeoutMs); // covers the body read too: a server that stalls after the headers is a FLAG
      res = await fetch(u, { signal });
      if (!res.ok) return flag(`HTTP ${res.status} for ${u}`);
      buf = Buffer.from(await res.arrayBuffer());
    } catch (e) { return flag(`${u}: ${e.message}`); }
    if (!buf.length || (!binary && !buf.toString('utf8').trim())) return flag(`empty response from ${u}`);
    bodies.push(binary ? buf : buf.toString('utf8'));
    const lm = Date.parse(res.headers.get('last-modified') ?? '');
    if (!Number.isNaN(lm) && (modified == null || lm > modified)) modified = lm;
  }
  let data, rows, asOfDate;
  try {
    try { data = parse(multi ? bodies : bodies[0]); } catch (e) { return flag(`parse failed (source shape changed?): ${e.message}`); }
    rows = count ? count(data) : Array.isArray(data) ? data.length : Object.keys(data ?? {}).length;
    if (!(rows >= minRows)) return flag(`only ${rows} rows parsed, minimum ${minRows} (source shape changed?)`);
    asOfDate = asOf?.(data) ?? (modified != null ? new Date(modified).toISOString().slice(0, 10) : today());
    writeDerived(out, { ...(Array.isArray(data) ? { data } : data), source, licence, asOf: asOfDate, fetchedAt });
    updateManifest(id, { url: source, fetchedAt, rows, licence, status: 'ok' }, manifestPath);
  } catch (e) { return flag(`${e.message}`); }
  console.log(`ok ${id}: ${rows} rows → ${path.relative(ROOT, out)} (as of ${asOfDate})`);
  return { status: 'ok', rows };
}

// ------------------------------------------------------------------ zip (central directory reader)
// Handles stored and deflated entries, no zip64, no encryption: enough for the FAOSTAT and USDA bulk
// files. Throws on anything else, so a changed archive is a FLAG, not a silent misread.
function centralDirectory(buf) {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file (no end-of-central-directory record)');
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('corrupt zip central directory');
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    entries.push({
      name: buf.toString('utf8', p + 46, p + 46 + nameLen), method: buf.readUInt16LE(p + 10), crc: buf.readUInt32LE(p + 16),
      csize: buf.readUInt32LE(p + 20), size: buf.readUInt32LE(p + 24), offset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
export const listZip = (buf) => centralDirectory(buf).map((e) => e.name);
export function readZipEntry(buf, name) {
  const entries = centralDirectory(buf);
  const e = entries.find((x) => x.name === name);
  if (!e) throw new Error(`${name} not in zip (has: ${entries.map((x) => x.name).join(', ')})`);
  if (e.csize === 0xffffffff || e.size === 0xffffffff) throw new Error('zip64 archives are not supported');
  const o = e.offset;
  if (buf.readUInt32LE(o) !== 0x04034b50) throw new Error(`corrupt zip local header for ${name}`);
  const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
  const body = buf.subarray(start, start + e.csize);
  const data = e.method === 0 ? body : e.method === 8 ? zlib.inflateRawSync(body) : null;
  if (!data) throw new Error(`${name}: unsupported zip compression method ${e.method}`);
  if (data.length !== e.size) throw new Error(`${name}: size ${data.length}, zip says ${e.size}`);
  if (zlib.crc32(data) !== e.crc) throw new Error(`${name}: CRC mismatch (corrupt download?)`);
  return data;
}

// ------------------------------------------------------------------ CSV
// One CSV line to fields (RFC 4180 quotes). Shared by the parsers.
export function csvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}

// ------------------------------------------------------------------ xlsx (OOXML = zip + XML)
// readXlsx(buf, sheetName) → rows: any[][] (row r at index r-1, column A at index 0; numbers as numbers,
// text as strings, empty cells undefined). Enough for plain data sheets; no dates, styles or formulas.
const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (t) => t.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : XML_ENT[e] ?? m);
const textOf = (xml) => unxml([...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));
const colIndex = (ref) => [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
export function readXlsx(buf, sheetName) {
  const wb = readZipEntry(buf, 'xl/workbook.xml').toString('utf8');
  const sheet = [...wb.matchAll(/<sheet\s([^>]*?)\/>/g)].map((m) => m[1]).find((a) => unxml(/name="([^"]*)"/.exec(a)?.[1] ?? '') === sheetName);
  if (!sheet) throw new Error(`sheet "${sheetName}" not in workbook`);
  const rid = /r:id="([^"]*)"/.exec(sheet)?.[1];
  const rels = readZipEntry(buf, 'xl/_rels/workbook.xml.rels').toString('utf8');
  const rel = [...rels.matchAll(/<Relationship\s([^>]*?)\/>/g)].map((m) => m[1]).find((a) => a.includes(`Id="${rid}"`));
  const target = /Target="([^"]*)"/.exec(rel ?? '')?.[1];
  if (!target) throw new Error(`no worksheet file for sheet "${sheetName}"`);
  let strings = [];
  try { strings = [...readZipEntry(buf, 'xl/sharedStrings.xml').toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1])); }
  catch (e) { if (!/not in zip/.test(e.message)) throw e; }
  const xml = readZipEntry(buf, 'xl/' + target.replace(/^\/?(xl\/)?/, '')).toString('utf8');
  const rows = [];
  for (const r of xml.matchAll(/<row\s[^>]*?r="(\d+)"[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row = rows[Number(r[1]) - 1] = [];
    for (const c of (r[2] ?? '').matchAll(/<c\s+r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const type = /\bt="(\w+)"/.exec(c[2])?.[1], body = c[3] ?? '';
      const v = /<v>([^<]*)<\/v>/.exec(body)?.[1];
      let val;
      if (type === 'inlineStr') val = textOf(body);
      else if (v == null) continue;
      else if (type === 's') val = strings[Number(v)];
      else if (type === 'str' || type === 'e') val = unxml(v);
      else if (type === 'b') val = v === '1';
      else val = Number(v);
      row[colIndex(c[1])] = val;
    }
  }
  return Array.from(rows, (r) => r ?? []);
}
