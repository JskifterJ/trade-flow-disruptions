// Unit cases for validateAgri / agriRouter: each mutates a deep copy of data/agri.json and
// expects one error substring. Legs and hubs are picked by kind/id, not by position, so the
// cases survive content changes. Run: node --test scripts/agri/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateAgri, agriRouter, collect } from '../validate.mjs';

const BASE = JSON.parse(fs.readFileSync(new URL('../../data/agri.json', import.meta.url), 'utf8'));
const copy = () => structuredClone(BASE);
const errorsOf = (D) => collect(() => validateAgri(D)).errors;
const flowLeg = (D) => D.legs.find((l) => l.kind === 'flow');
const directionLeg = (D) => D.legs.find((l) => l.kind === 'direction');
// US Gulf → China is cut off only when every passage out of the Atlantic towards Asia is closed:
// Panama, the Cape, and the Red Sea (the Suez route reaches Asia through Bab-el-Mandeb).
const US_CHINA_CLOSED = ['panama', 'cape', 'redsea'];

test('data/agri.json is valid, has 30–40 legs and is fully routable', () => {
  const { result, errors } = collect(() => validateAgri(copy()));
  assert.deepEqual(errors, []);
  assert.ok(result.legs >= 30 && result.legs <= 40, `${result.legs} legs`);
  assert.ok(result.flowLegs > 0 && result.directionLegs > 0);
  assert.ok(result.routable > 0);
});

const cases = [
  ['flow leg without mt', (D) => { delete flowLeg(D).mt; }, 'needs mt'],
  ['direction leg with mt', (D) => { directionLeg(D).mt = 5; }, 'direction legs carry no mt'],
  ['leg from is not a hub', (D) => { flowLeg(D).from = 'nowhere'; }, 'unknown hub'],
  ['leg via is not a chokepoint', (D) => { flowLeg(D).via = ['nowhere']; }, 'unknown chokepoint'],
  ['leg without reported', (D) => { delete flowLeg(D).reported; }, 'reported'],
  ['leg reported with a bad value', (D) => { flowLeg(D).reported = 'customs'; }, 'reported'],
  ['duplicate leg slug', (D) => { D.legs[1].id = D.legs[0].id; }, 'duplicate'],
  ['event without source', (D) => { delete D.events[0].source; }, 'source'],
  ['hub lat 95', (D) => { D.hubs[0].lat = 95; }, 'lat'],
  ['hub commodities not a list', (D) => { D.hubs.find((h) => h.type === 'export').commodities = 'soy'; }, 'commodities must be a non-empty list'],
  ['unsourced voyage.routeRates row', (D) => { D.voyage.routeRates.push({ from: 'santos', to: 'china-east', usdPerT: 30, date: '2026-01-01' }); }, 'source'],
  ['panamaToll size without perDwtUsd', (D) => { delete D.voyage.panamaToll.sizes.super.perDwtUsd; }, 'panamaToll.sizes.super'],
  ['panamaToll ballastFactor above 1', (D) => { D.voyage.panamaToll.ballastFactor = 1.5; }, 'ballastFactor'],
  ['tariff total not base + additional', (D) => { D.tariffs.chinaOnUsSoy[0].ratePct = 99; }, 'baseRatePct + additionalPct'],
  ['unknown path point', (D) => { flowLeg(D).path.push('atlantis'); }, 'unknown point'],
  ['bad event date', (D) => { D.events[0].date = '28/02/2026'; }, 'date'],
  // a lane straight from the US Gulf into the Pacific bypasses every closed passage
  ['US Gulf → China still routable with its passages closed', (D) => { D.extraLanes.push(['usGulfPt', 'pacN']); }, 'should be cut off'],
  ['leg without year', (D) => { delete directionLeg(D).year; }, 'integer year'],
  // closing a chokepoint must block at least one lane node, or "close X" silently does nothing
  ['chokepoint node not in the lane graph', (D) => { D.extraLanes = D.extraLanes.filter((r) => !r.includes('kerch')); }, 'not a node in the lane graph'],
  ['chokepoint without CHOKE_NODES entry', (D) => { D.chokepoints.push({ ...D.chokepoints[0], id: 'dover', name: 'Dover Strait' }); }, 'CHOKE_NODES'],
  ['required chokepoint missing', (D) => { D.chokepoints = D.chokepoints.filter((c) => c.id !== 'kerch'); }, 'chokepoint kerch'],
  ['rerouted leg without path2026', (D) => { delete D.legs.find((l) => l.status2026 === 'rerouted').path2026; }, 'path2026'],
  ['path2026 on a leg that is not rerouted', (D) => { const l = D.legs.find((x) => x.status2026 === 'normal'); l.path2026 = l.path; }, 'path2026'],
  ['disrupted leg without statusSource', (D) => { delete D.legs.find((l) => l.status2026 === 'disrupted').statusSource; }, 'statusSource'],
  ['event source without a URL', (D) => { D.events[0].source = 'Reuters'; }, 'URL'],
  ['events out of date order', (D) => { D.events.push({ ...D.events[0] }); }, 'date order'],
  ['zone with an unknown kind', (D) => { D.zones[0].kind = 'fog'; }, 'zone kind'],
  // price-drivers diagram (drivers): structure only, every edge between known nodes with a polarity
  ['driver edge to an unknown node', (D) => { D.drivers.edges[0].to = 'moon'; }, 'unknown node'],
  ['driver edge sign "x"', (D) => { D.drivers.edges[0].sign = 'x'; }, 'sign'],
  ['driver loop through two nodes without an edge', (D) => { D.drivers.loops[0].path = ['biofuel', 'tariffs']; }, 'loop'],
  ['driver loop kind contradicts its edge signs', (D) => { const l = D.drivers.loops.find((x) => x.id === 'supply-response'); l.kind = 'reinforcing'; }, 'loop'],
  ['driver node link not an id in agri.html', (D) => { D.drivers.nodes[0].link = '#nowhere'; }, 'link'],
  ['driver node with an unknown reading id', (D) => { D.drivers.nodes.find((n) => n.reading).reading = 'tea-leaves'; }, 'reading'],
  ['driver node without a reading and without a readingNote', (D) => { delete D.drivers.nodes.find((n) => n.reading == null).readingNote; }, 'readingNote'],
  ['driver text with a number but no source', (D) => { const n = D.drivers.nodes.find((x) => !x.source); n.how += ' About 40% of it.'; }, 'source'],
  ['driver node outside the viewBox', (D) => { D.drivers.nodes[0].x = 1200; }, 'viewBox'],
  ['driver node on no loop path and in no loop inputs', (D) => { D.drivers.loops.forEach((l) => { if (l.inputs) l.inputs = l.inputs.filter((x) => x !== 'fx'); }); }, 'not on any loop'],
  ['driver loop input that does not reach the loop', (D) => { D.drivers.loops.find((l) => l.id === 'logistics').inputs.push('biofuel'); }, 'loop input'],
];
for (const [name, mutate, expected] of cases) {
  test(name, () => {
    const D = copy();
    mutate(D);
    const errs = errorsOf(D);
    assert.ok(errs.some((e) => e.includes(expected)), `expected an error containing "${expected}", got ${JSON.stringify(errs)}`);
    assert.ok(!errs.some((e) => e.includes('crashed')));
  });
}

