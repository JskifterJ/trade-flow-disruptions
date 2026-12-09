// Unit cases for validateAgri / agriRouter: each mutates a deep copy of data/agri.json and
// expects one error substring. Run: node --test scripts/agri/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateAgri, agriRouter, collect } from '../validate.mjs';

const BASE = JSON.parse(fs.readFileSync(new URL('../../data/agri.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(BASE);
const errorsOf = (D) => collect(() => validateAgri(D)).errors;

// Adds a US Gulf export hub, with its own leg to China. `bypass` adds a lane that avoids Panama and the Cape.
function withUsGulf(D, { bypass = false } = {}) {
  D.points.nola = [29.0, -89.0, 'Off New Orleans'];
  D.points.colon = [9.4, -79.9, 'Colon, Panama'];
  D.points.panamaPac = [8.9, -79.5, 'Panama Pacific side'];
  D.points.pacMid = [28.0, -160.0, 'Mid Pacific'];
  D.points.atl = [-5.0, -20.0, 'South Atlantic'];
  D.hubs.push({ id: 'us-gulf', name: 'US Gulf', country: 'United States', lat: 29.1, lon: -89.1, type: 'export', commodities: ['soy'], note: 'test hub', source: 'test' });
  D.legs.push({ id: 'usgulf-china-soy', commodity: 'soy', kind: 'flow', from: 'us-gulf', to: 'china-east',
    path: ['nola', 'colon', 'panamaPac', 'pacMid', 'shanghai'], via: [], mt: 1, year: 2024, reported: 'exporter', status2026: 'normal',
    statusText: 'test', days: '≈ 30', why: 'test', source: 'test' });
  D.extraLanes.push(['nola', 'atl', 'capeS']);
  if (bypass) D.extraLanes.push(['nola', 'pacMid']);
  return D;
}

test('seed data is valid and fully routable', () => {
  const { result, errors } = collect(() => validateAgri(copy()));
  assert.deepEqual(errors, []);
  assert.equal(result.legs, 4);
  assert.ok(result.routable > 0);
});

const cases = [
  ['flow leg without mt', (D) => { delete D.legs[0].mt; }, 'needs mt'],
  ['direction leg with mt', (D) => { D.legs[3].mt = 5; }, 'direction legs carry no mt'],
  ['leg from is not a hub', (D) => { D.legs[0].from = 'nowhere'; }, 'unknown hub'],
  ['leg via is not a chokepoint', (D) => { D.legs[0].via = ['nowhere']; }, 'unknown chokepoint'],
  ['leg without reported', (D) => { delete D.legs[0].reported; }, 'reported'],
  ['leg reported with a bad value', (D) => { D.legs[0].reported = 'customs'; }, 'reported'],
  ['duplicate leg slug', (D) => { D.legs[1].id = D.legs[0].id; }, 'duplicate'],
  ['event without source', (D) => { delete D.events[0].source; }, 'source'],
  ['hub lat 95', (D) => { D.hubs[0].lat = 95; }, 'lat'],
  ['unsourced voyage.routeRates row', (D) => { D.voyage.routeRates.push({ from: 'santos', to: 'china-east', usdPerT: 30, date: '2026-01-01' }); }, 'source'],
  ['unknown path point', (D) => { D.legs[0].path.push('atlantis'); }, 'unknown point'],
  ['bad event date', (D) => { D.events[0].date = '28/02/2026'; }, 'date'],
  ['US Gulf → China still routable with Panama and the Cape closed', (D) => withUsGulf(D, { bypass: true }), 'should be cut off'],
];
for (const [name, mutate, expected] of cases) {
  test(name, () => {
    const D = copy();
    mutate(D);
    const errs = errorsOf(D);
    assert.ok(errs.some((e) => e.includes(expected)), `expected an error containing "${expected}", got ${JSON.stringify(errs)}`);
  });
}

test('US Gulf → China is cut off with Panama and the Cape closed, routable otherwise', () => {
  const D = withUsGulf(copy());
  assert.deepEqual(errorsOf(D), []);
  const R = agriRouter(D);
  assert.ok(R.shortest('us-gulf', 'china-east', new Set()));
  assert.ok(R.shortest('us-gulf', 'china-east', new Set(['panama'])), 'the Cape lane still works');
  assert.ok(R.shortest('us-gulf', 'china-east', new Set(['cape'])), 'Panama still works');
  assert.equal(R.shortest('us-gulf', 'china-east', new Set(['panama', 'cape'])), null);
});

test('agriRouter: Hormuz closed cuts Mesaieed off from India; open route has nm and nodes', () => {
  const R = agriRouter(copy());
  const open = R.shortest('mesaieed', 'india', new Set());
  assert.ok(open.nm > 1000 && open.nodes.includes('hormuz'));
  assert.equal(R.shortest('mesaieed', 'india', new Set(['hormuz'])), null);
  assert.equal(R.shortest('mesaieed', 'nowhere', new Set()), null);
});
