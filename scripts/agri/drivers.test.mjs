// Price-driver readings (agri-drivers.js is a classic browser script assigning globalThis.AgriDrivers).
// Readings are descriptive only: a value, its date and source, never a direction for price.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.runInNewContext(fs.readFileSync(new URL('../../agri-drivers.js', import.meta.url), 'utf8'), ctx);
const { READINGS, SOURCES, reading, stocksToUse } = ctx.AgriDrivers;
const load = (f) => JSON.parse(fs.readFileSync(new URL(`../../data/${f}`, import.meta.url), 'utf8'));
const AGRI = load('agri.json');
const DATA = {
  agri: AGRI, prices: load('agri/prices.json'), psd: load('agri/psd.json'), fx: load('agri/fx.json'),
  freight: load('agri/freight.json'), rivers: load('agri/rivers.json'), vhi: load('agri/vhi.json'),
  usdm: load('agri/usdm.json'), chokepoints: load('agri/chokepoints.json'),
};
const MANIFEST = load('agri/manifest.json');
const CROPS = ['soy', 'corn', 'wheat'];
const nodes = AGRI.drivers.nodes;
const DIRECTION = /\b(bullish|bearish|up|down|rise|fall)\b/i;
const DATE = /^(\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|\d{4}\/\d{2})$/;
const cropsOf = (n) => n.commodities ?? CROPS;

test('stocksToUse › ending stocks ÷ domestic consumption, as a % to 1 dp', () => {
  const bal = { endingStocks: { '2025/26': 120 }, domesticConsumption: { '2025/26': 400 } };
  assert.equal(stocksToUse(bal, '2025/26'), 30.0);
  assert.equal(stocksToUse({ endingStocks: { '2025/26': 125.11 }, domesticConsumption: { '2025/26': 433.634 } }, '2025/26'), 28.9);
});
test('stocksToUse is null for a missing year or zero use (never NaN or Infinity)', () => {
  assert.equal(stocksToUse({ endingStocks: { '2025/26': 120 }, domesticConsumption: { '2025/26': 400 } }, '2026/27'), null);
  assert.equal(stocksToUse({ endingStocks: { '2025/26': 120 }, domesticConsumption: { '2025/26': 0 } }, '2025/26'), null);
  assert.equal(stocksToUse(undefined, '2025/26'), null);
});

