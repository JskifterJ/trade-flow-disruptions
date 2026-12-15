// Unit tests for the NOAA VHI parser on a saved response (Mato Grosso, cropland mean; weeks 44–52 of every year
// plus 2026 weeks 1–4, to keep the fixture small, so tests pass minWeeks: 9). Values come from the fixture, not
// from the live service, so they never change.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseVhi, parseVhiAll, weekStart, loadRegions } from './vhi.mjs';

const fx = fs.readFileSync(new URL('./fixtures/vhi-sample.txt', import.meta.url), 'utf8');
const MT = { provinceId: 11, province: 'Mato Grosso', country: 'BRA' }, OPT = { minWeeks: 9 };

test('parseVhi › weeks are "YYYY-Www" with VHI; missing (-1) weeks are dropped', () => {
  const r = parseVhi(fx, MT, OPT);
  assert.equal(r.province, 'Mato Grosso');
  assert.deepEqual(r.weeks.find((w) => w[0] === '2026-W48'), ['2026-W48', 53.56]);
  assert.equal(r.last, '2026-W48', '2026 weeks 49–52 are -1 in the file');
  assert.ok(r.weeks.every((w) => /^\d{4}-W\d\d$/.test(w[0]) && w[1] >= 0 && w[1] <= 100));
});
test('parseVhi › the normal is the same-week mean of 1982–2025 (2026 is not in it)', () => {
  const r = parseVhi(fx, MT, OPT);
  const n48 = r.normal.find((x) => x[0] === 48)[1];
  assert.ok(Math.abs(n48 - 45.9) < 0.1, `week 48 normal ${n48}`);
  assert.deepEqual(r.normal.map((x) => x[0]), [1, 2, 3, 4, 44, 45, 46, 47, 48, 49, 50, 51, 52].filter((w) => r.normal.some((x) => x[0] === w)));
});
test('parseVhi › keeps only the last three calendar years of weeks', () => {
  const years = new Set(parseVhi(fx, MT, OPT).weeks.map((w) => w[0].slice(0, 4)));
  assert.deepEqual([...years], ['2024', '2025', '2026']);
});
test('parseVhi › a province whose name differs from agri.json throws "province mismatch"', () => {
  assert.throws(() => parseVhi(fx, { ...MT, province: 'Mato Grosso do Sul' }, OPT), /province mismatch/);
  assert.throws(() => parseVhi(fx, { ...MT, provinceId: 12 }, OPT), /province mismatch/);
  assert.throws(() => parseVhi(fx, { ...MT, country: 'ARG' }, OPT), /province mismatch/);
});
test('parseVhi › Latin-1 bytes and accents compare equal (Goiás)', () => {
  const body = Buffer.from(fx.replace('Province= 11: Mato Grosso', 'Province= 9: Goiás'), 'latin1');
  assert.equal(parseVhi(body, { provinceId: 9, province: 'Goiás', country: 'BRA' }, OPT).province, 'Goiás');
  assert.throws(() => parseVhi(body, { provinceId: 9, province: 'Goias do Sul', country: 'BRA' }, OPT), /province mismatch/);
});
test('parseVhi › a changed shape throws (FLAG): no header, not cropland, new columns, odd values, no rows', () => {
  assert.throws(() => parseVhi('<html>error</html>', MT, OPT), /Province=/);
  assert.throws(() => parseVhi(fx.replace('for cropland area only', 'for all land'), MT, OPT), /cropland/);
  assert.throws(() => parseVhi(fx.replace('TCI, VHI', 'TCI, NDVI'), MT, OPT), /column header/);
  assert.throws(() => parseVhi(fx.replace('2026,48, ', '2026,48,x'), MT, OPT), /unreadable data row/);
  assert.throws(() => parseVhi(fx.replace(/2026,48,([^,]*,){4} 53.56/, (m) => m.replace('53.56', '153.56')), MT, OPT), /outside 0–100/);
  assert.throws(() => parseVhi(fx.split('\n').filter((l) => !/^(<tt><pre>)?\d{4},/.test(l)).join('\n'), MT, OPT), /no data rows/);
  assert.throws(() => parseVhi(fx, MT), /weeks of normal/, 'a response without a full year of weeks is not a full record');
});
test('parseVhiAll › names the region whose province mismatches', () => {
  const regions = [{ id: 'mato-grosso', ...MT }, { id: 'goias', provinceId: 9, province: 'Goiás', country: 'BRA' }];
  assert.throws(() => parseVhiAll([fx, fx], regions, OPT), /^Error: goias: province mismatch/);
});
test('weekStart › ISO week to its Monday', () => {
  assert.equal(weekStart('2026-W48'), '2026-11-23');
  assert.equal(weekStart('2026-W01'), '2025-12-29');
});
test('agri.json regions › 15 regions, each with a NOAA country, id and province name', () => {
  const rs = loadRegions();
  assert.equal(rs.length, 15);
  assert.ok(rs.every((r) => /^[A-Z]{3}$/.test(r.country) && Number.isInteger(r.provinceId) && r.province));
  assert.equal(new Set(rs.map((r) => `${r.country}-${r.provinceId}`)).size, 15);
});
