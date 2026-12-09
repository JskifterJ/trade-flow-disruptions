// Unit tests for the PortWatch weekly aggregation and the response parser (small saved sample).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toWeekly, parsePortwatch, CHOKEPOINTS } from './portwatch.mjs';

const days = (from, n, v) => Array.from({ length: n }, (_, i) => [new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10), typeof v === 'function' ? v(i) : v]);

test('toWeekly › ISO weeks start on Monday, value is the mean of the days', () => {
  // 2023-01-02 is a Monday; two full weeks of 7 then 14
  const w = toWeekly([...days('2023-01-02', 7, 7), ...days('2023-01-09', 7, 14)]);
  assert.deepEqual(w, [['2023-01-02', 7], ['2023-01-09', 14]]);
  assert.ok(w.every(([d]) => new Date(d + 'T00:00:00Z').getUTCDay() === 1));
});
test('toWeekly › a Sunday belongs to the week that started the Monday before', () => {
  const w = toWeekly([['2023-01-01', 3], ['2023-01-02', 5]]);
  assert.deepEqual(w.map((r) => r[0]), ['2022-12-26', '2023-01-02']);
});
test('toWeekly › a week with fewer than 7 days is flagged partial (the open last week)', () => {
  const w = toWeekly([...days('2023-01-02', 7, 4), ...days('2023-01-09', 3, 10)]);
  assert.deepEqual(w[0], ['2023-01-02', 4]);
  assert.deepEqual(w[1], ['2023-01-09', 10, true]);
});
test('toWeekly › input order does not matter; means keep two decimals', () => {
  const w = toWeekly([...days('2023-01-02', 7, (i) => (i === 0 ? 1 : 0))].reverse());
  assert.deepEqual(w, [['2023-01-02', 0.14]]);
});

const row = (date, portid, portname, n) => ({ attributes: { date, portid, portname, n_dry_bulk: n, n_total: n * 3 } });
const body = (rows) => JSON.stringify({ features: rows });
const names = Object.fromEntries(CHOKEPOINTS.map((c) => [c.id, c]));
const okBody = (c) => body(days('2023-01-02', 10, 5).map(([d, n]) => row(d, c.portid, c.name, n)));

test('parsePortwatch › one body per chokepoint → weekly dry-bulk series, latest day recorded', () => {
  const r = parsePortwatch(CHOKEPOINTS.map(okBody));
  assert.deepEqual(Object.keys(r.chokepoints), CHOKEPOINTS.map((c) => c.id));
  assert.deepEqual(r.chokepoints.hormuz.weekly, [['2023-01-02', 5], ['2023-01-09', 5, true]]);
  assert.equal(r.chokepoints.panama.portid, names.panama.portid);
  assert.equal(r.latestDay, '2023-01-11');
  assert.deepEqual(r.missing, []);
});
test('parsePortwatch › a chokepoint the layer lacks is listed as missing and skipped, not guessed', () => {
  const bodies = CHOKEPOINTS.map(okBody);
  bodies[CHOKEPOINTS.findIndex((c) => c.id === 'cape')] = body([]);
  const r = parsePortwatch(bodies);
  assert.deepEqual(r.missing, ['cape']);
  assert.ok(!('cape' in r.chokepoints) && 'hormuz' in r.chokepoints);
});
test('parsePortwatch › a changed shape or a renamed id throws (FLAG)', () => {
  const ok = CHOKEPOINTS.map(okBody);
  assert.throws(() => parsePortwatch([JSON.stringify({ error: { code: 400, message: 'bad' } }), ...ok.slice(1)]), /error.*bad/);
  assert.throws(() => parsePortwatch([body([row('2023-01-02', 'chokepoint1', 'Wrong Strait', 1)]), ...ok.slice(1)]), /Wrong Strait/);
  assert.throws(() => parsePortwatch([body([{ attributes: { date: '2023-01-02', portid: 'chokepoint1', portname: 'Suez Canal' } }]), ...ok.slice(1)]), /n_dry_bulk/);
  assert.throws(() => parsePortwatch(ok.slice(1)), /one body per chokepoint/);
});
test('parsePortwatch › a truncated response (exceededTransferLimit) throws (FLAG), it is not read as complete', () => {
  const ok = CHOKEPOINTS.map(okBody);
  const cut = JSON.stringify({ exceededTransferLimit: true, features: days('2023-01-02', 10, 5).map(([d, n]) => row(d, 'chokepoint1', 'Suez Canal', n)) });
  assert.throws(() => parsePortwatch([cut, ...ok.slice(1)]), /truncated.*exceededTransferLimit/);
});
