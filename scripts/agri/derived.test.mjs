// Validator cases for the derived files (psd.json, fert.json, manifest.json) and a cross-check of agri.json's
// sourced totals against them. Skips the cross-check when a derived file is absent (a flagged first run).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePsd, validateFert, validatePinkSheet, validateFreight, validateChokepoints, validateBsgi, validateRivers, validateVhi, validateUsdm, validateSoyCost, validateFx, validateManifest, validateEoLayers, validateAnchorage, collect } from '../validate.mjs';

const load = (f) => JSON.parse(fs.readFileSync(new URL(`../../data/${f}`, import.meta.url), 'utf8'));
const errorsOf = (fn, D) => collect(() => fn(D)).errors;

test('committed psd.json, fert.json and manifest.json validate', () => {
  assert.deepEqual(errorsOf(validatePsd, load('agri/psd.json')), []);
  assert.deepEqual(errorsOf(validateFert, load('agri/fert.json')), []);
  assert.deepEqual(errorsOf(validatePinkSheet, load('agri/prices.json')), []);
  assert.deepEqual(errorsOf(validateFreight, load('agri/freight.json')), []);
  assert.deepEqual(errorsOf(validateChokepoints, load('agri/chokepoints.json')), []);
  assert.deepEqual(errorsOf(validateBsgi, load('agri/bsgi.json')), []);
  assert.deepEqual(errorsOf(validateRivers, load('agri/rivers.json')), []);
  assert.deepEqual(errorsOf(validateVhi, load('agri/vhi.json')), []);
  assert.deepEqual(errorsOf(validateUsdm, load('agri/usdm.json')), []);
  assert.deepEqual(errorsOf(validateSoyCost, load('agri/soycost.json')), []);
  assert.deepEqual(errorsOf(validateFx, load('agri/fx.json')), []);
  assert.deepEqual(errorsOf(validateManifest, load('agri/manifest.json')), []);
});