test('the US Gulf → China cut-off check runs on the real data', () => {
  const D = copy();
  assert.ok(D.hubs.some((h) => h.id === 'us-gulf') && D.hubs.some((h) => h.id === 'china-east'), 'hubs us-gulf and china-east must exist, or the check is skipped');
  const R = agriRouter(D);
  assert.ok(R.shortest('us-gulf', 'china-east', new Set()), 'routable with everything open');
  assert.ok(R.shortest('us-gulf', 'china-east', new Set(['panama'])), 'the Cape route still works');
  assert.ok(R.shortest('us-gulf', 'china-east', new Set(['cape'])), 'Panama still works');
  const viaSuez = R.shortest('us-gulf', 'china-east', new Set(['panama', 'cape']));
  assert.ok(viaSuez && viaSuez.nodes.includes('suez') && viaSuez.nodes.includes('babelmandeb'), 'with Panama and the Cape closed the only way is Suez and the Red Sea');
  assert.equal(R.shortest('us-gulf', 'china-east', new Set(US_CHINA_CLOSED)), null);
});

test('agriRouter: Hormuz closed cuts Mesaieed off from India; open route has nm and nodes', () => {
  const R = agriRouter(copy());
  const open = R.shortest('mesaieed', 'india', new Set());
  assert.ok(open.nm > 1000 && open.nodes.includes('hormuz'));
  assert.equal(R.shortest('mesaieed', 'india', new Set(['hormuz'])), null);
  assert.equal(R.shortest('mesaieed', 'nowhere', new Set()), null);
});
