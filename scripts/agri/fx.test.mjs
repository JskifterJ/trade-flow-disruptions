// Unit tests for the FRED DEXBZUS (BRL per USD) CSV parser on a saved extract.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseFredCsv } from './fx.mjs';

const fx = fs.readFileSync(new URL('./fixtures/dexbzus.csv', import.meta.url), 'utf8');
const pts = (text, o) => parseFredCsv(text, o).series.brlPerUsd.points;

test('parseFredCsv › monthly mean of daily values, 4 dp', () => {
  const p = pts(fx.replace(/2026-12-01.*\n2026-12-02.*\n/, ''));
  assert.deepEqual(p.at(-1), ['2026-12', 5.6455]);
  const r = parseFredCsv(fx);
  assert.equal(r.series.brlPerUsd.unit, 'BRL per USD');
  assert.equal(r.series.brlPerUsd.basis, 'monthly mean of daily noon buying rates');
});
test('parseFredCsv › "." and empty rows (holidays) are skipped', () => {
  const p = pts(fx);
  assert.deepEqual(p.find((x) => x[0] === '2015-01'), ['2015-01', 2.66]);
  assert.ok(p.every((x) => Number.isFinite(x[1])));
});
test('parseFredCsv › from drops earlier months', () => {
  assert.equal(pts(fx)[0][0], '2015-01');
  assert.equal(pts(fx, { from: '2026-12' }).length, 1);
});
test('parseFredCsv › a month with no valid day is omitted', () => {
  assert.ok(!pts(fx).some((x) => x[0] === '2026-10'));
});
test('parseFredCsv › wrong header throws (FLAG)', () => {
  assert.throws(() => parseFredCsv('DATE,FOO\n2026-12-01,5.5\n'), /DEXBZUS/);
});
test('parseFredCsv › a non-numeric value throws (FLAG)', () => {
  assert.throws(() => parseFredCsv('observation_date,DEXBZUS\n2026-12-01,abc\n'), /DEXBZUS/);
});