const cases = [
  ['psd: missing asOf', validatePsd, 'agri/psd.json', (D) => { delete D.asOf; }, 'missing "asOf"'],
  ['psd: rows out of order', validatePsd, 'agri/psd.json', (D) => { D.crops.soy.exporters.reverse(); }, 'must be ordered by 2025/26'],
  ['psd: rows exceed the world total', validatePsd, 'agri/psd.json', (D) => { D.crops.corn.world.exports['2025/26'] = 1; }, 'more than the world total'],
  ['psd: balance sheet missing', validatePsd, 'agri/psd.json', (D) => { delete D.crops.soy.balance; }, 'balance needs world and China'],
  ['psd: balance year missing', validatePsd, 'agri/psd.json', (D) => { delete D.crops.corn.balance.Brazil.endingStocks['2025/26']; }, 'balance.Brazil.endingStocks: no number for 2025/26'],
  ['psd: China above the world', validatePsd, 'agri/psd.json', (D) => { D.crops.wheat.balance.China.production['2025/26'] = 1e6; }, 'balance.China.production 2025/26: more than the world total'],
  ['prices: energy unit wrong', validatePinkSheet, 'agri/prices.json', (D) => { D.series.brent.unit = 'US$/mt'; }, 'unit "$/bbl" or "$/mmbtu"'],
  ['psd: a crop missing', validatePsd, 'agri/psd.json', (D) => { delete D.crops.wheat; }, 'crops.wheat missing'],
  ['fert: flag dropped', validateFert, 'agri/fert.json', (D) => { delete D.products.urea.exporters[0].flag; }, 'one-letter FAOSTAT flag'],
  ['fert: share without a source URL', validateFert, 'agri/fert.json', (D) => { D.shares[0].source = 'FAO'; }, 'source URL'],
  ['fert: a product missing', validateFert, 'agri/fert.json', (D) => { delete D.products.dap; }, 'products.dap missing'],
  ['prices: points out of order', validatePinkSheet, 'agri/prices.json', (D) => { D.series.maize.points.reverse(); }, 'strictly ascending'],
  ['prices: zero price', validatePinkSheet, 'agri/prices.json', (D) => { D.series.urea.points[3][1] = 0; }, 'value > 0'],
  ['prices: latest disagrees', validatePinkSheet, 'agri/prices.json', (D) => { D.latest = '2020-01'; }, 'not the newest month'],
  ['prices: a group missing', validatePinkSheet, 'agri/prices.json', (D) => { for (const id of ['urea', 'dap', 'kcl']) delete D.series[id]; }, 'no series in group fertiliser'],
  ['prices: too short for the affordability chart', validatePinkSheet, 'agri/prices.json', (D) => { D.series.urea.points = D.series.urea.points.slice(-100); }, 'affordability chart needs more than 300'],
  ['prices: break outside the series', validatePinkSheet, 'agri/prices.json', (D) => { D.series.urea.break.month = '1990-01'; }, 'break needs a month inside the series'],
  ['prices: missing licence', validatePinkSheet, 'agri/prices.json', (D) => { delete D.licence; }, 'missing "licence"'],
  ['freight: points out of order', validateFreight, 'agri/freight.json', (D) => { D.monthly.gulf_japan.reverse(); }, 'strictly ascending'],
  ['freight: zero rate', validateFreight, 'agri/freight.json', (D) => { D.monthly.pnw_japan[5][1] = 0; }, 'value > 0'],
  ['freight: fixtures without a PDF link', validateFreight, 'agri/freight.json', (D) => { delete D.fixtures.pdf; }, 'pdf URL'],
  ['freight: too few fixtures', validateFreight, 'agri/freight.json', (D) => { D.fixtures.rows = D.fixtures.rows.slice(0, 2); }, '3 or more rows'],
  ['freight: missing licence', validateFreight, 'agri/freight.json', (D) => { delete D.licence; }, 'missing "licence"'],
  ['chokepoints: a week that is not a Monday', validateChokepoints, 'agri/chokepoints.json', (D) => { D.chokepoints.panama.weekly[3][0] = '2023-01-25'; }, 'Monday'],
  ['chokepoints: a partial week in the middle', validateChokepoints, 'agri/chokepoints.json', (D) => { D.chokepoints.suez.weekly[5].push(true); }, 'only the last week may be partial'],
  ['chokepoints: one dropped without being listed missing', validateChokepoints, 'agri/chokepoints.json', (D) => { delete D.chokepoints.cape; }, 'cape is neither fetched nor listed as missing'],
  ['chokepoints: asOf is not the newest day', validateChokepoints, 'agri/chokepoints.json', (D) => { D.asOf = '2020-01-01'; }, 'equal asOf'],
  ['bsgi: month totals disagree', validateBsgi, 'agri/bsgi.json', (D) => { D.months[2].t += 1; }, 'must both equal total_t'],
  ['bsgi: commodities out of order', validateBsgi, 'agri/bsgi.json', (D) => { D.byCommodity.reverse(); }, 'sorted high to low'],
  ['bsgi: missing licence', validateBsgi, 'agri/bsgi.json', (D) => { delete D.licence; }, 'missing "licence"'],
  ['rivers: a gauge missing', validateRivers, 'agri/rivers.json', (D) => { delete D.gauges.memphis_flow; }, 'gauges.memphis_flow missing'],
  ['rivers: band percentiles out of order', validateRivers, 'agri/rivers.json', (D) => { D.gauges.stlouis_stage.band[10][1] = 99; }, 'p10 <= p50 <= p90'],
  ['rivers: series does not end on last', validateRivers, 'agri/rivers.json', (D) => { D.gauges.rosario_level.series.pop(); }, 'must end on last'],
  ['rivers: asOf is not the newest gauge date', validateRivers, 'agri/rivers.json', (D) => { D.asOf = '2020-01-01'; }, 'newest gauge date'],
  ['rivers: missing licence', validateRivers, 'agri/rivers.json', (D) => { delete D.gauges.rosario_level.licence; }, 'needs name, unit, a source URL and licence'],
  ['vhi: a region missing', validateVhi, 'agri/vhi.json', (D) => { delete D.regions.iowa; }, 'no entry for this region'],
  ['vhi: province differs from agri.json', validateVhi, 'agri/vhi.json', (D) => { D.regions.iowa.province = 'Indiana'; }, 'differs from agri.json'],
  ['vhi: VHI out of range', validateVhi, 'agri/vhi.json', (D) => { D.regions.iowa.weeks[5][1] = 140; }, 'VHI 0..100'],
  ['vhi: weeks do not end on last', validateVhi, 'agri/vhi.json', (D) => { D.regions.iowa.weeks.pop(); }, 'must end on last'],
  ['vhi: no normal for the latest week', validateVhi, 'agri/vhi.json', (D) => { const g = D.regions.iowa; g.normal = g.normal.filter((p) => p[0] !== Number(g.last.slice(6))); }, 'no normal for the latest week'],
  ['vhi: missing licence', validateVhi, 'agri/vhi.json', (D) => { delete D.licence; }, 'missing "licence"'],
  ['usdm: a state missing', validateUsdm, 'agri/usdm.json', (D) => { delete D.states['19']; }, 'states.19 missing'],
  ['usdm: share above 100', validateUsdm, 'agri/usdm.json', (D) => { D.states['19'].weeks[3][1] = 101; }, '% 0..100'],
  ['usdm: asOf is not the newest week', validateUsdm, 'agri/usdm.json', (D) => { D.asOf = '2020-01-01'; }, 'newest week'],
  ['soycost: a route missing', validateSoyCost, 'agri/soycost.json', (D) => { delete D.routes['br-mt-santarem']; }, 'routes.br-mt-santarem missing'],
  ['soycost: quarter out of order', validateSoyCost, 'agri/soycost.json', (D) => { D.routes['us-davenport'].quarters.reverse(); }, 'strictly ascending'],
  ['soycost: landed mismatch', validateSoyCost, 'agri/soycost.json', (D) => { D.routes['us-davenport'].quarters.at(-1).landed += 1; }, 'landed must equal farm + transport'],
  ['soycost: a negative step cost', validateSoyCost, 'agri/soycost.json', (D) => { D.routes['br-mt-santarem'].quarters.at(-1).truck = -1; }, 'numbers >= 0 or null'],
  ['fx: a non-positive rate', validateFx, 'agri/fx.json', (D) => { D.series.brlPerUsd.points.at(-1)[1] = 0; }, '0 < rate < 50'],
  ['fx: months out of order', validateFx, 'agri/fx.json', (D) => { D.series.brlPerUsd.points.reverse(); }, 'strictly ascending'],
  ['fx: too few months', validateFx, 'agri/fx.json', (D) => { D.series.brlPerUsd.points.length = 10; }, 'only 10 points'],
  ['fx: missing licence', validateFx, 'agri/fx.json', (D) => { delete D.licence; }, 'missing "licence"'],
  ['soycost: missing licence', validateSoyCost, 'agri/soycost.json', (D) => { delete D.licence; }, 'missing "licence"'],
  ['manifest: flag without reason', validateManifest, 'agri/manifest.json', (D) => { D.sources.psd.status = 'flag'; delete D.sources.psd.note; }, 'needs its reason'],
  ['manifest: bad status', validateManifest, 'agri/manifest.json', (D) => { D.sources.psd.status = 'maybe'; }, 'must be "ok" or "flag"'],
];
for (const [name, fn, file, mutate, expect] of cases) {
  test(`validator catches ${name}`, () => {
    const D = load(file);
    mutate(D);
    const errs = errorsOf(fn, D);
    assert.ok(errs.some((e) => e.includes(expect)), `expected "${expect}" in ${JSON.stringify(errs)}`);
  });
}

