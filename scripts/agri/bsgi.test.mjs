// Unit tests for the Black Sea Grain Initiative CSV parser (committed sample of real rows).
// The full-file totals (32.86 Mt, 1,144 cargo lines) are asserted by bsgi.mjs itself in the live run.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseBsgi } from './bsgi.mjs';

const csv = fs.readFileSync(new URL('./fixtures/bsgi-sample.csv', import.meta.url), 'utf8');

test('parseBsgi › totals, cargo lines and distinct voyages', () => {
  const r = parseBsgi(csv);
  assert.equal(r.cargoLines, 6);
  assert.equal(r.voyages, 4, 'cargo lines of one vessel call share an outbound sequence');
  assert.equal(r.total_t, r.byCommodity.reduce((s, [, t]) => s + t, 0));
  assert.equal(r.total_t, r.months.reduce((s, m) => s + m.t, 0));
  assert.ok(r.total_t > 100_000 && r.total_t < 400_000);
});
test('parseBsgi › "15,553" style tonnage is read; commodities sorted high to low', () => {
  const r = parseBsgi(csv);
  assert.ok(r.byCommodity.every((c, i, a) => i === 0 || a[i - 1][1] >= c[1]));
  assert.ok(r.byCommodity.every(([, t]) => Number.isInteger(t) && t > 0));
});
test('parseBsgi › months are by departure date (dd/mm/yyyy), ascending, with per-commodity tonnes', () => {
  const r = parseBsgi(csv);
  assert.deepEqual(r.months.map((m) => m.month), ['2022-08', '2023-07']);
  assert.equal(r.first, '2022-08-01');
  assert.equal(r.last, '2023-07-16');
  for (const m of r.months) assert.equal(m.t, Object.values(m.byCommodity).reduce((s, t) => s + t, 0));
});
test('parseBsgi › a changed shape throws (FLAG)', () => {
  assert.throws(() => parseBsgi('<html>nope</html>'), /column "Outbound Sequence" missing/);
  assert.throws(() => parseBsgi(csv.replace('16/07/2023', '2023-07-16')), /departure date/);
  assert.throws(() => parseBsgi(csv.replace('"23,031"', 'n/a')), /tonnage/);
  assert.throws(() => parseBsgi(csv.split('\n')[0] + '\n'), /no rows/);
});
