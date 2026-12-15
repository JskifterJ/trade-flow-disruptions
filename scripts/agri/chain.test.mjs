// Pure chain functions (agri-chain.js is a classic browser script assigning globalThis.AgriChain).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../../agri-chain.js', import.meta.url), 'utf8'), ctx);
const { commonQuarters, stepCosts, quarterEnd, tariffAt, withTariff, oceanDelta } = ctx.AgriChain;
const SOY = JSON.parse(fs.readFileSync(new URL('../../data/agri/soycost.json', import.meta.url), 'utf8'));
const AGRI = JSON.parse(fs.readFileSync(new URL('../../data/agri.json', import.meta.url), 'utf8'));
const J = (x) => JSON.parse(JSON.stringify(x)); // objects built inside the vm context are cross-realm
const us = SOY.routes['us-davenport'];
const usTariff = AGRI.tariffs.chinaOnUsSoy;

test('commonQuarters › ascending, ends at the earliest last quarter of the listed routes', () => {
  const q = commonQuarters(SOY, ['us-davenport', 'br-mt-santos-truck']);
  assert.equal(q[q.length - 1], '2025Q4');
  assert.deepEqual(J(q), [...q].sort());
});
test('stepCosts returns null steps for a missing quarter', () => {
  assert.equal(stepCosts(us, '2026Q2'), null);
});
test('stepCosts us 2025Q4 equals the Task 1 values', () => {
  assert.deepEqual(J(stepCosts(us, '2025Q4')), { q: '2025Q4', farm: 376.26, truck: 16.31, barge: 34.13, rail: null, ocean: 55.32, landed: 482.02, landedIsSum: true });
});
test('quarterEnd', () => {
  assert.equal(quarterEnd('2025Q4'), '2025-12-31');
  assert.equal(quarterEnd('2026Q1'), '2026-03-31');
  assert.equal(quarterEnd('2025Q2'), '2025-06-30');
  assert.equal(quarterEnd('2025Q3'), '2025-09-30');
});
test('tariffAt returns null before the series', () => {
  assert.equal(tariffAt(usTariff, '2024-12-31'), null);
});
test('tariffAt on the day a rate starts returns it; the day before returns the previous', () => {
  assert.equal(tariffAt(usTariff, '2025-11-10').ratePct, 13);
  assert.equal(tariffAt(usTariff, '2025-11-09').ratePct, 23);
});
test('tariffAt does not depend on series order', () => {
  assert.equal(tariffAt([...usTariff].reverse(), '2025-11-09').ratePct, 23);
});
test('withTariff', () => {
  assert.equal(withTariff(482.02, 13), 544.68);
});
test('withTariff is null without a landed cost or a rate (never $0)', () => {
  for (const [landed, rate] of [[null, 13], [482.02, null], [undefined, 13], [482.02, undefined], [NaN, 13], [482.02, Infinity], ['482', 13]]) {
    assert.equal(withTariff(landed, rate), null, `withTariff(${landed}, ${rate})`);
  }
});
test('oceanDelta with no route', () => {
  assert.deepEqual(J(oceanDelta({ allOpenUsdT: 40, currentUsdT: null, closed: ['panama', 'cape'] })), { kind: 'noroute' });
  assert.deepEqual(J(oceanDelta({ allOpenUsdT: 40, currentUsdT: 40, closed: [] })), { kind: 'none' });
  assert.deepEqual(J(oceanDelta({ allOpenUsdT: 40, currentUsdT: 52.5, closed: ['panama'] })), { kind: 'extra', usdT: 12.5, closed: ['panama'] });
});
