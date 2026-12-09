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

// Pretty JSON with a trailing newline; creates the folder.
export function writeDerived(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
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
//   url     one URL or a list; parse gets the body (text, or Buffer if binary) or the list of bodies.
//   parse   (body) => data (object, or array). Throw on a changed shape: that is a FLAG.
//   count   (data) => derived row count for minRows and the manifest; default array length or key count.
//   asOf    (data) => "YYYY-MM-DD"; default the newest Last-Modified header, else the fetch date.
// Output file: {source, licence, asOf, fetchedAt, ...data} (an array is stored as `data`).
// Returns {status: "ok"|"flag", rows, note?}.
export async function fetchOrFlag({ id, url, licence, parse, out, minRows = 1, binary = false, count, asOf, manifestPath = PATHS.manifest, logPath = PATHS.buildLog }) {
  const urls = [].concat(url);
  const source = urls.join(' ; ');
  const fetchedAt = new Date().toISOString();
  const flag = (note) => {
    const prev = readManifest(manifestPath).sources[id];
    updateManifest(id, { url: source, fetchedAt, rows: prev?.rows ?? 0, licence, status: 'flag', note }, manifestPath);
    appendFlag(id, note, logPath);
    console.error(`FLAG ${id}: ${note}${fs.existsSync(out) ? ` (kept ${path.relative(ROOT, out)})` : ''}`);
    process.exitCode = 1;
    return { status: 'flag', rows: 0, note };
  };
  const bodies = [];
  let modified = null;
  for (const u of urls) {
    let res;
    try { res = await fetch(u); } catch (e) { return flag(`${u}: ${e.message}`); }
    if (!res.ok) return flag(`HTTP ${res.status} for ${u}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || (!binary && !buf.toString('utf8').trim())) return flag(`empty response from ${u}`);
    bodies.push(binary ? buf : buf.toString('utf8'));
    const lm = Date.parse(res.headers.get('last-modified') ?? '');
    if (!Number.isNaN(lm) && (modified == null || lm > modified)) modified = lm;
  }
  let data;
  try { data = parse(Array.isArray(url) ? bodies : bodies[0]); } catch (e) { return flag(`parse failed (source shape changed?): ${e.message}`); }
  const rows = count ? count(data) : Array.isArray(data) ? data.length : Object.keys(data ?? {}).length;
  if (!(rows >= minRows)) return flag(`only ${rows} rows parsed, minimum ${minRows} (source shape changed?)`);
  const asOfDate = asOf?.(data) ?? (modified != null ? new Date(modified).toISOString().slice(0, 10) : today());
  writeDerived(out, { source, licence, asOf: asOfDate, fetchedAt, ...(Array.isArray(data) ? { data } : data) });
  updateManifest(id, { url: source, fetchedAt, rows, licence, status: 'ok' }, manifestPath);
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
