// Pure voyage functions (agri-voyage.js is a classic browser script assigning globalThis.AgriVoyage, Ruling 2).
// Tolls come from the committed tariff in data/agri.json; tests compute expectations from that tariff's shape,
// they do not pin live source values except the documented ACP worked example (Super: fixed + dwt * rate).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../../agri-voyage.js', import.meta.url), 'utf8'), ctx);
const { voyageCost, panamaToll, rateFor } = ctx.AgriVoyage;
const AGRI = JSON.parse(fs.readFileSync(new URL('../../data/agri.json', import.meta.url), 'utf8'));
const T = AGRI.voyage.panamaToll;

test('panamaToll › Super laden = fixed + dwt × per-dwt from the tariff table', () => {
  const s = T.sizes.super;
  assert.equal(panamaToll({ dwt: 82000, size: 'super', laden: true }, T), s.fixedUsd + 82000 * s.perDwtUsd);
});
test('panamaToll › ballast is the tariff ballast factor of the laden toll', () => {
  const laden = panamaToll({ dwt: 82000, size: 'super', laden: true }, T);
  assert.equal(panamaToll({ dwt: 82000, size: 'super', laden: false }, T), laden * T.ballastFactor);
  assert.equal(T.ballastFactor, 0.85);
});
test('panamaToll › every size class uses its own fixed fee and rate; unknown size throws', () => {
  for (const [k, v] of Object.entries(T.sizes)) assert.equal(panamaToll({ dwt: 10000, size: k, laden: true }, T), v.fixedUsd + 10000 * v.perDwtUsd);
  assert.throws(() => panamaToll({ dwt: 1, size: 'cape', laden: true }, T), /size/);
});
test('voyageCost › days = nm / (24 × speed)', () => {
  const r = voyageCost({ nm: 12480, speedKn: 13, hireUsdDay: 0, bunkerUsdT: 0, consumptionTDay: 0, dwt: 82000, cargoT: 70000, tollUsd: 0 });
  assert.equal(r.days, 12480 / (24 * 13));
  assert.equal(r.freightUsdT, 0);
});
test('voyageCost › freight = (hire + fuel) × days + toll, per tonne of cargo', () => {
  const a = { nm: 7200, speedKn: 12.5, hireUsdDay: 15000, bunkerUsdT: 800, consumptionTDay: 28, dwt: 82000, cargoT: 70000, tollUsd: 100000 };
  const r = voyageCost(a);
  const days = 7200 / (24 * 12.5);
  assert.ok(Math.abs(r.freightUsdT - ((15000 + 800 * 28) * days + 100000) / 70000) < 1e-9);
  assert.ok(voyageCost({ ...a, tollUsd: 0 }).freightUsdT < r.freightUsdT);
  assert.ok(voyageCost({ ...a, speedKn: 10 }).days > r.days);
});
const RR = [
  { from: 'us-gulf', to: 'china-north', usdPerT: 77, nm: 11000, source: 's1' },
  { from: 'santos', to: 'china-north', usdPerT: 47.5, nm: 10500, approx: true, routeLabel: 'Brazil → China', source: 's2' },
];
test('rateFor › exact sourced rate is returned as is, not approximate', () => {
  const r = rateFor('us-gulf', 'china-north', RR, 11000);
  assert.deepEqual([r.usdPerT, r.approx], [77, false]);
  assert.match(r.basis, /s1/);
});
test('rateFor › a rate marked approx in the data (country-level route) stays approx and shows its route label', () => {
  const r = rateFor('santos', 'china-north', RR, 10500);
  assert.equal(r.approx, true);
  assert.match(r.basis, /Brazil → China/);
});
test('rateFor › no exact rate: nearest sourced rate scaled by distance, approx', () => {
  const r = rateFor('us-gulf', 'japan', RR, 8800);
  assert.equal(r.approx, true);
  // nearest in distance is the 10,500 nm rate; scaled linearly
  assert.ok(Math.abs(r.usdPerT - 47.5 * 8800 / 10500) < 1e-9);
});
test('rateFor › no distance-annotated rates: null', () => {
  assert.equal(rateFor('a', 'b', [{ from: 'x', to: 'y', usdPerT: 1, source: 's' }], 100), null);
});
