// Unit tests for the fetcher library: FLAG handling (Review Focus 1), asOf, manifest, build log, zip reading.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fetchOrFlag, updateManifest, appendFlag, writeDerived, readZipEntry, listZip, readXlsx } from './lib.mjs';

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

// ---- Task 6 hardening (carried from the Task 5 review)
test('a throwing count() or asOf() is a FLAG, not an unhandled rejection', async () => {
  for (const extra of [{ count: () => { throw new Error('count boom'); } }, { asOf: () => { throw new Error('asOf boom'); } }]) {
    const s = sandbox();
    await withFetch(() => new Response('a\nb\n'), async (code) => {
      const r = await fetchOrFlag(base(s, extra));
      assert.equal(r.status, 'flag');
      assert.match(r.note, /boom/);
      assert.equal(code(), 1);
    });
    assert.equal(fs.existsSync(s.out), false);
    assert.equal(JSON.parse(fs.readFileSync(s.manifestPath, 'utf8')).sources.demo.status, 'flag');
    assert.match(fs.readFileSync(s.log, 'utf8'), /FLAG.*demo.*boom/);
  }
});

test('a disk error while writing the output is a FLAG and leaves the old file', async () => {
  const s = sandbox();
  fs.writeFileSync(s.out, '{"old":true}\n');
  const real = fs.renameSync;
  fs.renameSync = (a, b) => { if (b === s.out) throw new Error('ENOSPC: no space left'); return real(a, b); };
  try {
    await withFetch(() => new Response('a\nb\n'), async (code) => {
      const r = await fetchOrFlag(base(s));
      assert.equal(r.status, 'flag');
      assert.match(r.note, /ENOSPC/);
      assert.equal(code(), 1);
    });
  } finally { fs.renameSync = real; }
  assert.equal(fs.readFileSync(s.out, 'utf8'), '{"old":true}\n');
  assert.deepEqual(fs.readdirSync(s.dir).filter((f) => f.includes('.tmp')), [], 'no temp file left behind');
});

test('metadata wins over parsed data with the same key names', async () => {
  const s = sandbox();
  await withFetch(() => new Response('a\nb\n'), async () => {
    await fetchOrFlag(base(s, { parse: () => ({ source: 'evil', licence: 'none', asOf: '1999-01-01', fetchedAt: 'x', rows: [1, 2] }), count: (d) => d.rows.length, asOf: () => '2026-11-01' }));
  });
  const j = JSON.parse(fs.readFileSync(s.out, 'utf8'));
  assert.equal(j.source, 'https://example.test/x.csv');
  assert.equal(j.licence, 'CC BY 4.0');
  assert.equal(j.asOf, '2026-11-01');
  assert.match(j.fetchedAt, /^\d{4}-\d\d-\d\dT/);
});

test('a hung server is a FLAG after the timeout', async () => {
  const s = sandbox();
  // AbortSignal.timeout timers are unref'd (a real socket keeps the loop alive), so hold it open here
  const hang = (u, o) => new Promise((_, rej) => { const keep = setTimeout(() => {}, 2000); o?.signal?.addEventListener('abort', () => { clearTimeout(keep); rej(o.signal.reason); }); });
  await withFetch(hang, async (code) => {
    const r = await fetchOrFlag(base(s, { timeoutMs: 20 }));
    assert.equal(r.status, 'flag');
    assert.match(r.note, /timed? ?out|abort/i);
    assert.equal(code(), 1);
  });
});

test('writeDerived is atomic: temp file in the same folder, renamed into place', () => {
  const s = sandbox();
  const seen = [];
  const real = fs.renameSync;
  fs.renameSync = (a, b) => { seen.push([path.dirname(a), path.dirname(b), fs.existsSync(a)]); return real(a, b); };
  try { writeDerived(s.out, { a: 1 }); } finally { fs.renameSync = real; }
  assert.deepEqual(seen, [[s.dir, s.dir, true]]);
  assert.deepEqual(fs.readdirSync(s.dir).filter((f) => f.includes('.tmp')), []);
});