// Task 3 put sourced totals on agri.json hubs; they must agree with what the fetchers wrote (0.01 Mt).
const AGRI = load('agri.json');
const PRODUCT = [[/urea/i, 'urea'], [/ammonia/i, 'ammonia'], [/potassium chloride|potash/i, 'potash'], [/DAP|diammonium/i, 'dap']];
const ALIAS = { Russia: 'Russian Federation', 'United States': 'United States of America' };
test('agri.json fertiliser hub totals match fert.json', { skip: !fs.existsSync(new URL('../../data/agri/fert.json', import.meta.url)) }, () => {
  const fert = load('agri/fert.json');
  let n = 0;
  for (const h of AGRI.hubs) {
    const t = h.exportsMt?.fert;
    if (!t) continue;
    const [, country, what] = /^(.+), (.+?) exports \(country total\)$/.exec(t.label) ?? [];
    assert.ok(country, `${h.id}: cannot read "${t.label}"`);
    const product = PRODUCT.find(([re]) => re.test(what))?.[1];
    assert.ok(product, `${h.id}: unknown product in "${t.label}"`);
    const row = fert.products[product].exporters.find((e) => e.name === (ALIAS[country] ?? country));
    assert.ok(row, `${h.id}: ${country} not among ${product} exporters in fert.json`);
    assert.ok(Math.abs(row.mt - t.mt) < 0.006, `${h.id}: agri.json says ${t.mt} Mt, fert.json ${row.mt}`);
    n++;
  }
  assert.ok(n >= 8, `only ${n} fertiliser hubs checked`);
});
test('Brazil port soy totals (Comex, calendar 2025) fit inside PSD Brazil soy exports', { skip: !fs.existsSync(new URL('../../data/agri/psd.json', import.meta.url)) }, () => {
  const psd = load('agri/psd.json');
  const brazil = psd.crops.soy.exporters.find((e) => e.name === 'Brazil').mt['2025/26'];
  const ports = AGRI.hubs.filter((h) => h.country === 'Brazil' && h.exportsMt?.soy).reduce((s, h) => s + h.exportsMt.soy.mt, 0);
  assert.ok(ports > 0.5 * brazil && ports <= brazil, `ports ${ports} Mt vs PSD Brazil ${brazil} Mt`);
});

