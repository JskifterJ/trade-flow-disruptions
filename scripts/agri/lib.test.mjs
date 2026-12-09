// Unit tests for the fetcher library: FLAG handling (Review Focus 1), asOf, manifest, build log, zip reading.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fetchOrFlag, updateManifest, appendFlag, writeDerived, readZipEntry, listZip } from './lib.mjs';

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-lib-'));
  const log = path.join(dir, 'BUILD_LOG.md');
  fs.writeFileSync(log, '# Build log\n\n## 2026-12-07 · Weekly refresh\n- routine\n\n## 2026-12-09 · agri page\n- **Task 1:** done\n\n## 2026-11-30 · Weekly refresh\n- older\n');
  return { dir, log, manifestPath: path.join(dir, 'manifest.json'), out: path.join(dir, 'x.json') };
}
// Runs fn with globalThis.fetch stubbed and process.exitCode restored afterwards (the test runner must not exit 1).
async function withFetch(stub, fn) {
  const realFetch = globalThis.fetch, realCode = process.exitCode;
  globalThis.fetch = async (...a) => stub(...a);
  process.exitCode = undefined;
  try { return await fn(() => process.exitCode); } finally { globalThis.fetch = realFetch; process.exitCode = realCode; }
}
const parseRows = (text) => text.trim().split('\n').map((l) => ({ v: l }));
const base = (s, extra = {}) => ({ id: 'demo', url: 'https://example.test/x.csv', licence: 'CC BY 4.0', parse: parseRows, out: s.out, manifestPath: s.manifestPath, logPath: s.log, minRows: 2, ...extra });

test('fetchOrFlag keeps old output on empty response', async () => {
  const s = sandbox();
  fs.writeFileSync(s.out, '{"old":true}\n');
  await withFetch(() => new Response(''), async (code) => {
    const r = await fetchOrFlag(base(s));
    assert.equal(r.status, 'flag');
    assert.equal(code(), 1);
  });
  assert.equal(fs.readFileSync(s.out, 'utf8'), '{"old":true}\n');
  const m = JSON.parse(fs.readFileSync(s.manifestPath, 'utf8'));
  assert.equal(m.sources.demo.status, 'flag');
  assert.match(m.sources.demo.note, /empty/i);
  assert.match(fs.readFileSync(s.log, 'utf8'), /FLAG.*demo.*empty/i);
});

test('fetchOrFlag flags on 404 and on too few rows', async () => {
  const s = sandbox();
  await withFetch(() => new Response('not found', { status: 404 }), async (code) => {
    const r = await fetchOrFlag(base(s));
    assert.equal(r.status, 'flag');
    assert.match(r.note, /404/);
    assert.equal(code(), 1);
  });
  assert.equal(fs.existsSync(s.out), false);
  await withFetch(() => new Response('a\n'), async () => {
    const r = await fetchOrFlag(base(s));
    assert.equal(r.status, 'flag');
    assert.match(r.note, /1 rows?.*minimum 2/);
  });
  assert.equal(fs.existsSync(s.out), false);
});

test('fetchOrFlag flags a parser that throws (changed columns) and a network error', async () => {
  const s = sandbox();
  await withFetch(() => new Response('a\nb\n'), async () => {
    const r = await fetchOrFlag(base(s, { parse: () => { throw new Error('missing column Value'); } }));
    assert.equal(r.status, 'flag');
    assert.match(r.note, /missing column Value/);
  });
  await withFetch(() => { throw new TypeError('fetch failed'); }, async () => {
    const r = await fetchOrFlag(base(s));
    assert.equal(r.status, 'flag');
    assert.match(r.note, /fetch failed/);
  });
});