test('every node with a reading id has a READINGS function and a manifest mapping', () => {
  for (const n of nodes) {
    if (n.reading == null) continue;
    assert.equal(typeof READINGS[n.reading], 'function', `node ${n.id}: READINGS.${n.reading}`);
    assert.ok(Array.isArray(SOURCES[n.reading]), `node ${n.id}: SOURCES.${n.reading}`);
  }
});
test('reading returns state ok for every node and allowed crop against the committed data', () => {
  for (const n of nodes.filter((x) => x.reading)) {
    for (const c of cropsOf(n)) {
      const r = reading(n.reading, DATA, c, MANIFEST);
      assert.equal(r.state, 'ok', `${n.id} / ${c}: ${JSON.stringify(r)}`);
      assert.ok(typeof r.value === 'string' && r.value.length > 0, `${n.id} / ${c}: value`);
      assert.match(r.date, DATE, `${n.id} / ${c}: date ${r.date}`);
      assert.match(r.source, /https?:\/\//, `${n.id} / ${c}: source needs a URL`);
      assert.ok(typeof r.licence === 'string' && r.licence.length > 0, `${n.id} / ${c}: licence`);
      assert.ok(!/NaN|undefined|Infinity/.test(r.value + (r.context ?? '')), `${n.id} / ${c}: ${r.value} ${r.context}`);
    }
  }
});
test('a reading outside a node’s commodities is none, not a wrong number', () => {
  assert.deepEqual({ ...reading('tariff', DATA, 'corn', MANIFEST) }, { state: 'none' });
});

test('reading for a flagged source', () => {
  const m = structuredClone(MANIFEST);
  m.sources['fred-dexbzus'] = { ...m.sources['fred-dexbzus'], status: 'flag', note: 'FRED returned an empty CSV' };
  const r = reading('fx', DATA, 'soy', m);
  assert.equal(r.state, 'flagged');
  assert.equal(r.note, 'FRED returned an empty CSV');
  const none = reading('fx', { ...DATA, fx: undefined }, 'soy', MANIFEST);
  assert.ok(['flagged', 'none'].includes(none.state), JSON.stringify(none));
  assert.ok(['flagged', 'none'].includes(reading('fx', undefined, 'soy', undefined).state));
  for (const id of Object.keys(READINGS)) assert.doesNotThrow(() => reading(id, {}, 'soy', undefined), id);
});
test('a flagged manifest entry without a note still says so', () => {
  const m = structuredClone(MANIFEST);
  m.sources.psd.status = 'flag'; delete m.sources.psd.note;
  const r = reading('stocksToUse', DATA, 'soy', m);
  assert.equal(r.state, 'flagged');
  assert.ok(r.note.length > 0);
});

test('fx reading never presents a partial month as a full month', () => {
  const fx = { ...DATA.fx, latestDay: '2026-12-04', series: { brlPerUsd: { ...DATA.fx.series.brlPerUsd, points: [['2026-10', 5.1298], ['2026-11', 5.6744], ['2026-12', 5.6118]] } } };
  const r = reading('fx', { ...DATA, fx }, 'soy', MANIFEST);
  assert.equal(r.date, '2026-11');
  assert.match(r.value, /5\.67/);
  const full = { ...fx, latestDay: '2026-12-31', fetchedAt: '2027-01-02T07:00:00.000Z' };
  assert.equal(reading('fx', { ...DATA, fx: full }, 'soy', MANIFEST).date, '2026-12');
});
test('fx reading › a complete month whose last rate is before month end (weekend) is shown as complete', () => {
  // Jan 2027 ends on a Sunday: the last noon rate is Fri 29 Jan, fetched 1 Feb, so January is over
  const fx = { ...DATA.fx, latestDay: '2027-01-29', fetchedAt: '2027-02-01T07:00:00.000Z', series: { brlPerUsd: { ...DATA.fx.series.brlPerUsd, points: [['2026-12', 5.6], ['2027-01', 5.5]] } } };
  const r = reading('fx', { ...DATA, fx }, 'soy', MANIFEST);
  assert.equal(r.date, '2027-01');
  assert.ok(!/partial/.test(r.context), r.context);
});

test('multi-part readings date a part whose latest point is older than the newest', () => {
  const usdm = structuredClone(DATA.usdm);
  const ks = usdm.states['19'].weeks;
  ks.push(['2099-01-06', 1.0]);
  const r = reading('usdm', { ...DATA, usdm }, 'soy', MANIFEST);
  assert.equal(r.date, '2099-01-06');
  assert.match(r.value, /^Iowa 1\.0% · Illinois [\d.]+% \(week of /);
  const chokepoints = structuredClone(DATA.chokepoints);
  chokepoints.chokepoints.panama.weekly.push(['2099-01-05', 10]);
  const k = reading('chokepoints', { ...DATA, chokepoints }, 'soy', MANIFEST);
  assert.match(k.value, /^[^·]+ 10\.0 · [^·]+\(week starting /);
  const vhi = structuredClone(DATA.vhi);
  vhi.regions['mato-grosso'].weeks.push(['2099-W02', 50]);
  const v = reading('vhi', { ...DATA, vhi }, 'soy', MANIFEST);
  assert.match(v.value, /· [^·]+\(week of [^)]+\)$/);
  // all parts on the same date: no per-part date
  assert.ok(!/week/.test(reading('usdm', DATA, 'soy', MANIFEST).value));
});

test('readings carry no direction words', () => {
  for (const id of Object.keys(READINGS)) {
    for (const c of CROPS) {
      const r = reading(id, DATA, c, MANIFEST);
      if (r.state !== 'ok') continue;
      for (const k of ['value', 'context']) assert.ok(!DIRECTION.test(r[k] ?? ''), `${id} / ${c} ${k}: "${r[k]}"`);
    }
  }
});

test('fert node is the fertiliser price: urea reading value is US$/t, affordability only in context', () => {
  assert.match(AGRI.drivers.nodes.find((n) => n.id === 'fert').label, /price/i);
  const r = reading('urea', DATA, 'soy', MANIFEST);
  assert.match(r.value, /^Urea US\$[\d,]+\/t \(/);
  assert.match(r.context, /t maize per t urea vs median/);
});