// Task 7: the hand-entered routeRates must be rows of the hand-entered GTR table (same rate, same entry date).
test('agri.json voyage.routeRates are rows of gtr-fixtures.json', () => {
  const fx = JSON.parse(fs.readFileSync(new URL('./gtr-fixtures.json', import.meta.url), 'utf8'));
  assert.ok(AGRI.voyage.routeRates.length >= 3);
  for (const r of AGRI.voyage.routeRates) {
    assert.ok(fx.rows.some((x) => x.entry === r.date && x.usdPerT === r.usdPerT), `${r.from}→${r.to}: no GTR row with ${r.usdPerT} entered ${r.date}`);
    assert.ok(r.source.includes(fx.pdf), `${r.from}→${r.to}: source lacks the PDF URL`);
  }
});

// EO raster layers (Task 11): layers.json schema plus the committed PNGs (exist, <= 200 kB, 1024x512).
const EO_DIR = new URL('../../data/agri/eo/', import.meta.url);
// a fake PNG: signature + IHDR with the given size, padded to `bytes`
function fakePng(w, h, bytes = 100) {
  const b = Buffer.alloc(Math.max(bytes, 33));
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
function eoDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eo-'));
  for (const [name, buf] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), buf);
  return dir;
}
const eoErrors = (D, dir) => collect(() => validateEoLayers(D, dir)).errors;
const allPngs = () => Object.fromEntries(['vhi', 'gdo_fpanv', 'gdo_smang'].map((id) => [`${id}.png`, fakePng(1024, 512)]));

test('committed eo/layers.json and its PNGs validate', () => {
  assert.deepEqual(eoErrors(load('agri/eo/layers.json'), fileURLToPath(EO_DIR)), []);
});