test('fetchOrFlag writes on success with asOf, source, licence, and updates the manifest', async () => {
  const s = sandbox();
  const res = () => new Response('a\nb\nc\n', { headers: { 'last-modified': 'Tue, 17 Nov 2026 10:00:00 GMT' } });
  await withFetch(res, async (code) => {
    const r = await fetchOrFlag(base(s));
    assert.deepEqual({ status: r.status, rows: r.rows }, { status: 'ok', rows: 3 });
    assert.equal(code(), undefined);
  });
  const j = JSON.parse(fs.readFileSync(s.out, 'utf8'));
  assert.equal(j.asOf, '2026-11-17');
  assert.equal(j.source, 'https://example.test/x.csv');
  assert.equal(j.licence, 'CC BY 4.0');
  assert.match(j.fetchedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(j.data.length, 3);
  const m = JSON.parse(fs.readFileSync(s.manifestPath, 'utf8')).sources.demo;
  assert.deepEqual([m.status, m.rows, m.url, m.licence], ['ok', 3, 'https://example.test/x.csv', 'CC BY 4.0']);
  assert.equal(m.note, undefined);
});

test('fetchOrFlag asOf falls back to the fetch date and parse may supply fields at the top level', async () => {
  const s = sandbox();
  await withFetch(() => new Response('a\nb\n'), async () => {
    await fetchOrFlag(base(s, { parse: () => ({ crops: { soy: [1, 2] } }), count: (d) => d.crops.soy.length }));
  });
  const j = JSON.parse(fs.readFileSync(s.out, 'utf8'));
  assert.equal(j.asOf, new Date().toISOString().slice(0, 10));
  assert.deepEqual(j.crops, { soy: [1, 2] });
});

test('fetchOrFlag takes several URLs and hands parse an array', async () => {
  const s = sandbox();
  await withFetch((u) => new Response(String(u).endsWith('a.csv') ? 'a1\na2\n' : 'b1\n'), async () => {
    const r = await fetchOrFlag(base(s, { url: ['https://e.test/a.csv', 'https://e.test/b.csv'], parse: ([a, b]) => [...parseRows(a), ...parseRows(b)] }));
    assert.equal(r.rows, 3);
  });
  assert.equal(JSON.parse(fs.readFileSync(s.out, 'utf8')).source, 'https://e.test/a.csv ; https://e.test/b.csv');
});

test('a later ok run clears a flag in the manifest', async () => {
  const s = sandbox();
  await withFetch(() => new Response(''), () => fetchOrFlag(base(s)));
  await withFetch(() => new Response('a\nb\n'), () => fetchOrFlag(base(s)));
  const m = JSON.parse(fs.readFileSync(s.manifestPath, 'utf8')).sources.demo;
  assert.equal(m.status, 'ok');
  assert.equal(m.note, undefined);
});

test('updateManifest merges entries and keeps others', () => {
  const s = sandbox();
  updateManifest('a', { url: 'u', fetchedAt: 't', rows: 1, licence: 'l', status: 'ok' }, s.manifestPath);
  updateManifest('b', { url: 'u2', fetchedAt: 't', rows: 2, licence: 'l', status: 'flag', note: 'n' }, s.manifestPath);
  const m = JSON.parse(fs.readFileSync(s.manifestPath, 'utf8'));
  assert.deepEqual(Object.keys(m.sources), ['a', 'b']);
});

test('appendFlag adds one FLAG line at the bottom of the agri section, once', () => {
  const s = sandbox();
  appendFlag('psd', 'HTTP 404', s.log, '2026-12-09');
  appendFlag('psd', 'HTTP 404', s.log, '2026-12-09');
  appendFlag('fert', 'empty response', s.log, '2026-12-09');
  const t = fs.readFileSync(s.log, 'utf8');
  assert.equal((t.match(/FLAG/g) || []).length, 2);
  const iTask = t.indexOf('Task 1'), iFlag = t.indexOf('FLAG'), iNext = t.indexOf('## 2026-11-30');
  assert.ok(iTask < iFlag && iFlag < iNext, 'FLAG lines sit inside the 2026-12-09 agri section, after its last bullet');
  assert.ok(t.startsWith('# Build log\n\n## 2026-12-07'), 'top of the file untouched');
});

test('appendFlag creates the dated agri section below the newest entry when missing', () => {
  const s = sandbox();
  appendFlag('psd', 'HTTP 404', s.log, '2026-12-15');
  const t = fs.readFileSync(s.log, 'utf8');
  const heads = [...t.matchAll(/^## .*$/gm)].map((m) => m[0]);
  assert.deepEqual(heads.slice(0, 3), ['## 2026-12-07 · Weekly refresh', '## 2026-12-15 · agri page', '## 2026-12-09 · agri page']);
});

test('writeDerived writes pretty JSON, creating folders', () => {
  const s = sandbox();
  const p = path.join(s.dir, 'sub/y.json');
  writeDerived(p, { a: 1 });
  assert.equal(fs.readFileSync(p, 'utf8'), '{\n  "a": 1\n}\n');
});

// ---- zip reader: build zips in the test (stored and deflated entries) so no fixture binary is needed
function makeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data, deflate } of entries) {
    const raw = Buffer.from(data), body = deflate ? zlib.deflateRawSync(raw) : raw, nm = Buffer.from(name);
    const crc = zlib.crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm);
    offset += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('zip reader lists and extracts stored and deflated entries', () => {
  const z = makeZip([{ name: 'a.csv', data: 'x,y\n1,2\n'.repeat(50), deflate: true }, { name: 'dir/b.txt', data: 'plain' }]);
  assert.deepEqual(listZip(z), ['a.csv', 'dir/b.txt']);
  assert.equal(readZipEntry(z, 'a.csv').toString(), 'x,y\n1,2\n'.repeat(50));
  assert.equal(readZipEntry(z, 'dir/b.txt').toString(), 'plain');
});

test('zip reader rejects a missing entry, a non-zip, and a corrupt entry', () => {
  const z = makeZip([{ name: 'a.csv', data: 'hello hello hello', deflate: true }]);
  assert.throws(() => readZipEntry(z, 'nope.csv'), /nope\.csv.*not in zip.*a\.csv/);
  assert.throws(() => listZip(Buffer.from('<html>not a zip</html>')), /not a zip/i);
  const bad = Buffer.from(z); bad[bad.indexOf('a.csv') + 5 + 3] ^= 0xff; // flip a byte of the deflate body
  assert.throws(() => readZipEntry(bad, 'a.csv'));
});

test('fetchOrFlag with binary:true hands parse the Buffer', async () => {
  const s = sandbox();
  const z = makeZip([{ name: 'a.csv', data: 'r1\nr2\nr3\n', deflate: true }]);
  await withFetch(() => new Response(z), async () => {
    const r = await fetchOrFlag(base(s, { binary: true, parse: (buf) => parseRows(readZipEntry(buf, 'a.csv').toString()) }));
    assert.equal(r.rows, 3);
  });
});