test('on a flag the manifest keeps the previous fetchedAt and records lastAttempt', async () => {
  const s = sandbox();
  await withFetch(() => new Response('a\nb\n'), () => fetchOrFlag(base(s)));
  const first = JSON.parse(fs.readFileSync(s.manifestPath, 'utf8')).sources.demo;
  await new Promise((r) => setTimeout(r, 15));
  await withFetch(() => new Response('', { status: 500 }), () => fetchOrFlag(base(s)));
  const m = JSON.parse(fs.readFileSync(s.manifestPath, 'utf8')).sources.demo;
  assert.equal(m.status, 'flag');
  assert.equal(m.fetchedAt, first.fetchedAt);
  assert.ok(m.lastAttempt > first.fetchedAt, 'lastAttempt is the failed attempt time');
  assert.equal(m.rows, first.rows);
  await withFetch(() => new Response('a\nb\n'), () => fetchOrFlag(base(s)));
  assert.equal(JSON.parse(fs.readFileSync(s.manifestPath, 'utf8')).sources.demo.lastAttempt, undefined, 'an ok run clears lastAttempt');
});

test('url may be an async resolver; a throw in it is a FLAG', async () => {
  const s = sandbox();
  await withFetch(() => new Response('a\nb\n'), async () => {
    const r = await fetchOrFlag(base(s, { url: async () => 'https://example.test/2026-12.csv' }));
    assert.equal(r.status, 'ok');
  });
  assert.equal(JSON.parse(fs.readFileSync(s.out, 'utf8')).source, 'https://example.test/2026-12.csv');
  const s2 = sandbox();
  await withFetch(() => new Response('a\nb\n'), async (code) => {
    const r = await fetchOrFlag(base(s2, { url: async () => { throw new Error('no xlsx link on the page'); } }));
    assert.equal(r.status, 'flag');
    assert.match(r.note, /no xlsx link/);
    assert.equal(code(), 1);
  });
  assert.equal(JSON.parse(fs.readFileSync(s2.manifestPath, 'utf8')).sources.demo.status, 'flag');
});

// ---- xlsx reader: a minimal workbook built in the test
function makeXlsx() {
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c></row>
<row r="3"><c r="A3" s="2"/><c r="B3" t="s"><v>1</v></c><c r="AA3"><v>12.5</v></c><c r="AB3" t="inlineStr"><is><t>inline &amp; ok</t></is></c></row>
<row r="4" spans="1:2"/>
<row r="5"><c r="A5" t="s"><v>2</v></c><c r="B5"><v>1e3</v></c></row>
</sheetData></worksheet>`;
  return makeZip([
    { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Other" sheetId="1" r:id="rId1"/><sheet name="Monthly &amp; Prices" sheetId="2" r:id="rId2"/></sheets></workbook>', deflate: true },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="x" Target="worksheets/sheet2.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: '<sst><si><t>Title</t></si><si><r><t>Soy</t></r><r><t xml:space="preserve">beans </t></r></si><si><t>2026M11</t></si></sst>', deflate: true },
    { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData/></worksheet>' },
    { name: 'xl/worksheets/sheet2.xml', data: sheet, deflate: true },
  ]);
}
test('readXlsx returns rows as arrays: shared strings, rich text, numbers, inline strings, gaps', () => {
  const rows = readXlsx(makeXlsx(), 'Monthly & Prices');
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0], ['Title']);
  assert.equal(rows[1].length, 0);
  assert.equal(rows[2][1], 'Soybeans ');
  assert.equal(rows[2][26], 12.5);
  assert.equal(rows[2][27], 'inline & ok');
  assert.equal(rows[2][0], undefined);
  assert.deepEqual(rows[3], []);
  assert.deepEqual([rows[4][0], rows[4][1]], ['2026M11', 1000]);
});
test('readXlsx throws on a missing sheet and on a non-zip', () => {
  assert.throws(() => readXlsx(makeXlsx(), 'Nope'), /sheet "Nope" not in workbook/);
  assert.throws(() => readXlsx(Buffer.from('<html/>'), 'x'), /not a zip/i);
});

test('a body that stalls after the headers is a FLAG after the timeout', async () => {
  const s = sandbox();
  const stall = (u, o) => {
    const keep = setTimeout(() => {}, 2000); // AbortSignal.timeout is unref'd; hold the loop open
    const body = new ReadableStream({ start(c) { o.signal.addEventListener('abort', () => { clearTimeout(keep); c.error(o.signal.reason); }); } });
    return Promise.resolve(new Response(body));
  };
  await withFetch(stall, async (code) => {
    const r = await fetchOrFlag(base(s, { timeoutMs: 20 }));
    assert.equal(r.status, 'flag');
    assert.match(r.note, /timed? ?out|abort/i);
    assert.equal(code(), 1);
  });
  assert.equal(JSON.parse(fs.readFileSync(s.manifestPath, 'utf8')).sources.demo.status, 'flag');
});