const eoCases = [
  ['unknown layer id', (D) => { D.ndvi = structuredClone(D.vhi); D.ndvi.file = 'ndvi.png'; }, {}, 'unknown layer'],
  ['file not named after the layer', (D) => { D.vhi.file = 'other.png'; }, {}, 'file must be vhi.png'],
  ['date not ISO', (D) => { D.gdo_fpanv.date = '2026-W48'; }, {}, 'date must be YYYY-MM-DD'],
  ['legend colours not hex', (D) => { D.vhi.legend.colors = ['brown', 'white']; }, {}, 'legend.colors'],
  ['legend min not below max', (D) => { D.vhi.legend.min = 90; }, {}, 'legend.min must be below legend.max'],
  ['classes do not match colours', (D) => { D.gdo_smang.legend.classes.pop(); }, {}, 'one class label per colour'],
  ['source without URL', (D) => { D.gdo_smang.source = 'Copernicus GDO'; }, {}, 'source needs a URL'],
  ['missing licence', (D) => { delete D.vhi.licence; }, {}, 'missing "licence"'],
  ['PNG missing', () => {}, { 'gdo_smang.png': null }, 'gdo_smang.png missing'],
  ['PNG over 200 kB', () => {}, { 'vhi.png': fakePng(1024, 512, 200_001) }, 'over 200 kB'],
  ['PNG not 1024x512', () => {}, { 'vhi.png': fakePng(512, 256) }, 'must be 1024x512'],
  ['not a PNG', () => {}, { 'vhi.png': Buffer.from('GIF89a not a png at all, padded to be long enough') }, 'not a PNG'],
];
for (const [name, mutate, files, expect] of eoCases) {
  test(`eo layers: ${name}`, () => {
    const D = load('agri/eo/layers.json');
    mutate(D);
    const pngs = { ...allPngs(), ...files };
    const dir = eoDir(Object.fromEntries(Object.entries(pngs).filter(([, b]) => b)));
    const errs = eoErrors(D, dir);
    assert.ok(errs.some((e) => e.includes(expect)), `expected "${expect}" in ${JSON.stringify(errs)}`);
  });
}

// Ships at anchor (Task 12): anchorage.json + one quicklook PNG (<= 60 kB) per port
const anchErrors = (D, dir) => collect(() => validateAnchorage(D, undefined, dir)).errors;
const anchPngs = (D) => Object.fromEntries(Object.values(D.ports).map((p) => [p.passes.at(-1).quicklook, fakePng(480, 400)]));

test('committed anchorage.json and its quicklooks validate', () => {
  assert.deepEqual(anchErrors(load('agri/anchorage.json'), fileURLToPath(EO_DIR)), []);
});

const anchCases = [
  ['a port missing', (D) => { delete D.ports.santos; }, {}, 'santos: no entry'],
  ['an unknown port', (D) => { D.ports.odesa = structuredClone(D.ports.santos); }, {}, 'odesa: not an anchorage in agri.json'],
  ['too few passes', (D) => { D.ports.santos.passes = D.ports.santos.passes.slice(-5); }, {}, '10 or more passes'],
  ['negative count', (D) => { D.ports.santos.passes[0].count = -1; }, {}, 'count must be an integer >= 0'],
  ['passes out of order', (D) => { D.ports.santos.passes.reverse(); }, {}, 'oldest first'],
  ['quicklook not on the latest pass', (D) => { delete D.ports.santos.passes.at(-1).quicklook; }, {}, 'latest pass needs quicklook anchor-santos.png'],
  ['asOf is not the newest pass', (D) => { D.asOf = '2020-01-01'; }, {}, 'newest pass'],
  ['credit missing', (D) => { D.credit = 'ESA'; }, {}, 'Contains modified Copernicus Sentinel data'],
  ['quicklook missing', () => {}, { 'anchor-santos.png': null }, 'anchor-santos.png missing'],
  ['quicklook over 60 kB', () => {}, { 'anchor-santos.png': fakePng(480, 400, 60_001) }, 'over 60 kB'],
];
for (const [name, mutate, files, expect] of anchCases) {
  test(`anchorage: ${name}`, () => {
    const D = load('agri/anchorage.json');
    const pngs = { ...anchPngs(D), ...files };
    mutate(D);
    const dir = eoDir(Object.fromEntries(Object.entries(pngs).filter(([, b]) => b)));
    const errs = anchErrors(D, dir);
    assert.ok(errs.some((e) => e.includes(expect)), `expected "${expect}" in ${JSON.stringify(errs)}`);
  });
}
