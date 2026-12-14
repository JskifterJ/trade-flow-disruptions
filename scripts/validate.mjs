// Data validation for data/lng.json, data/disruptions.json, data/flows.json, data/prices.json, data/fleet.json, data/agri.json and the derived data/agri/*.json files.
// Schema checks (required fields, named points exist, lat/lon in range, types
// and statuses from the allowed sets, every event sourced), totals (legs sum
// <= world trade, exporter/importer tables sum to it) and the voyage router
// (every plant reaches every terminal with all passages open; Gulf plants are
// cut off with Hormuz closed). The allowed sets are read from the page scripts
// (lng.js, app.js), so the validator can't drift from what the pages draw.
// Usage: node scripts/validate.mjs   (exit code 1 on any error)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const errors = [];
let checks = 0;
function check(ok, msg) { checks++; if (!ok) errors.push(msg); return ok; }

function loadJSON(f) {
  try { return JSON.parse(read(f)); } catch (e) { errors.push(`${f}: invalid JSON (${e.message})`); return null; }
}

// Pull a `const NAME = { ... };` object literal out of a page script.
function constObject(file, name) {
  const src = read(file);
  const start = src.indexOf(`const ${name} = {`);
  if (start < 0) throw new Error(`${file}: const ${name} not found`);
  let i = src.indexOf('{', start), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return new Function(`return (${src.slice(i, j + 1)});`)();
  }
  throw new Error(`${file}: unterminated const ${name}`);
}

const LNG_STATUS = new Set(Object.keys(constObject('lng.js', 'STATUS')));
const LNG_EVENT = new Set(Object.keys(constObject('lng.js', 'EVENT')));
const LNG_ZONE = new Set(Object.keys(constObject('lng.js', 'ZONE_STYLE')));
const LNG_GROUP = new Set(Object.keys(constObject('lng.js', 'GROUP')));
const CHOKE_NODES = constObject('lng.js', 'CHOKE_NODES');
const AGRI_COMMODITY = new Set(Object.keys(constObject('agri.js', 'COMMODITY')));
const AGRI_LEG_KIND = new Set(Object.keys(constObject('agri.js', 'LEG_KIND')));
const AGRI_HUB_TYPE = new Set(Object.keys(constObject('agri.js', 'HUB_TYPE')));
const AGRI_STATUS = new Set(Object.keys(constObject('agri.js', 'STATUS')));
const AGRI_EVENT = new Set(Object.keys(constObject('agri.js', 'EVENT')));
const AGRI_CHOKE_NODES = constObject('agri.js', 'CHOKE_NODES');
const AGRI_ZONE = new Set(Object.keys(constObject('agri.js', 'ZONE_STYLE')));
// reading ids the price-drivers diagram can show: the keys of READINGS in agri-drivers.js
const AGRI_READINGS = (() => { const c = {}; vm.runInNewContext(read('agri-drivers.js'), c); return new Set(Object.keys(c.AgriDrivers.READINGS)); })();
// chokepoint ids the voyage calculator and the chokepoint charts rely on
const AGRI_CHOKE_IDS = ['hormuz', 'redsea', 'suez', 'panama', 'cape', 'malacca', 'turkish', 'kerch', 'gibraltar'];
const AGRI_REPORTED = new Set(['exporter', 'importer']);
const APP_SEV = new Set(Object.keys(constObject('app.js', 'SEV_HEX')));
const APP_EVENT = new Set(Object.keys(constObject('app.js', 'EVENT')));
const APP_ZONE = new Set(Object.keys(constObject('app.js', 'ZONE_STYLE')));
const FLOW_UNITS = { crude: 'mb/d', products: 'mb/d', lng: 'Mt', oil: 'mb/d' };
const REGAS_TYPES = new Set(['onshore', 'fsru', 'offshore GBS']);
const PROJECT_STATUS = new Set(['starting', 'construction', 'delayed']);
const DISRUPTION_CATEGORIES = new Set(['transport', 'structural', 'demand']);
const LABEL_SIDES = new Set(['left', 'right']);
const SUM_TOL = 0.15; // Mt: published tables are rounded to 0.1

// ------------------------------------------------------------ helpers
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isLat = (v) => isNum(v) && v >= -90 && v <= 90;
const isLon = (v) => isNum(v) && v >= -180 && v <= 180;
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const sum = (rows, k) => rows.reduce((s, r) => s + (r[k] || 0), 0);

function requireFields(where, obj, fields) {
  for (const f of fields) {
    const v = obj?.[f];
    check(v !== undefined && v !== null && v !== '', `${where}: missing "${f}"`);
  }
}
function latLon(where, o) {
  check(isLat(o.lat), `${where}: lat ${o.lat} out of range`);
  check(isLon(o.lon), `${where}: lon ${o.lon} out of range`);
}
function optionalLatLon(where, o) {
  if (o.lat == null && o.lon == null) return;
  check(o.lat != null && o.lon != null, `${where}: lat and lon must come as a pair`);
  latLon(where, o);
}
function unique(where, rows, key) {
  const seen = new Set();
  rows.forEach((r) => { check(!seen.has(r[key]), `${where}: duplicate ${key} "${r[key]}"`); seen.add(r[key]); });
}
function inSet(where, v, set, what) { check(set.has(v), `${where}: ${what} "${v}" not in {${[...set].join(', ')}}`); }
function lonLatPair(where, p) { check(Array.isArray(p) && isLon(p[0]) && isLat(p[1]), `${where}: bad [lon, lat] ${JSON.stringify(p)}`); }
function zone(where, z, kinds) {
  requireFields(where, z, ['name', 'kind']);
  inSet(where, z.kind, kinds, 'zone kind');
  check(!!z.polygon !== !!z.circle, `${where}: needs exactly one of polygon / circle`);
  if (z.polygon) {
    check(Array.isArray(z.polygon) && z.polygon.length >= 3, `${where}: polygon needs >= 3 points`);
    (z.polygon || []).forEach((p, i) => lonLatPair(`${where} polygon[${i}]`, p));
  }
  if (z.circle) {
    lonLatPair(`${where} circle`, z.circle);
    check(isNum(z.circle?.[2]) && z.circle[2] > 0 && z.circle[2] < 90, `${where}: circle radius must be 0–90°`);
  }
  if (z.labelAt) lonLatPair(`${where} labelAt`, z.labelAt);
}
function event(where, e, types) {
  requireFields(where, e, ['date', 'type', 'title', 'text', 'source']);
  inSet(where, e.type, types, 'event type');
  optionalLatLon(where, e);
  if (e.labelSide != null) inSet(where, e.labelSide, LABEL_SIDES, 'labelSide');
  if (e.approx != null) check(typeof e.approx === 'boolean', `${where}: approx must be boolean`);
}
function waypoints(where, wps, min = 2) {
  if (!check(Array.isArray(wps) && wps.length >= min, `${where}: needs >= ${min} waypoints`)) return;
  wps.forEach((w, i) => { requireFields(`${where}[${i}]`, w, ['name']); latLon(`${where}[${i}] ${w.name}`, w); });
}
function focus(where, f) {
  if (!check(f && typeof f === 'object', `${where}: missing focus`)) return;
  latLon(`${where}.focus`, f);
  check(isNum(f.zoom) && f.zoom > 0, `${where}.focus: zoom must be > 0`);
}

// ------------------------------------------------------------ lng.json
function validateLng(D) {
  LNG_LEGS = new Map((D.legs || []).map((l) => [l.id, l.mt2025]));
  LNG_TOTAL = D.globalTrade2025Mt;
  const F = 'lng.json';
  requireFields(F, D, ['lastUpdated', 'globalTrade2025Mt', 'points', 'chokepoints', 'legs', 'liquefaction', 'regas',
    'exporters2025', 'exportersSource', 'importRegions2025', 'importers2025', 'importersSource', 'timeline', 'sources',
    'exposure', 'scenarios2026', 'capacityTotals', 'projects', 'projectsSource', 'events', 'zones', 'seas', 'extraLanes']);
  check(isDate(D.lastUpdated), `${F}: lastUpdated must be YYYY-MM-DD`);
  const T = D.globalTrade2025Mt;
  check(isNum(T) && T > 0, `${F}: globalTrade2025Mt must be a positive number`);

  // named points: [lat, lon, name]
  for (const [k, p] of Object.entries(D.points || {})) {
    check(Array.isArray(p) && p.length === 3 && isLat(p[0]) && isLon(p[1]) && isStr(p[2]), `${F} points.${k}: expected [lat, lon, name], got ${JSON.stringify(p)}`);
  }
  const pathOk = (where, p) => {
    if (!check(Array.isArray(p) && p.length >= 2, `${where}: path needs >= 2 points`)) return;
    p.forEach((x, i) => {
      if (typeof x === 'string') check(x in D.points, `${where}[${i}]: unknown point "${x}"`);
      else check(Array.isArray(x) && isLat(x[0]) && isLon(x[1]), `${where}[${i}]: bad [lat, lon] ${JSON.stringify(x)}`);
    });
  };

  const chokeIds = new Set((D.chokepoints || []).map((c) => c.id));
  unique(`${F} chokepoints`, D.chokepoints || [], 'id');
  (D.chokepoints || []).forEach((c, i) => {
    const w = `${F} chokepoints[${i}] ${c.id}`;
    requireFields(w, c, ['id', 'name', 'why', 'status2026', 'source']);
    latLon(w, c);
  });
  for (const [c, ns] of Object.entries(CHOKE_NODES)) ns.forEach((n) => check(n in D.points, `lng.js CHOKE_NODES.${c}: unknown point "${n}"`));

  unique(`${F} legs`, D.legs || [], 'id');
  (D.legs || []).forEach((l, i) => {
    const w = `${F} legs[${i}] ${l.id}`;
    requireFields(w, l, ['id', 'exporter', 'title', 'mt2025', 'path', 'via', 'days', 'why', 'status', 'statusText', 'source']);
    check(isNum(l.mt2025) && l.mt2025 >= 0, `${w}: mt2025 must be >= 0`);
    if (l.mt2026 != null) check(isNum(l.mt2026) && l.mt2026 >= 0, `${w}: mt2026 must be >= 0`);
    inSet(w, l.status, LNG_STATUS, 'status');
    pathOk(`${w} path`, l.path);
    if (l.secondary) pathOk(`${w} secondary`, l.secondary);
    if (l.avoided) pathOk(`${w} avoided`, l.avoided);
    (l.via || []).forEach((v) => check(chokeIds.has(v), `${w}: via "${v}" is not a chokepoint id`));
  });
  const legSum = sum(D.legs || [], 'mt2025');
  check(legSum <= T + SUM_TOL, `${F}: legs sum to ${legSum.toFixed(1)} Mt, more than world trade ${T}`);

  unique(`${F} liquefaction`, D.liquefaction || [], 'name');
  (D.liquefaction || []).forEach((p, i) => {
    const w = `${F} liquefaction[${i}] ${p.name}`;
    requireFields(w, p, ['name', 'country', 'mtpa', 'owner', 'status']);
    latLon(w, p);
    check(isNum(p.mtpa) && p.mtpa > 0, `${w}: mtpa must be > 0`);
  });
  unique(`${F} regas`, D.regas || [], 'name');
  (D.regas || []).forEach((t, i) => {
    const w = `${F} regas[${i}] ${t.name}`;
    requireFields(w, t, ['name', 'country', 'type', 'note']);
    latLon(w, t);
    inSet(w, t.type, REGAS_TYPES, 'type');
    if (t.imports2025 != null) check(isNum(t.imports2025) && t.imports2025 >= 0, `${w}: imports2025 must be >= 0`);
    if (t.capacity != null) check(isStr(t.capacity) && isNum(t.capacityMtpa) && t.capacityMtpa > 0 && isStr(t.capacitySource), `${w}: capacity needs capacityMtpa > 0 and capacitySource`);
  });
  validateRegasCapacity(D);
  unique(`${F} projects`, D.projects || [], 'name');
  (D.projects || []).forEach((p, i) => {
    const w = `${F} projects[${i}] ${p.name}`;
    requireFields(w, p, ['name', 'country', 'mtpa', 'start', 'status', 'note', 'group']);
    latLon(w, p);
    check(isNum(p.mtpa) && p.mtpa > 0, `${w}: mtpa must be > 0`);
    check(Number.isInteger(p.start) && p.start >= 2024 && p.start <= 2040, `${w}: start must be a year`);
    inSet(w, p.status, PROJECT_STATUS, 'status');
    inSet(w, p.group, LNG_GROUP, 'group');
    check(typeof p.hormuz === 'boolean', `${w}: hormuz must be boolean`);
  });
  (D.events || []).forEach((e, i) => event(`${F} events[${i}] ${e.title}`, e, LNG_EVENT));
  (D.zones || []).forEach((z, i) => zone(`${F} zones[${i}] ${z.name}`, z, LNG_ZONE));
  (D.seas || []).forEach((s, i) => { requireFields(`${F} seas[${i}]`, s, ['name']); latLon(`${F} seas[${i}] ${s.name}`, s); });
  (D.extraLanes || []).forEach((r, i) => pathOk(`${F} extraLanes[${i}]`, r));
  (D.timeline || []).forEach((t, i) => requireFields(`${F} timeline[${i}]`, t, ['date', 'text']));

  // country/region tables must add up to world trade
  for (const k of ['exporters2025', 'importers2025', 'importRegions2025']) {
    const rows = D[k] || [];
    rows.forEach((r, i) => { requireFields(`${F} ${k}[${i}]`, r, ['name']); check(isNum(r.mt) && r.mt >= 0, `${F} ${k}[${i}] ${r.name}: mt must be >= 0`); });
    const s = sum(rows, 'mt');
    check(Math.abs(s - T) <= SUM_TOL, `${F}: ${k} sums to ${s.toFixed(1)} Mt, expected ${T}`);
  }
  (D.exposure?.rows || []).forEach((r, i) => check(isNum(r.pct) && r.pct >= 0 && r.pct <= 100 && isNum(r.mt), `${F} exposure.rows[${i}] ${r.name}: bad pct/mt`));
  (D.scenarios2026?.rows || []).forEach((r, i) => check(isNum(r.mt) && r.mt > 0, `${F} scenarios2026.rows[${i}]: bad mt`));
  check(isStr(D.scenarios2026?.source), `${F}: scenarios2026.source missing`);
  check(isStr(D.capacityTotals?.source), `${F}: capacityTotals.source missing`);

  // deep links (lng.js): #plant= / #terminal= / #project= find items by name slug, so
  // slugs must be unique within each kind, and the short form (bracketed suffix dropped) must not hit another item
  const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  for (const [k, rows] of [['liquefaction', D.liquefaction], ['regas', D.regas], ['projects', D.projects]]) {
    const full = rows.map((r) => slug(r.name));
    full.forEach((s, i) => check(s && full.indexOf(s) === i, `${F} ${k}[${i}] ${rows[i].name}: link slug "${s}" is empty or not unique`));
    rows.forEach((r, i) => {
      const short = slug(r.name.replace(/\s*\(.*?\)/g, ''));
      check(short === full[i] || !full.includes(short), `${F} ${k}[${i}] ${r.name}: short link slug "${short}" is another item's full slug`);
    });
  }

  if (errors.length === 0) validateRouter(D);
  return { legs: D.legs.length, plants: D.liquefaction.length, terminals: D.regas.length, legSumMt: +legSum.toFixed(1) };
}

// Import side: country capacity vs 2025 imports, EU utilisation, FSRUs (lng.js renderRegas).
const REGAS_REGIONS = new Set(['Asia', 'Europe', 'Middle East & Africa']);
const REGAS_CONF = new Set(['high', 'medium', 'low']);
const FSRU_STATUS = new Set(Object.keys(constObject('lng.js', 'FSRU_STATUS')));
function validateRegasCapacity(D) {
  const F = 'lng.json regasCapacity', R = D.regasCapacity;
  if (!check(R && typeof R === 'object', `${F}: missing`)) return;
  check(isNum(R.bcmPerMt) && R.bcmPerMt > 1 && R.bcmPerMt < 1.5, `${F}.bcmPerMt: expected ≈1.36`);
  const G = R.global || {};
  check(isNum(G.giignlMtpa) && G.giignlMtpa === D.capacityTotals?.regas, `${F}.global.giignlMtpa must equal capacityTotals.regas`);
  check(isNum(G.iguMtpa) && isNum(G.iguUtilisation2025) && isNum(G.iguFloatingMtpa) && isStr(G.giignlSource) && isStr(G.iguSource), `${F}.global: needs IGU/GIIGNL values + sources`);
  unique(`${F}.countries`, R.countries || [], 'name');
  (R.countries || []).forEach((c, i) => {
    const w = `${F}.countries[${i}] ${c.name}`;
    requireFields(w, c, ['name', 'region', 'capacity', 'unit', 'asOf', 'confidence', 'source']);
    inSet(w, c.region, REGAS_REGIONS, 'region');
    inSet(w, c.confidence, REGAS_CONF, 'confidence');
    check(c.unit === 'Mtpa' || c.unit === 'bcm', `${w}: unit must be Mtpa or bcm`);
    check(isNum(c.capacity) && c.capacity > 0, `${w}: capacity must be > 0`);
    // the page divides 2025 imports by capacity, so imports must exist and the ratio must be plausible
    const imp = (D.importers2025 || []).find((r) => r.name === c.name)?.mt ?? (D.regas || []).find((t) => t.country === c.name && t.imports2025 != null)?.imports2025;
    if (check(isNum(imp), `${w}: no 2025 imports in importers2025 or regas`)) {
      const u = 100 * imp / (c.unit === 'bcm' ? c.capacity / R.bcmPerMt : c.capacity);
      check(u > 5 && u <= 105, `${w}: implied utilisation ${u.toFixed(0)}% is implausible`);
    }
    if (c.reportedUtilisation != null) check(isNum(c.reportedUtilisation) && c.reportedUtilisation > 0 && c.reportedUtilisation <= 100, `${w}: reportedUtilisation must be a %`);
  });
  (R.euUtilisation || []).forEach((u, i) => check(isStr(u.period) && isNum(u.pct) && u.pct > 0 && u.pct <= 100 && isStr(u.source), `${F}.euUtilisation[${i}]: needs period, pct (0–100], source`));
  check((R.euUtilisation || []).length >= 4, `${F}.euUtilisation: expected a multi-year series`);
  (R.euCapacity || []).forEach((c, i) => check(isDate(c.date) && isNum(c.bcm) && isStr(c.source), `${F}.euCapacity[${i}]: needs date, bcm, source`));
  unique(`${F}.fsrus`, R.fsrus || [], 'name');
  (R.fsrus || []).forEach((f, i) => {
    const w = `${F}.fsrus[${i}] ${f.name}`;
    requireFields(w, f, ['name', 'country', 'vessel', 'start', 'status', 'source']);
    check(/^\d{4}-\d{2}$/.test(f.start || ''), `${w}: start must be YYYY-MM`);
    check(f.start >= '2022-01', `${w}: the chart covers starts since 2022`);
    check(!i || f.start >= R.fsrus[i - 1].start, `${w}: fsrus must be in start order`);
    inSet(w, f.status, FSRU_STATUS, 'status');
    check(f.capacityBcm === null ? isStr(f.capacityText) : isNum(f.capacityBcm) && f.capacityBcm > 0 && f.capacityBcm < 20, `${w}: capacityBcm in (0, 20), or null with capacityText`);
  });
}

// ------------------------------------------------------------ voyage router
// Mirrors buildGraph / nearestNode / shortest in lng.js.
const NM_PER_RAD = 3440.065;
function geoDistance(a, b) {
  const r = Math.PI / 180, [l1, p1] = [a[0] * r, a[1] * r], [l2, p2] = [b[0] * r, b[1] * r];
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin((l2 - l1) / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
let routerStats = null;
function validateRouter(D) {
  const resolve = (p) => p.map((x) => (typeof x === 'string'
    ? { lat: D.points[x][0], lon: D.points[x][1], key: x } : { lat: x[0], lon: x[1], key: `${x[0]},${x[1]}` }));
  const nodes = new Map(), adj = new Map();
  const addPath = (wps) => {
    wps.forEach((w) => { if (!nodes.has(w.key)) { nodes.set(w.key, w); adj.set(w.key, []); } });
    for (let i = 0; i < wps.length - 1; i++) {
      const d = geoDistance([wps[i].lon, wps[i].lat], [wps[i + 1].lon, wps[i + 1].lat]) * NM_PER_RAD;
      adj.get(wps[i].key).push({ to: wps[i + 1].key, d }); adj.get(wps[i + 1].key).push({ to: wps[i].key, d });
    }
  };
  D.legs.forEach((l) => { addPath(resolve(l.path)); if (l.secondary) addPath(resolve(l.secondary)); if (l.avoided) addPath(resolve(l.avoided)); });
  D.extraLanes.forEach((r) => addPath(resolve(r)));
  const nearest = (o) => {
    let best = null, bd = Infinity;
    nodes.forEach((n, k) => { const d = geoDistance([o.lon, o.lat], [n.lon, n.lat]); if (d < bd) { bd = d; best = k; } });
    return { key: best, nm: bd * NM_PER_RAD };
  };
  // flood fill from a node; blocked nodes can't be entered (except the target, as in lng.js)
  const reach = (from, blocked = new Set()) => {
    const seen = new Set([from]), stack = [from];
    while (stack.length) for (const { to } of adj.get(stack.pop())) if (!seen.has(to) && !blocked.has(to)) { seen.add(to); stack.push(to); }
    return seen;
  };
  const plants = D.liquefaction.map((p) => ({ p, n: nearest(p) }));
  const terms = D.regas.map((t) => ({ t, n: nearest(t) }));
  // assets hook on to the nearest lane node; a long hook means a missing lane
  for (const { p, n } of plants) check(n.nm < 600, `router: plant ${p.name} is ${Math.round(n.nm)} nm from the nearest lane node (${n.key})`);
  for (const { t, n } of terms) check(n.nm < 600, `router: terminal ${t.name} is ${Math.round(n.nm)} nm from the nearest lane node (${n.key})`);
  let pairs = 0, ok = 0;
  const cache = new Map();
  for (const { p, n } of plants) {
    if (!cache.has(n.key)) cache.set(n.key, reach(n.key));
    const r = cache.get(n.key);
    for (const { t, n: m } of terms) {
      pairs++;
      if (check(r.has(m.key), `router: no route ${p.name} → ${t.name}`)) ok++;
    }
  }
  // Hormuz closed: Ras Laffan can't reach Tokyo; Sabine Pass still can (via Panama or the Cape)
  const blocked = new Set(CHOKE_NODES.hormuz);
  const at = (pool, name) => pool.find((x) => (x.p || x.t).name === name)?.n.key;
  const rl = at(plants, 'Ras Laffan (14 trains)'), sp = at(plants, 'Sabine Pass'), tk = at(terms, 'Tokyo Bay terminals');
  if (check(rl && sp && tk, 'router: Ras Laffan, Sabine Pass or Tokyo Bay missing from the data')) {
    const fromRl = new Set([rl]), stack = [rl];
    // the Gulf plant's own node isn't blocked, but leaving it through Hormuz is
    while (stack.length) for (const { to } of adj.get(stack.pop())) if (!fromRl.has(to) && !blocked.has(to)) { fromRl.add(to); stack.push(to); }
    check(!fromRl.has(tk), 'router: Ras Laffan → Tokyo still routable with Hormuz closed');
    check(reach(sp, blocked).has(tk), 'router: Sabine Pass → Tokyo not routable with Hormuz closed');
  }
  routerStats = { nodes: nodes.size, pairs, ok };
}

// ------------------------------------------------------------ disruptions.json
function validateDisruptions(D) {
  const F = 'disruptions.json';
  requireFields(F, D, ['lastUpdated', 'updateCadence', 'focus', 'chokepoints', 'routes']);
  check(isDate(D.lastUpdated), `${F}: lastUpdated must be YYYY-MM-DD`);
  unique(`${F} chokepoints`, D.chokepoints || [], 'id');
  (D.chokepoints || []).forEach((c, i) => { requireFields(`${F} chokepoints[${i}]`, c, ['id', 'name']); latLon(`${F} chokepoints[${i}] ${c.id}`, c); });
  unique(`${F} routes`, D.routes || [], 'id');
  let nEvents = 0;
  (D.routes || []).forEach((r, i) => {
    const w = `${F} routes[${i}] ${r.id}`;
    // focus/events/zones/regions are the map layer: a weekly refresh must keep them
    requireFields(w, r, ['id', 'title', 'category', 'severity', 'dateRange', 'summary', 'source', 'waypoints', 'focus', 'events', 'zones', 'regions']);
    inSet(w, r.category, DISRUPTION_CATEGORIES, 'category');
    inSet(w, r.severity, APP_SEV, 'severity');
    waypoints(`${w} waypoints`, r.waypoints);
    if (r.secondaryWaypoints) waypoints(`${w} secondaryWaypoints`, r.secondaryWaypoints);
    if (r.avoidedWaypoints) waypoints(`${w} avoidedWaypoints`, r.avoidedWaypoints);
    focus(w, r.focus);
    check(Array.isArray(r.events), `${w}: events must be an array`);
    (r.events || []).forEach((e, j) => { nEvents++; event(`${w} events[${j}] ${e.title}`, e, APP_EVENT); });
    (r.zones || []).forEach((z, j) => zone(`${w} zones[${j}] ${z.name}`, z, APP_ZONE));
    (r.regions || []).forEach((g, j) => { requireFields(`${w} regions[${j}]`, g, ['name']); latLon(`${w} regions[${j}] ${g.name}`, g); });
  });
  return { routes: D.routes.length, events: nEvents };
}

// ------------------------------------------------------------ flows.json
let LNG_LEGS = null, LNG_TOTAL = null; // filled by validateLng for the flows.json cross-check
function validateFlows(D) {
  const F = 'flows.json';
  requireFields(F, D, ['lastUpdated', 'baselineNote', 'seaborneTotals', 'commodities', 'chokepoints', 'routes', 'glossary']);
  // seaborne totals: the denominators for every route's share (oil = crude + products, for chokepoints)
  for (const [k, unit] of Object.entries(FLOW_UNITS)) {
    const t = D.seaborneTotals?.[k], w = `${F} seaborneTotals.${k}`;
    if (!check(t, `${w}: missing`)) continue;
    requireFields(w, t, ['value', 'unit', 'period', 'source']);
    check(isNum(t.value) && t.value > 0, `${w}: value must be a positive number`);
    check(t.unit === unit, `${w}: unit must be ${unit}`);
  }
  const T = D.seaborneTotals || {};
  if (T.oil && T.crude && T.products) check(T.oil.value >= Math.max(T.crude.value, T.products.value), `${F} seaborneTotals.oil must be at least the crude and products totals`);
  check(isDate(D.lastUpdated), `${F}: lastUpdated must be YYYY-MM-DD`);
  for (const [k, c] of Object.entries(D.commodities || {})) {
    requireFields(`${F} commodities.${k}`, c, ['label', 'color']);
    check(/^#[0-9a-f]{6}$/i.test(c.color), `${F} commodities.${k}: color must be #rrggbb`);
  }
  unique(`${F} chokepoints`, D.chokepoints || [], 'id');
  const ids = new Set((D.chokepoints || []).map((c) => c.id));
  (D.chokepoints || []).forEach((c, i) => {
    const w = `${F} chokepoints[${i}] ${c.id}`;
    requireFields(w, c, ['id', 'name', 'flow', 'why', 'source']); latLon(w, c);
    if (c.oil) {
      requireFields(`${w} oil`, c.oil, ['value', 'period', 'source']);
      check(isNum(c.oil.value) && c.oil.value > 0 && (!T.oil || c.oil.value < T.oil.value), `${w} oil: value must be positive and below the seaborne oil total`);
    }
  });
  const shareSum = {};
  unique(`${F} routes`, D.routes || [], 'id');
  (D.routes || []).forEach((r, i) => {
    const w = `${F} routes[${i}] ${r.id}`;
    requireFields(w, r, ['id', 'commodity', 'title', 'flow', 'volume', 'via', 'waypoints', 'why', 'source']);
    check(r.commodity in (D.commodities || {}), `${w}: unknown commodity "${r.commodity}"`);
    // sourced volume: unit must match the commodity's seaborne total so shares are like for like
    const f = r.flow || {};
    requireFields(`${w} flow`, f, ['value', 'unit', 'period', 'basis', 'source']);
    check(isNum(f.value) && f.value > 0, `${w} flow: value must be a positive number`);
    check(f.unit === FLOW_UNITS[r.commodity], `${w} flow: unit must be ${FLOW_UNITS[r.commodity]} for ${r.commodity}`);
    if (isNum(f.value) && T[r.commodity]) shareSum[r.commodity] = (shareSum[r.commodity] || 0) + (100 * f.value) / T[r.commodity].value;
    // LNG routes are sums of lng.json legs, so the two pages can't disagree
    if (r.commodity === 'lng') {
      if (check(Array.isArray(f.legs) && f.legs.length, `${w} flow: LNG routes must list their lng.json legs`) && LNG_LEGS) {
        f.legs.forEach((id) => check(LNG_LEGS.has(id), `${w} flow: leg "${id}" not in lng.json`));
        const tot = f.legs.reduce((a, id) => a + (LNG_LEGS.get(id) || 0), 0);
        check(Math.abs(tot - f.value) <= 0.05, `${w} flow: ${f.value} Mt ≠ sum of its lng.json legs (${tot.toFixed(1)})`);
      }
    }
    if (r.labelAt) check(Array.isArray(r.labelAt) && isLon(r.labelAt[0]) && isLat(r.labelAt[1]), `${w}: labelAt must be [lon, lat]`);
    (r.via || []).forEach((v) => check(ids.has(v), `${w}: via "${v}" is not a chokepoint id`));
    waypoints(`${w} waypoints`, r.waypoints);
    if (r.secondaryWaypoints) waypoints(`${w} secondaryWaypoints`, r.secondaryWaypoints);
  });
  for (const [k, v] of Object.entries(shareSum)) check(v <= 100, `${F}: ${k} routes add up to ${v.toFixed(0)}% of seaborne ${k} (> 100%)`);
  if (T.lng) check(Math.abs(T.lng.value - (LNG_TOTAL ?? T.lng.value)) < 0.05, `${F} seaborneTotals.lng (${T.lng.value}) ≠ lng.json globalTrade2025Mt (${LNG_TOTAL})`);
  (D.glossary || []).forEach((g, i) => check(Array.isArray(g) && g.length === 2 && isStr(g[0]) && isStr(g[1]), `${F} glossary[${i}]: expected [term, definition]`));
  return { routes: D.routes.length, chokepoints: D.chokepoints.length, sharePct: Object.fromEntries(Object.entries(shareSum).map(([k, v]) => [k, Math.round(v)])) };
}

// ------------------------------------------------------------ prices.json
function validatePrices(D) {
  const F = 'prices.json';
  requireFields(F, D, ['lastUpdated', 'source', 'monthly', 'jkmSpot', 'annotations', 'storage']);
  check(isDate(D.lastUpdated), `${F}: lastUpdated must be YYYY-MM-DD`);
  // the page plots these keys; one source covers the whole table, plus the edition per month
  const keys = ['ttf', 'hh', 'japanLng'];
  keys.forEach((k) => check(D.series && isStr(D.series[k]?.name), `${F}: series.${k}.name missing`));
  let prev = null;
  D.monthly.forEach((r, i) => {
    const w = `${F} monthly[${i}] (${r.month})`;
    check(typeof r.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(r.month), `${w}: month must be YYYY-MM`);
    keys.forEach((k) => check(isNum(r[k]) && r[k] > 0 && r[k] < 100, `${w}: ${k} must be a price in (0, 100) $/MMBtu`));
    check(isStr(r.edition), `${w}: edition (source) missing`);
    if (prev) {
      const [y0, m0] = prev.split('-').map(Number), [y1, m1] = r.month.split('-').map(Number);
      check((y1 * 12 + m1) - (y0 * 12 + m0) === 1, `${w}: months must be consecutive (previous ${prev})`);
    }
    prev = r.month;
  });
  D.jkmSpot.forEach((d, i) => {
    const w = `${F} jkmSpot[${i}]`;
    check(isDate(d.date), `${w}: bad date`);
    check(isNum(d.value) && d.value > 0 && d.value < 100, `${w}: bad value`);
    check(isStr(d.source), `${w}: source missing`);
  });
  D.annotations.forEach((a, i) => check(isDate(a.date) && isStr(a.label), `${F} annotations[${i}]: needs date + label`));
  const S = D.storage;
  requireFields(`${F} storage`, S, ['target', 'fill2026', 'fill2025', 'fiveYearAvg', 'fiveYearRange']);
  check(isNum(S.target?.value) && isStr(S.target?.source), `${F} storage.target: needs value + source`);
  ['fill2026', 'fill2025', 'fiveYearAvg'].forEach((k) => (S[k] || []).forEach((d, i) => {
    const w = `${F} storage.${k}[${i}]`;
    check(isDate(d.date), `${w}: bad date`);
    check(isNum(d.value) && d.value >= 0 && d.value <= 100, `${w}: value must be a % in [0, 100]`);
    check(isStr(d.source), `${w}: source missing`);
  }));
  (S.fiveYearRange || []).forEach((b, i) => check(isDate(b.date) && isNum(b.min) && isNum(b.max) && b.min <= b.max && isStr(b.source),
    `${F} storage.fiveYearRange[${i}]: needs date, min <= max, source`));
  const sorted = (arr) => arr.every((d, i) => !i || d.date > arr[i - 1].date);
  check(sorted(S.fill2026 || []), `${F} storage.fill2026: dates must be ascending (the page draws a line through them)`);
  check(sorted(S.fiveYearAvg || []), `${F} storage.fiveYearAvg: dates must be ascending`);
  return { months: D.monthly.length, from: D.monthly[0]?.month, to: D.monthly.at(-1)?.month, storagePoints: (S.fill2026 || []).length };
}

// ------------------------------------------------------------ fleet.json
function validateFleet(D) {
  const F = 'fleet.json';
  requireFields(F, D, ['lastUpdated', 'charter', 'annotations', 'fleet', 'canalFees']);
  check(isDate(D.lastUpdated), `${F}: lastUpdated must be YYYY-MM-DD`);
  const C = D.charter;
  ['atlantic', 'pacific'].forEach((k) => check(isStr(C.series?.[k]?.name), `${F}: charter.series.${k}.name missing`));
  check(isStr(C.source), `${F}: charter.source missing`);
  C.prints.forEach((p, i) => {
    const w = `${F} charter.prints[${i}] (${p.date})`;
    check(isDate(p.date), `${w}: bad date`);
    check(p.atlantic != null || p.pacific != null, `${w}: needs an atlantic or pacific value`);
    ['atlantic', 'pacific'].forEach((k) => p[k] == null || check(isNum(p[k]) && p[k] > 0 && p[k] < 600000, `${w}: ${k} must be $/day in (0, 600000)`));
    check(isStr(p.source), `${w}: source missing`);
    check(!i || p.date > C.prints[i - 1].date, `${w}: prints must be in ascending date order`);
  });
  check(C.prints.some((p) => p.atlantic != null) && C.prints.some((p) => p.pacific != null), `${F}: the voyage calculator needs at least one print per basin`);
  D.annotations.forEach((a, i) => check(isDate(a.date) && isStr(a.label), `${F} annotations[${i}]: needs date + label`));
  const FL = D.fleet;
  check(isStr(FL.source), `${F}: fleet.source missing`);
  FL.deliveries.forEach((d, i) => check(Number.isInteger(d.year) && Number.isInteger(d.ships) && d.ships > 0 && isStr(d.source) && (!i || d.year === FL.deliveries[i - 1].year + 1),
    `${F} fleet.deliveries[${i}]: needs consecutive year, integer ships > 0, source`));
  FL.snapshots.forEach((x, i) => check(isDate(x.date) && Number.isInteger(x.active) && Number.isInteger(x.orderbook) && isStr(x.source) && (!i || x.date > FL.snapshots[i - 1].date),
    `${F} fleet.snapshots[${i}]: needs ascending date, integer active + orderbook, source`));
  (FL.orders || []).forEach((o, i) => check(isStr(o.period) && Number.isInteger(o.ships) && isStr(o.source), `${F} fleet.orders[${i}]: needs period, ships, source`));
  const P = D.canalFees?.panama, S = D.canalFees?.suez;
  check(isNum(D.canalFees?.cargoM3) && D.canalFees.cargoM3 > 100000, `${F} canalFees.cargoM3: expected a carrier size in m³`);
  check(isNum(P?.ratePerM3) && P.ratePerM3 > 0 && P.ratePerM3 < 10 && isStr(P.source), `${F} canalFees.panama: needs ratePerM3 ($/m³) + source`);
  check(isNum(S?.perTransitUsd) && S.perTransitUsd > 0 && isStr(S.source) && S.estimate === true, `${F} canalFees.suez: needs perTransitUsd + source, flagged estimate`);
  return { prints: C.prints.length, latest: C.prints.at(-1)?.date, deliveryYears: FL.deliveries.map((d) => d.year).join('–') };
}

// ------------------------------------------------------------ agri.json
// Runs fn and returns its result plus the errors it added (and removes them from the CLI list),
// so unit tests can inspect one validateAgri call.
export function collect(fn) {
  const before = errors.length;
  const result = fn();
  return { result, errors: errors.splice(before) };
}

// Validator-side router for agri.json: graph from leg paths + extraLanes, Dijkstra between hubs.
// Mirrors validateRouter (lng) and the page's shortest(): closed chokepoints block their graph
// nodes (AGRI_CHOKE_NODES), except the start node and the target.
export function agriRouter(D) {
  const resolve = (p) => p.map((x) => (typeof x === 'string'
    ? { lat: D.points[x][0], lon: D.points[x][1], key: x } : { lat: x[0], lon: x[1], key: `${x[0]},${x[1]}` }));
  const nodes = new Map(), adj = new Map();
  const addPath = (wps) => {
    wps.forEach((w) => { if (!nodes.has(w.key)) { nodes.set(w.key, w); adj.set(w.key, []); } });
    for (let i = 0; i < wps.length - 1; i++) {
      const d = geoDistance([wps[i].lon, wps[i].lat], [wps[i + 1].lon, wps[i + 1].lat]) * NM_PER_RAD;
      adj.get(wps[i].key).push({ to: wps[i + 1].key, d }); adj.get(wps[i + 1].key).push({ to: wps[i].key, d });
    }
  };
  (D.legs || []).forEach((l) => { addPath(resolve(l.path)); if (l.path2026) addPath(resolve(l.path2026)); });
  (D.extraLanes || []).forEach((r) => addPath(resolve(r)));
  const nearest = (o) => {
    let best = null, bd = Infinity;
    nodes.forEach((n, k) => { const d = geoDistance([o.lon, o.lat], [n.lon, n.lat]); if (d < bd) { bd = d; best = k; } });
    return { key: best, nm: bd * NM_PER_RAD };
  };
  const hubNode = (id) => { const h = (D.hubs || []).find((x) => x.id === id); return h ? nearest(h) : null; };
  const shortest = (fromHub, toHub, closed = new Set()) => {
    const a = hubNode(fromHub), b = hubNode(toHub);
    if (!a || !b || !a.key || !b.key) return null;
    const blocked = new Set();
    closed.forEach((c) => (AGRI_CHOKE_NODES[c] || []).forEach((n) => blocked.add(n)));
    const dist = new Map([[a.key, 0]]), prev = new Map(), done = new Set();
    for (;;) {
      let u = null, ud = Infinity;
      dist.forEach((d, k) => { if (!done.has(k) && d < ud) { ud = d; u = k; } });
      if (u === null) return null;
      if (u === b.key) break;
      done.add(u);
      for (const { to, d } of adj.get(u)) {
        if (blocked.has(to) && to !== b.key) continue;
        if (ud + d < (dist.get(to) ?? Infinity)) { dist.set(to, ud + d); prev.set(to, u); }
      }
    }
    const route = [b.key];
    while (prev.has(route[0])) route.unshift(prev.get(route[0]));
    return { nm: dist.get(b.key), nodes: route };
  };
  return { shortest, hubNode, hasNode: (k) => nodes.has(k), nodeCount: nodes.size };
}

// Pairs that must be cut off when their passages are closed, and routable when open. Checked only
// when both hubs exist in the data. US Gulf → China also has a Suez route, which reaches Asia
// through Bab-el-Mandeb, so the Red Sea has to be closed too for the cut-off to hold.
const AGRI_CUTOFFS = [
  { from: 'us-gulf', to: 'china-east', closed: ['panama', 'cape', 'redsea'], label: 'US Gulf → China with Panama, the Cape and the Red Sea closed' },
  { from: 'mesaieed', to: 'india', closed: ['hormuz'], label: 'Mesaieed → India with Hormuz closed' },
];

export function validateAgri(D) {
  const F = 'agri.json';
  requireFields(F, D, ['lastUpdated', 'notes', 'sources', 'points', 'chokepoints', 'hubs', 'legs', 'regions', 'anchorages',
    'events', 'timeline', 'zones', 'seas', 'extraLanes', 'primer', 'voyage', 'tariffs', 'drivers']);
  check(isDate(D.lastUpdated), `${F}: lastUpdated must be YYYY-MM-DD`);
  check(Array.isArray(D.sources) && D.sources.length > 0 && D.sources.every(isStr), `${F}: sources must be a non-empty list of strings`);

  for (const [k, p] of Object.entries(D.points || {})) {
    check(Array.isArray(p) && p.length === 3 && isLat(p[0]) && isLon(p[1]) && isStr(p[2]), `${F} points.${k}: expected [lat, lon, name], got ${JSON.stringify(p)}`);
  }
  const pathOk = (where, p) => {
    if (!check(Array.isArray(p) && p.length >= 2, `${where}: path needs >= 2 points`)) return;
    p.forEach((x, i) => {
      if (typeof x === 'string') check(x in (D.points || {}), `${where}[${i}]: unknown point "${x}"`);
      else check(Array.isArray(x) && isLat(x[0]) && isLon(x[1]), `${where}[${i}]: bad [lat, lon] ${JSON.stringify(x)}`);
    });
  };
  const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const isSlug = (v) => typeof v === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v);

  const chokeIds = new Set((D.chokepoints || []).map((c) => c.id));
  unique(`${F} chokepoints`, D.chokepoints || [], 'id');
  (D.chokepoints || []).forEach((c, i) => {
    const w = `${F} chokepoints[${i}] ${c.id}`;
    requireFields(w, c, ['id', 'name', 'why', 'status2026', 'statusText', 'source']);
    latLon(w, c);
    inSet(w, c.status2026, AGRI_STATUS, 'status2026');
    check(c.id in AGRI_CHOKE_NODES, `${w}: no CHOKE_NODES entry in agri.js, so closing it would block nothing`);
  });
  AGRI_CHOKE_IDS.forEach((id) => check(chokeIds.has(id), `${F}: chokepoint ${id} is missing`));

  const hubById = new Map((D.hubs || []).map((h) => [h.id, h]));
  const commoditiesOf = (h) => (Array.isArray(h.commodities) ? h.commodities : []);
  unique(`${F} hubs`, D.hubs || [], 'id');
  (D.hubs || []).forEach((h, i) => {
    const w = `${F} hubs[${i}] ${h.id}`;
    requireFields(w, h, ['id', 'name', 'country', 'type', 'commodities', 'note', 'source']);
    check(isSlug(h.id), `${w}: id must be a slug`);
    latLon(w, h);
    inSet(w, h.type, AGRI_HUB_TYPE, 'type');
    check(Array.isArray(h.commodities) && h.commodities.length > 0, `${w}: commodities must be a non-empty list`);
    commoditiesOf(h).forEach((c) => inSet(w, c, AGRI_COMMODITY, 'commodity'));
    for (const [c, e] of Object.entries(h.exportsMt || {})) {
      inSet(`${w} exportsMt`, c, AGRI_COMMODITY, 'commodity');
      check(isNum(e?.mt) && e.mt >= 0 && Number.isInteger(e.year) && isStr(e.source), `${w} exportsMt.${c}: needs mt >= 0, integer year, source`);
    }
  });
  // deep links find hubs by name slug: unique, and the short form (bracketed suffix dropped) must not hit another hub
  {
    const rows = D.hubs || [], full = rows.map((r) => slug(r.name || ''));
    full.forEach((s, i) => check(s && full.indexOf(s) === i, `${F} hubs[${i}] ${rows[i].name}: link slug "${s}" is empty or not unique`));
    rows.forEach((r, i) => {
      const short = slug((r.name || '').replace(/\s*\(.*?\)/g, ''));
      check(short === full[i] || !full.includes(short), `${F} hubs[${i}] ${r.name}: short link slug "${short}" is another hub's full slug`);
    });
  }

  let flowLegs = 0, directionLegs = 0;
  unique(`${F} legs`, D.legs || [], 'id');
  (D.legs || []).forEach((l, i) => {
    const w = `${F} legs[${i}] ${l.id}`;
    requireFields(w, l, ['id', 'commodity', 'kind', 'from', 'to', 'path', 'via', 'reported', 'status2026', 'statusText', 'days', 'why', 'source']);
    check(isSlug(l.id), `${w}: id must be a slug`);
    inSet(w, l.commodity, AGRI_COMMODITY, 'commodity');
    inSet(w, l.kind, AGRI_LEG_KIND, 'kind');
    inSet(w, l.reported, AGRI_REPORTED, 'reported');
    inSet(w, l.status2026, AGRI_STATUS, 'status2026');
    if (l.kind === 'flow') {
      flowLegs++;
      check(isNum(l.mt) && l.mt >= 0, `${w}: flow legs need mt >= 0 (needs mt)`);
    } else if (l.kind === 'direction') {
      directionLegs++;
      check(l.mt == null, `${w}: direction legs carry no mt`);
    }
    check(Number.isInteger(l.year), `${w}: every leg needs an integer year (of its tonnage, or of the totals it quotes)`);
    if (l.mt2026 != null) check(isNum(l.mt2026) && l.mt2026 >= 0 && l.kind === 'flow', `${w}: mt2026 must be >= 0, on a flow leg`);
    // a 2026 status or tonnage needs its own source; a reroute needs its 2026 path and days
    if (l.status2026 !== 'normal' || l.mt2026 != null) check(isStr(l.statusSource), `${w}: a 2026 status other than normal, or an mt2026, needs a statusSource`);
    check(!!l.path2026 === (l.status2026 === 'rerouted'), `${w}: path2026 is required on rerouted legs and only there`);
    if (l.path2026) check(isStr(l.days2026), `${w}: path2026 needs days2026`);
    if (l.estimate != null) check(l.estimate === true && l.kind === 'flow', `${w}: estimate must be true, on a flow leg`);
    if (l.partner != null) check(isStr(l.partner), `${w}: partner must be a non-empty string`);
    const from = hubById.get(l.from), to = hubById.get(l.to);
    check(!!from, `${w}: from "${l.from}" is an unknown hub`);
    check(!!to, `${w}: to "${l.to}" is an unknown hub`);
    if (from) check(from.type === 'export', `${w}: from hub ${l.from} must be an export hub`);
    if (to) check(to.type === 'import', `${w}: to hub ${l.to} must be an import hub`);
    pathOk(`${w} path`, l.path);
    if (l.path2026) pathOk(`${w} path2026`, l.path2026);
    check(Array.isArray(l.via), `${w}: via must be an array`);
    (l.via || []).forEach((v) => check(chokeIds.has(v), `${w}: via "${v}" is an unknown chokepoint id`));
  });

  const events = D.events || [];
  unique(`${F} events`, events, 'id');
  events.forEach((e, i) => {
    const w = `${F} events[${i}] ${e.title}`;
    check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e.id || ''), `${w}: id must be a lowercase slug (stable deep-link key, #event=<id>)`);
    event(w, e, AGRI_EVENT);
    check(isDate(e.date), `${w}: date must be YYYY-MM-DD`);
    if (e.commodity != null) check(e.commodity === 'all' || AGRI_COMMODITY.has(e.commodity), `${w}: commodity "${e.commodity}" must be a commodity key or "all"`);
    check(/https?:\/\//.test(e.source || ''), `${w}: source needs a URL`);
    // the events list is shown in data order; deep links use the stable id, not the position
    check(!i || e.date >= events[i - 1].date, `${w}: events must be in date order`);
  });
  (D.zones || []).forEach((z, i) => zone(`${F} zones[${i}] ${z.name}`, z, AGRI_ZONE));
  (D.seas || []).forEach((s, i) => { requireFields(`${F} seas[${i}]`, s, ['name']); latLon(`${F} seas[${i}] ${s.name}`, s); });
  (D.extraLanes || []).forEach((r, i) => pathOk(`${F} extraLanes[${i}]`, r));
  (D.timeline || []).forEach((t, i) => { requireFields(`${F} timeline[${i}]`, t, ['date', 'text']); check(isDate(t.date), `${F} timeline[${i}]: bad date`); });

  unique(`${F} regions`, D.regions || [], 'id');
  (D.regions || []).forEach((r, i) => {
    const w = `${F} regions[${i}] ${r.id}`;
    requireFields(w, r, ['id', 'name', 'country', 'crops', 'noaa']);
    latLon(w, r);
    (r.crops || []).forEach((c) => inSet(w, c, AGRI_COMMODITY, 'crop'));
    check(/^[A-Z]{3}$/.test(r.noaa?.country ?? '') && Number.isInteger(r.noaa?.provinceId) && isStr(r.noaa?.province), `${w}: noaa needs country (ISO3), integer provinceId and the province name NOAA returns for it`);
  });
  unique(`${F} anchorages`, D.anchorages || [], 'id');
  (D.anchorages || []).forEach((a, i) => {
    const w = `${F} anchorages[${i}] ${a.id}`;
    requireFields(w, a, ['id', 'name', 'aoi']);
    latLon(w, a);
    const ring = a.aoi || [];
    check(ring.length >= 4 && ring.every((p) => Array.isArray(p) && isLon(p[0]) && isLat(p[1])), `${w}: aoi must be a ring of >= 4 [lon, lat] points`);
    check(ring.length > 0 && JSON.stringify(ring[0]) === JSON.stringify(ring.at(-1)), `${w}: aoi ring must be closed`);
  });

  const P = D.primer || {};
  // each chain step links to the section with its evidence: `link` (and any `more[].link`) is an element id in agri.html
  const htmlIds = new Set([...read('agri.html').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  validateDrivers(D.drivers || {}, htmlIds);
  (P.chain || []).forEach((c, i) => {
    requireFields(`${F} primer.chain[${i}]`, c, ['step', 'text', 'link', 'linkText']);
    for (const l of [c, ...(c.more || [])]) {
      check(typeof l.link === 'string' && /^#[a-z0-9-]+$/.test(l.link) && htmlIds.has(l.link.slice(1)), `${F} primer.chain[${i}] ${c.step}: link "${l.link}" is not an element id in agri.html`);
      check(typeof l.linkText === 'string' && l.linkText.trim().length > 0, `${F} primer.chain[${i}] ${c.step}: link "${l.link}" needs a linkText`);
    }
  });
  (P.calendar || []).forEach((c, i) => { requireFields(`${F} primer.calendar[${i}]`, c, ['commodity', 'origin', 'months']); inSet(`${F} primer.calendar[${i}]`, c.commodity, AGRI_COMMODITY, 'commodity'); });
  (P.glossary || []).forEach((g, i) => requireFields(`${F} primer.glossary[${i}]`, g, ['term', 'text']));
  (P.units || []).forEach((u, i) => { requireFields(`${F} primer.units[${i}]`, u, ['from', 'to', 'source']); check(isNum(u.factor) && u.factor > 0, `${F} primer.units[${i}]: factor must be > 0`); });

  const V = D.voyage || {};
  for (const [k, d] of Object.entries(V.defaults || {})) {
    const w = `${F} voyage.defaults.${k}`;
    check(isNum(d?.value), `${w}: needs a numeric value`);
    check(isStr(d?.source) || d?.assumption === true, `${w}: needs a source, or assumption: true`);
  }
  if (Object.keys(V.panamaToll || {}).length) {
    const t = V.panamaToll;
    check(isNum(t.ballastFactor) && t.ballastFactor > 0 && t.ballastFactor <= 1 && isStr(t.source), `${F} voyage.panamaToll: needs ballastFactor (0-1] and source`);
    for (const k of ['regular', 'super', 'neopanamax']) check(isNum(t.sizes?.[k]?.fixedUsd) && isNum(t.sizes?.[k]?.perDwtUsd), `${F} voyage.panamaToll.sizes.${k}: needs fixedUsd and perDwtUsd`);
  }
  (V.routeRates || []).forEach((r, i) => {
    const w = `${F} voyage.routeRates[${i}]`;
    check(hubById.has(r.from) && hubById.has(r.to), `${w}: from/to must be hub ids`);
    check(isNum(r.usdPerT) && r.usdPerT > 0, `${w}: usdPerT must be > 0`);
    check(isDate(r.date), `${w}: bad date`);
    check(isStr(r.source), `${w}: source missing`);
  });
  for (const k of ['chinaOnUsSoy', 'chinaOnBrazilSoy']) {
    const rows = D.tariffs?.[k];
    if (!check(Array.isArray(rows), `${F} tariffs.${k}: must be an array`)) continue;
    rows.forEach((r, i) => {
      const w = `${F} tariffs.${k}[${i}]`;
      check(isDate(r.from), `${w}: bad from date`);
      check(isNum(r.ratePct) && r.ratePct >= 0 && r.ratePct <= 500, `${w}: ratePct must be a % in [0, 500]`);
      check(isStr(r.source), `${w}: source missing`);
      if (r.additionalPct != null) check(isNum(D.tariffs.baseRatePct) && r.ratePct === D.tariffs.baseRatePct + r.additionalPct, `${w}: ratePct must equal baseRatePct + additionalPct`);
      check(!i || r.from > rows[i - 1].from, `${w}: rows must be in ascending date order`);
    });
  }

  // router: every export hub reaches every import hub that shares a commodity with all passages open
  let routable = 0;
  if ((D.hubs || []).every((h) => isLat(h.lat) && isLon(h.lon)) && (D.legs || []).every((l) => [l.path, l.path2026 || []].every((p) => Array.isArray(p) && p.every((x) => typeof x !== 'string' || x in D.points)))) {
    const R = agriRouter(D);
    // "close X" must block something: every graph node listed for a chokepoint in the data is a lane node
    for (const c of D.chokepoints || []) (AGRI_CHOKE_NODES[c.id] || []).forEach((n) => check(R.hasNode(n), `router: CHOKE_NODES.${c.id} node "${n}" is not a node in the lane graph`));
    for (const h of D.hubs || []) { const n = R.hubNode(h.id); check(n && n.nm < 600, `router: hub ${h.id} is ${n ? Math.round(n.nm) : '?'} nm from the nearest lane node`); }
    for (const a of (D.hubs || []).filter((h) => h.type === 'export')) {
      for (const b of (D.hubs || []).filter((h) => h.type === 'import' && commoditiesOf(h).some((c) => commoditiesOf(a).includes(c)))) {
        if (check(R.shortest(a.id, b.id, new Set()), `router: no route ${a.id} → ${b.id}`)) routable++;
      }
    }
    for (const c of AGRI_CUTOFFS) {
      if (!hubById.has(c.from) || !hubById.has(c.to)) continue;
      check(R.shortest(c.from, c.to, new Set()), `router: ${c.from} → ${c.to} not routable with all passages open`);
      check(!R.shortest(c.from, c.to, new Set(c.closed)), `router: ${c.label} should be cut off, but a route exists`);
    }
  }
  return { hubs: (D.hubs || []).length, legs: (D.legs || []).length, flowLegs, directionLegs, events: events.length, routable };
}

// Price-drivers diagram (agri.json `drivers`): structure only. Nodes sit inside the viewBox and link to a section
// of agri.html; a node shows a reading from agri-drivers.js or says why it has none (readingNote). Edges join
// known nodes with a polarity. A loop is a closed path (last node back to the first) along edges, and its kind
// must match the signs: an odd number of "-" edges is balancing, an even number reinforcing. Text that states a
// number needs a source with a URL on the same node or edge.
function validateDrivers(R, htmlIds) {
  const F = 'agri.json drivers';
  const vb = R.viewBox;
  if (!check(Array.isArray(vb) && vb.length === 4 && vb.every(isNum) && vb[2] > 0 && vb[3] > 0, `${F}: viewBox must be [x, y, width, height]`)) return;
  const nodes = Array.isArray(R.nodes) ? R.nodes : [], edges = Array.isArray(R.edges) ? R.edges : [], loops = Array.isArray(R.loops) ? R.loops : [];
  check(nodes.length >= 10 && edges.length >= nodes.length - 1, `${F}: needs >= 10 nodes and enough edges to connect them`);
  const ids = new Set(nodes.map((n) => n.id));
  const sourced = (w, o, keys) => { if (keys.some((k) => /\d/.test(o[k] ?? ''))) check(/https?:\/\//.test(o.source ?? ''), `${w}: text states a number, so it needs a source with a URL`); };
  unique(`${F} nodes`, nodes, 'id');
  nodes.forEach((n, i) => {
    const w = `${F} nodes[${i}] ${n.id}`;
    requireFields(w, n, ['id', 'label', 'text', 'how', 'link']);
    check(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n.id ?? ''), `${w}: id must be a slug (deep link #driver=<id>)`);
    check(isNum(n.x) && isNum(n.y) && n.x >= vb[0] && n.x <= vb[0] + vb[2] && n.y >= vb[1] && n.y <= vb[1] + vb[3], `${w}: x, y must lie inside the viewBox`);
    check(typeof n.link === 'string' && /^#[a-z0-9-]+$/.test(n.link) && htmlIds.has(n.link.slice(1)), `${w}: link "${n.link}" is not an element id in agri.html`);
    check(n.reading === null || AGRI_READINGS.has(n.reading), `${w}: reading "${n.reading}" must be null or one of {${[...AGRI_READINGS].join(', ')}}`);
    if (n.reading === null) check(isStr(n.readingNote), `${w}: a node without a reading needs a readingNote saying why`);
    if (n.commodities != null) check(Array.isArray(n.commodities) && n.commodities.length > 0 && n.commodities.every((c) => AGRI_COMMODITY.has(c)), `${w}: commodities must be a non-empty list of commodity keys`);
    sourced(w, n, ['label', 'text', 'how', 'readingNote']);
  });
  const SIGNS = new Set(['+', '-']);
  const edgeSign = new Map();
  edges.forEach((e, i) => {
    const w = `${F} edges[${i}] ${e.from} → ${e.to}`;
    check(ids.has(e.from), `${w}: from "${e.from}" is an unknown node`);
    check(ids.has(e.to), `${w}: to "${e.to}" is an unknown node`);
    check(e.from !== e.to, `${w}: an edge must join two different nodes`);
    check(SIGNS.has(e.sign), `${w}: sign must be "+" or "-", got ${JSON.stringify(e.sign)}`);
    check(isStr(e.text), `${w}: needs a one-line text`);
    check(!edgeSign.has(`${e.from}>${e.to}`), `${w}: duplicate edge`);
    edgeSign.set(`${e.from}>${e.to}`, e.sign);
    sourced(w, e, ['text']);
  });
  check(nodes.every((n) => edges.some((e) => e.from === n.id || e.to === n.id)), `${F}: every node needs at least one edge`);
  check(ids.has('price'), `${F}: the diagram needs a "price" node`);
  unique(`${F} loops`, loops, 'id');
  loops.forEach((l, i) => {
    const w = `${F} loops[${i}] ${l.id}`;
    requireFields(w, l, ['id', 'label', 'kind', 'path', 'text']);
    check(['balancing', 'reinforcing'].includes(l.kind), `${w}: loop kind must be balancing or reinforcing`);
    const p = Array.isArray(l.path) ? l.path : [];
    if (!check(p.length >= 2 && p.every((id) => ids.has(id)) && new Set(p).size === p.length, `${w}: loop path needs >= 2 distinct known nodes`)) return;
    const hops = p.map((id, k) => [id, p[(k + 1) % p.length]]);
    const missing = hops.filter(([a, b]) => !edgeSign.has(`${a}>${b}`));
    if (!check(!missing.length, `${w}: loop path has no edge ${missing.map(([a, b]) => `${a} → ${b}`).join(', ')} (a loop closes back on its first node)`)) return;
    const neg = hops.filter(([a, b]) => edgeSign.get(`${a}>${b}`) === '-').length;
    check(l.kind === (neg % 2 ? 'balancing' : 'reinforcing'), `${w}: loop kind "${l.kind}" contradicts its edge signs (${neg} negative)`);
    // an input sits outside the loop and feeds it directly or through one intermediate node (weather → yields → production)
    const into = (x) => edges.filter((e) => e.from === x).map((e) => e.to);
    const reaches = (id) => into(id).some((t) => p.includes(t) || into(t).some((u) => p.includes(u)));
    (l.inputs ?? []).forEach((id) => check(ids.has(id) && !p.includes(id) && reaches(id), `${w}: loop input "${id}" must be a node outside the loop with an edge into it, directly or through one node`));
    sourced(w, l, ['label', 'text']);
  });
  // every node belongs to a loop, on its path or as an input (the phone view groups the cards by loop)
  const homed = new Set(loops.flatMap((l) => [...(Array.isArray(l.path) ? l.path : []), ...(Array.isArray(l.inputs) ? l.inputs : [])]));
  nodes.forEach((n) => check(homed.has(n.id), `${F} node ${n.id}: not on any loop path or in any loop's inputs`));
  return { nodes: nodes.length, edges: edges.length, loops: loops.length };
}

// ------------------------------------------------------------ derived agri files (written by scripts/agri/)
const isISO = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && !Number.isNaN(Date.parse(v));
function derivedMeta(F, D) {
  requireFields(F, D, ['source', 'licence', 'asOf', 'fetchedAt']);
  check(isDate(D.asOf), `${F}: asOf must be YYYY-MM-DD`);
  check(isISO(D.fetchedAt), `${F}: fetchedAt must be an ISO timestamp`);
}
// Listed top-N rows must be sorted high to low and can never add up to more than the world figure.
function rankedRows(where, rows, valueOf, world) {
  if (!check(Array.isArray(rows) && rows.length > 0, `${where}: needs a non-empty list`)) return;
  rows.forEach((r, i) => {
    check(isStr(r.name), `${where}[${i}]: missing name`);
    check(isNum(valueOf(r)) && valueOf(r) >= 0, `${where}[${i}] ${r.name}: value must be a number >= 0`);
  });
  check(rows.every((r, i) => i === 0 || valueOf(rows[i - 1]) >= valueOf(r)), `${where}: rows must be sorted high to low`);
  check(isNum(world) && rows.reduce((s, r) => s + valueOf(r), 0) <= world + 0.0015, `${where}: listed rows add up to more than the world total ${world}`);
}
export function validatePsd(D) {
  const F = 'psd.json';
  derivedMeta(F, D);
  requireFields(F, D, ['years', 'crops']);
  const years = D.years || [];
  check(Array.isArray(years) && years.length >= 1 && years.every((y) => /^\d{4}\/\d{2}$/.test(y)), `${F}: years must look like "2025/26"`);
  const last = years.at(-1);
  check(D.balanceUnits?.mt === 'million tonnes' && D.balanceUnits?.area === 'million hectares', `${F}: balanceUnits must be {mt: "million tonnes", area: "million hectares"}`);
  for (const crop of ['soy', 'corn', 'wheat']) {
    check(AGRI_COMMODITY.has(crop), `${F}: ${crop} is not a COMMODITY in agri.js`);
    const c = D.crops?.[crop];
    if (!check(c, `${F}: crops.${crop} missing`)) continue;
    for (const side of ['exporters', 'importers']) {
      const w = c.world?.[side === 'exporters' ? 'exports' : 'imports'];
      for (const y of years) {
        check(isNum(w?.[y]) && w[y] > 0, `${F} crops.${crop}.world: no ${side === 'exporters' ? 'exports' : 'imports'} total for ${y}`);
        rankedRows(`${F} crops.${crop}.${side} ${y}`, [...(c[side] || [])].sort((a, b) => (b.mt?.[y] ?? 0) - (a.mt?.[y] ?? 0)), (r) => r.mt?.[y], w?.[y]);
      }
      check((c[side] || []).every((r, i, a) => i === 0 || a[i - 1].mt?.[last] >= r.mt?.[last]), `${F} crops.${crop}.${side}: list must be ordered by ${last}`);
    }
    // balance sheet: world plus the listed countries, four attributes, every year, positive numbers (million t / million ha)
    const bal = c.balance;
    if (!check(bal && bal.world && bal.China, `${F}: crops.${crop}.balance needs world and China`)) continue;
    for (const [who, b] of Object.entries(bal)) for (const k of ['production', 'endingStocks', 'areaHarvested', 'domesticConsumption']) {
      for (const y of years) check(isNum(b?.[k]?.[y]) && b[k][y] >= 0, `${F} crops.${crop}.balance.${who}.${k}: no number for ${y}`);
    }
    for (const y of years) for (const k of ['production', 'domesticConsumption']) {
      check(bal.China[k][y] <= bal.world[k][y], `${F} crops.${crop}.balance.China.${k} ${y}: more than the world total`);
    }
  }
  return { years: years.join(', '), asOf: D.asOf };
}
export function validateFert(D) {
  const F = 'fert.json';
  derivedMeta(F, D);
  requireFields(F, D, ['year', 'products', 'shares']);
  check(Number.isInteger(D.year) && D.year >= 2000, `${F}: year must be an integer`);
  for (const p of ['urea', 'ammonia', 'potash', 'dap']) {
    const x = D.products?.[p];
    if (!check(x, `${F}: products.${p} missing`)) continue;
    rankedRows(`${F} products.${p}`, x.exporters, (r) => r.mt, x.world);
    (x.exporters || []).forEach((r) => check(/^[A-Z]$/.test(r.flag ?? ''), `${F} products.${p} ${r.name}: needs the one-letter FAOSTAT flag`));
  }
  check(Array.isArray(D.shares) && D.shares.length > 0, `${F}: shares must be a non-empty list`);
  (D.shares || []).forEach((s, i) => check(isStr(s.label) && isStr(s.text) && /https?:\/\//.test(s.source ?? ''), `${F} shares[${i}]: needs label, text and a source URL`));
  return { year: D.year, asOf: D.asOf };
}
export function validatePinkSheet(D) {
  const F = 'prices.json';
  derivedMeta(F, D);
  requireFields(F, D, ['latest', 'series']);
  const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m ?? '');
  check(isMonth(D.latest), `${F}: latest must be YYYY-MM`);
  const GROUPS = ['grains', 'oilseeds', 'fertiliser', 'energy'];
  const UNITS = { energy: ['$/bbl', '$/mmbtu'] }; // every other group is US$/mt
  const ids = Object.keys(D.series || {});
  for (const g of GROUPS) check(ids.some((id) => D.series[id].group === g), `${F}: no series in group ${g}`);
  let newest = '';
  for (const id of ids) {
    const s = D.series[id], w = `${F} series.${id}`;
    const units = UNITS[s.group] ?? ['US$/mt'];
    check(GROUPS.includes(s.group) && isStr(s.label) && units.includes(s.unit), `${w}: needs group (${GROUPS.join('/')}), label and unit ${units.map((u) => `"${u}"`).join(' or ')}`);
    const pts = s.points || [];
    check(pts.length >= 12, `${w}: only ${pts.length} points`);
    check(pts.every((p, i) => isMonth(p[0]) && isNum(p[1]) && p[1] > 0 && (i === 0 || pts[i - 1][0] < p[0])), `${w}: points must be [YYYY-MM, value > 0], strictly ascending by month`);
    if (pts.length) newest = pts.at(-1)[0] > newest ? pts.at(-1)[0] : newest;
    if (s.break) check(isMonth(s.break.month) && isStr(s.break.text) && pts.some((p) => p[0] <= s.break.month) && pts.some((p) => p[0] >= s.break.month), `${w}: break needs a month inside the series and a text`);
  }
  check(newest === D.latest, `${F}: latest ${D.latest} is not the newest month in the series (${newest})`);
  // the affordability chart (urea ÷ maize since 2000-01) needs both series over the same months
  const months = new Set((D.series?.maize?.points || []).map((p) => p[0]));
  const both = (D.series?.urea?.points || []).filter((p) => months.has(p[0])).length;
  check(both > 300, `${F}: urea and maize overlap in only ${both} months, the affordability chart needs more than 300`);
  return { series: ids.length, latest: D.latest, asOf: D.asOf };
}
export function validateSoyCost(D) {
  const F = 'soycost.json';
  derivedMeta(F, D);
  requireFields(F, D, ['destination', 'routes']);
  const ids = ['us-davenport', 'br-mt-santos-truck', 'br-mt-santos-rail', 'br-mt-santarem'];
  for (const id of ids) check(id in (D.routes || {}), `${F}: routes.${id} missing`);
  const STEPS = ['truck', 'barge', 'rail', 'ocean', 'farm', 'transport', 'landed'];
  for (const [id, r] of Object.entries(D.routes || {})) {
    const w = `${F} routes.${id}`, qs = r.quarters || [];
    check(isStr(r.label) && isStr(r.origin) && isStr(r.port) && ['barge', 'truck', 'rail', 'arco-norte'].includes(r.mode) && ['g9w7-d2kh', 'j7xv-dz9h'].includes(r.dataset), `${w}: needs label, origin, port, mode and dataset`);
    check(qs.length > 0, `${w}: no quarters`);
    check(qs.every((x, i) => /^\d{4}Q[1-4]$/.test(x.q ?? '') && (i === 0 || qs[i - 1].q < x.q)), `${w}: quarters must be YYYYQn, strictly ascending`);
    check(qs.every((x) => STEPS.every((k) => x[k] === null || (isNum(x[k]) && x[k] >= 0)) && typeof x.landedIsSum === 'boolean'), `${w}: step costs must be numbers >= 0 or null (never 0 for an unused step) and landedIsSum a boolean`);
    check(qs.every((x) => !x.landedIsSum || x.landed === null || (isNum(x.farm) && isNum(x.transport) && Math.abs(x.landed - (x.farm + x.transport)) <= 0.05)), `${w}: landed must equal farm + transport within 0.05 when landedIsSum`);
  }
  return { routes: Object.keys(D.routes || {}).length, asOf: D.asOf };
}
export function validateFx(D) {
  const F = 'fx.json';
  derivedMeta(F, D);
  const s = D.series?.brlPerUsd, pts = s?.points || [];
  check(!!s && isStr(s.label) && s.unit === 'BRL per USD' && isStr(s.basis), `${F}: series.brlPerUsd needs label, unit "BRL per USD" and basis`);
  check(pts.length >= 100, `${F} brlPerUsd: only ${pts.length} points, the driver reading needs 100 or more`);
  check(pts.every((p, i) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p[0] ?? '') && isNum(p[1]) && p[1] > 0 && p[1] < 50 && (i === 0 || pts[i - 1][0] < p[0])), `${F} brlPerUsd: points must be [YYYY-MM, 0 < rate < 50], strictly ascending by month`);
  check(isDate(D.latestDay) && D.asOf === D.latestDay, `${F}: latestDay must be YYYY-MM-DD and equal asOf`);
  return { months: pts.length, latest: pts.at(-1)?.[0], asOf: D.asOf };
}
export function validateFreight(D) {
  const F = 'freight.json';
  derivedMeta(F, D);
  const isMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m ?? '');
  for (const k of ['gulf_japan', 'pnw_japan']) {
    const pts = D.monthly?.[k] || [];
    check(pts.length >= 100, `${F} monthly.${k}: only ${pts.length} points, the chart needs 100 or more`);
    check(pts.every((p, i) => isMonth(p[0]) && isNum(p[1]) && p[1] > 0 && (i === 0 || pts[i - 1][0] < p[0])), `${F} monthly.${k}: points must be [YYYY-MM, value > 0], strictly ascending by month`);
  }
  const fx = D.fixtures || {};
  check(isDate(fx.date) && /^https:\/\/\S+\.pdf$/.test(fx.pdf ?? '') && /https?:\/\//.test(fx.source ?? ''), `${F} fixtures: needs date, pdf URL and source URL`);
  check(Array.isArray(fx.rows) && fx.rows.length >= 3, `${F} fixtures: needs 3 or more rows`);
  (fx.rows || []).forEach((r, i) => check(isStr(r.route) && isNum(r.usdPerT) && r.usdPerT > 0 && isDate(r.entry), `${F} fixtures.rows[${i}]: needs route, usdPerT > 0 and an entry date`));
  return { gulf: D.monthly?.gulf_japan?.at(-1)?.[0], fixtures: fx.rows?.length, asOf: D.asOf };
}
export function validateChokepoints(D, agri = loadJSON('data/agri.json')) {
  const F = 'chokepoints.json';
  derivedMeta(F, D);
  requireFields(F, D, ['from', 'latestDay', 'chokepoints', 'missing']);
  check(isDate(D.latestDay) && D.asOf === D.latestDay, `${F}: latestDay must be YYYY-MM-DD and equal asOf (the newest data date)`);
  check(Array.isArray(D.missing), `${F}: missing must be a list`);
  const ids = (agri?.chokepoints || []).map((c) => c.id);
  for (const id of ids) check(id in (D.chokepoints || {}) || (D.missing || []).includes(id), `${F}: agri.json chokepoint ${id} is neither fetched nor listed as missing`);
  for (const id of Object.keys(D.chokepoints || {})) {
    const c = D.chokepoints[id], w = `${F} ${id}`;
    check(ids.includes(id), `${w}: not a chokepoint id in agri.json`);
    check(/^chokepoint\d+$/.test(c.portid ?? '') && isStr(c.name), `${w}: needs portid and name`);
    const wk = c.weekly || [];
    check(wk.length >= 100, `${w}: only ${wk.length} weeks`);
    const isMonday = (d) => isDate(d) && new Date(`${d}T00:00:00Z`).getUTCDay() === 1;
    check(wk.every((p, i) => isMonday(p[0]) && isNum(p[1]) && p[1] >= 0 && (i === 0 || wk[i - 1][0] < p[0])), `${w}: weeks must be [Monday YYYY-MM-DD, mean >= 0], strictly ascending`);
    check(wk.every((p, i) => p.length === 2 || (p.length === 3 && p[2] === true && i >= wk.length - 1)), `${w}: only the last week may be partial (third element true)`);
  }
  return { chokepoints: Object.keys(D.chokepoints || {}).length, missing: (D.missing || []).join(',') || 'none', asOf: D.asOf };
}
export function validateBsgi(D) {
  const F = 'bsgi.json';
  derivedMeta(F, D);
  requireFields(F, D, ['total_t', 'cargoLines', 'voyages', 'first', 'last', 'byCommodity', 'months']);
  check(isDate(D.first) && isDate(D.last) && D.first <= D.last && D.asOf === D.last, `${F}: first/last must be dates in order, and asOf must equal last`);
  const sum = (D.byCommodity || []).reduce((t, c) => t + c[1], 0), msum = (D.months || []).reduce((t, m) => t + m.t, 0);
  check(sum === D.total_t && msum === D.total_t, `${F}: commodity (${sum}) and month (${msum}) totals must both equal total_t ${D.total_t}`);
  check((D.byCommodity || []).every((c, i, a) => isStr(c[0]) && Number.isInteger(c[1]) && c[1] > 0 && (i === 0 || a[i - 1][1] >= c[1])), `${F}: byCommodity must be [name, tonnes] sorted high to low`);
  check((D.months || []).every((m, i, a) => /^\d{4}-\d{2}$/.test(m.month) && (i === 0 || a[i - 1].month < m.month) && Object.values(m.byCommodity || {}).reduce((t, v) => t + v, 0) === m.t), `${F}: months must ascend and each month's commodities must add up to its total`);
  check(Number.isInteger(D.voyages) && D.voyages > 0 && D.voyages <= D.cargoLines, `${F}: voyages must be between 1 and cargoLines`);
  return { total_Mt: +(D.total_t / 1e6).toFixed(2), voyages: D.voyages, asOf: D.asOf };
}
export function validateRivers(D) {
  const F = 'rivers.json';
  derivedMeta(F, D);
  const ids = ['stlouis_stage', 'memphis_flow', 'rosario_level'];
  for (const id of ids) check(id in (D.gauges || {}), `${F}: gauges.${id} missing`);
  for (const [id, g] of Object.entries(D.gauges || {})) {
    const w = `${F} ${id}`;
    check(isStr(g.name) && isStr(g.unit) && /^https:\/\//.test(g.source ?? '') && isStr(g.licence), `${w}: needs name, unit, a source URL and licence`);
    check(isDate(g.last) && Number(g.last.slice(0, 4)) === g.year, `${w}: last must be YYYY-MM-DD and in year ${g.year}`);
    const sr = g.series || [];
    check(sr.length >= 30 && sr.every((p, i) => isDate(p[0]) && isNum(p[1]) && (i === 0 || sr[i - 1][0] < p[0])), `${w}: series must be 30 or more [YYYY-MM-DD, number], strictly ascending`);
    check(sr.at(-1)?.[0] === g.last, `${w}: series must end on last (${g.last})`);
    check(sr.length > 0 && Number(sr[0][0].slice(0, 4)) >= g.year - 1, `${w}: series may start no earlier than the year before ${g.year}`);
    const b = g.band || [];
    check(b.length >= 300 && b.every((r, i) => r.length === 4 && Number.isInteger(r[0]) && r[0] >= 1 && r[0] <= 365 && (i === 0 || b[i - 1][0] < r[0]) && r.slice(1).every(isNum) && r[1] <= r[2] && r[2] <= r[3]), `${w}: band must be 300 or more [doy 1..365 ascending, p10 <= p50 <= p90]`);
    check(Number.isInteger(g.bandYears) && g.bandYears >= 5 && Number.isInteger(g.bandFrom) && g.bandFrom >= 1990, `${w}: needs bandYears >= 5 and bandFrom >= 1990`);
  }
  const newest = Object.values(D.gauges || {}).map((g) => g.last).filter(isDate).sort().at(-1);
  check(D.asOf === newest, `${F}: asOf must equal the newest gauge date (${newest})`);
  return { gauges: Object.keys(D.gauges || {}).length, asOf: D.asOf };
}
export function validateVhi(D, agri = loadJSON('data/agri.json')) {
  const F = 'vhi.json';
  derivedMeta(F, D);
  requireFields(F, D, ['normalYears', 'regions']);
  const isWeek = (w) => /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(w ?? '');
  let newest = '';
  for (const r of agri?.regions || []) {
    const g = D.regions?.[r.id], w = `${F} ${r.id}`;
    check(g, `${w}: no entry for this region in agri.json`);
    if (!g) continue;
    check(isStr(g.province) && g.province === r.noaa?.province, `${w}: province "${g.province}" differs from agri.json "${r.noaa?.province}"`);
    const wk = g.weeks || [];
    check(wk.length >= 100 && wk.every((p, i) => isWeek(p[0]) && isNum(p[1]) && p[1] >= 0 && p[1] <= 100 && (i === 0 || wk[i - 1][0] < p[0])), `${w}: weeks must be 100 or more [YYYY-Www, VHI 0..100], strictly ascending`);
    check(wk.at(-1)?.[0] === g.last, `${w}: weeks must end on last (${g.last})`);
    const n = g.normal || [];
    check(n.length >= 52 && n.every((p, i) => Number.isInteger(p[0]) && isNum(p[1]) && p[1] >= 0 && p[1] <= 100 && (i === 0 || n[i - 1][0] < p[0])), `${w}: normal must be 52 or more [week, mean 0..100], ascending`);
    check(n.some((p) => p[0] === Number(g.last?.slice(6))), `${w}: no normal for the latest week ${g.last}`);
    if (g.last > newest) newest = g.last;
  }
  check(D.normalYears === '1982-2025', `${F}: normalYears must be "1982-2025"`);
  check(isDate(D.asOf) && newest !== '', `${F}: asOf must be a YYYY-MM-DD date`);
  return { regions: Object.keys(D.regions || {}).length, latest: newest, asOf: D.asOf };
}
export function validateUsdm(D) {
  const F = 'usdm.json';
  derivedMeta(F, D);
  requireFields(F, D, ['statistic', 'states']);
  const fips = ['17', '18', '19', '20', '27', '31'];
  for (const f of fips) check(f in (D.states || {}), `${F}: states.${f} missing`);
  let newest = '';
  for (const [f, s] of Object.entries(D.states || {})) {
    const w = `${F} ${f}`, wk = s.weeks || [];
    check(fips.includes(f) && /^[A-Z]{2}$/.test(s.abbr ?? ''), `${w}: needs a Corn Belt FIPS code and a two-letter abbreviation`);
    check(wk.length >= 100 && wk.every((p, i) => isDate(p[0]) && isNum(p[1]) && p[1] >= 0 && p[1] <= 100 && (i === 0 || wk[i - 1][0] < p[0])), `${w}: weeks must be 100 or more [YYYY-MM-DD, % 0..100], strictly ascending`);
    if (wk.at(-1)?.[0] > newest) newest = wk.at(-1)[0];
  }
  check(D.asOf === newest, `${F}: asOf must equal the newest week (${newest})`);
  return { states: Object.keys(D.states || {}).length, asOf: D.asOf };
}
export function validateManifest(D) {
  const F = 'manifest.json';
  check(D?.sources && typeof D.sources === 'object', `${F}: missing sources`);
  const entries = Object.entries(D?.sources || {});
  check(entries.length > 0, `${F}: no sources recorded`);
  for (const [id, m] of entries) {
    check(isStr(m.url) && isStr(m.licence), `${F} ${id}: needs url and licence`);
    check(isISO(m.fetchedAt), `${F} ${id}: fetchedAt must be an ISO timestamp`);
    check(Number.isInteger(m.rows) && m.rows >= 0, `${F} ${id}: rows must be an integer >= 0`);
    check(m.status === 'ok' || m.status === 'flag', `${F} ${id}: status must be "ok" or "flag"`);
    check(m.status !== 'flag' || isStr(m.note), `${F} ${id}: a flag needs its reason in note`);
  }
  return { sources: entries.length, flags: entries.filter(([, m]) => m.status === 'flag').map(([id]) => id).join(', ') || 'none' };
}

// EO raster layers (Task 11, written by scripts/eo/): {id: {file, date, legend: {min, max, colors, label, classes?},
// source, licence, fetchedAt}}. Each PNG must exist, be at most 200 kB and 1024x512 (equirectangular -180..180 x 90..-90).
export const EO_LAYERS = ['vhi', 'gdo_fpanv', 'gdo_smang'];
const EO_MAX_BYTES = 200_000;
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export function validateEoLayers(D, dir = path.join(ROOT, 'data/agri/eo')) {
  const F = 'eo/layers.json';
  const ids = Object.keys(D || {});
  check(ids.length > 0, `${F}: no layers`);
  for (const id of ids) {
    const L = D[id], w = `${F} ${id}`;
    if (!check(EO_LAYERS.includes(id), `${w}: unknown layer (expected one of ${EO_LAYERS.join(', ')})`)) continue;
    requireFields(w, L, ['file', 'date', 'legend', 'source', 'licence', 'fetchedAt']);
    check(L.file === `${id}.png`, `${w}: file must be ${id}.png`);
    check(isDate(L.date), `${w}: date must be YYYY-MM-DD`);
    check(isISO(L.fetchedAt), `${w}: fetchedAt must be an ISO timestamp`);
    check(/https?:\/\//.test(L.source ?? ''), `${w}: source needs a URL`);
    const g = L.legend || {};
    check(isNum(g.min) && isNum(g.max) && g.min < g.max, `${w}: legend.min must be below legend.max`);
    check(Array.isArray(g.colors) && g.colors.length >= 2 && g.colors.every(isHex), `${w}: legend.colors must be 2 or more #rrggbb colours`);
    check(isStr(g.label), `${w}: legend.label missing`);
    if (g.classes != null) check(Array.isArray(g.classes) && g.classes.length === g.colors?.length && g.classes.every(isStr), `${w}: legend.classes needs one class label per colour`);
    const png = path.join(dir, `${id}.png`);
    if (!check(fs.existsSync(png), `${w}: ${id}.png missing in data/agri/eo/`)) continue;
    const buf = fs.readFileSync(png);
    check(buf.length <= EO_MAX_BYTES, `${w}: ${id}.png is ${buf.length} bytes, over 200 kB`);
    if (!check(buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('latin1', 12, 16) === 'IHDR', `${w}: ${id}.png is not a PNG`)) continue;
    const [pw, ph] = [buf.readUInt32BE(16), buf.readUInt32BE(20)];
    check(pw === 1024 && ph === 512, `${w}: ${id}.png is ${pw}x${ph}, must be 1024x512`);
  }
  return { layers: ids.join(', '), dates: ids.map((id) => D[id]?.date).join(', ') };
}

// Ships at anchor (Task 12, scripts/eo/anchorage.py): {source, licence, credit, asOf, fetchedAt, method,
// ports: {id: {name, windowDays, params, passes: [{date, count, scene, quicklook?}]}}}. One entry per agri.json
// anchorage, passes oldest first, the latest with its quicklook data/agri/eo/anchor-<id>.png (a PNG of at most 60 kB).
const ANCH_MAX_BYTES = 60_000;
export function validateAnchorage(D, agri = loadJSON('data/agri.json'), dir = path.join(ROOT, 'data/agri/eo')) {
  const F = 'anchorage.json';
  derivedMeta(F, D);
  requireFields(F, D, ['credit', 'method', 'ports']);
  check(/Contains modified Copernicus Sentinel data \d{4}/.test(D.credit ?? ''), `${F}: credit must read "Contains modified Copernicus Sentinel data <year>"`);
  check(/https?:\/\//.test(D.source ?? ''), `${F}: source needs a URL`);
  const ids = (agri?.anchorages || []).map((a) => a.id);
  for (const id of Object.keys(D.ports || {})) check(ids.includes(id), `${F} ${id}: not an anchorage in agri.json`);
  let newest = '';
  for (const id of ids) {
    const p = D.ports?.[id], w = `${F} ${id}`;
    if (!check(p, `${w}: no entry for this anchorage`)) continue;
    const ps = p.passes || [];
    check(ps.length >= 10, `${w}: needs 10 or more passes (has ${ps.length})`);
    check(Number.isInteger(p.windowDays) && p.windowDays > 0, `${w}: windowDays must be a positive integer`);
    ps.forEach((x, i) => {
      check(isDate(x.date), `${w} passes[${i}]: date must be YYYY-MM-DD`);
      check(Number.isInteger(x.count) && x.count >= 0, `${w} passes[${i}]: count must be an integer >= 0`);
      check(i === ps.length - 1 || x.quicklook == null, `${w} passes[${i}]: only the latest pass has a quicklook`);
    });
    check(ps.every((x, i) => i === 0 || ps[i - 1].date <= x.date), `${w}: passes must be oldest first`);
    check(new Set(ps.map((x) => x.scene)).size === ps.length, `${w}: a scene is counted twice`);
    const last = ps.at(-1);
    if (!last) continue;
    if (last.date > newest) newest = last.date;
    const q = `anchor-${id}.png`;
    if (!check(last.quicklook === q, `${w}: latest pass needs quicklook ${q}`)) continue;
    const png = path.join(dir, q);
    if (!check(fs.existsSync(png), `${w}: ${q} missing in data/agri/eo/`)) continue;
    const buf = fs.readFileSync(png);
    check(buf.length <= ANCH_MAX_BYTES, `${w}: ${q} is ${buf.length} bytes, over 60 kB`);
    check(buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('latin1', 12, 16) === 'IHDR', `${w}: ${q} is not a PNG`);
  }
  check(D.asOf === newest, `${F}: asOf must equal the newest pass (${newest})`);
  return { ports: Object.keys(D.ports || {}).length, passes: Object.values(D.ports || {}).reduce((n, p) => n + (p.passes?.length || 0), 0), asOf: D.asOf };
}

// ------------------------------------------------------------ run
// Only when executed directly, so the unit tests can import validateAgri / agriRouter.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
function main() {
  const out = [];
  const run = (file, fn) => {
    const D = loadJSON(`data/${file}`);
    if (!D) return;
    const before = errors.length;
    try { const s = fn(D); out.push(`${file}: ${errors.length === before ? 'ok' : 'FAIL'} ${JSON.stringify(s)}`); }
    catch (e) { errors.push(`${file}: validator crashed (${e.message})`); }
  };
  run('lng.json', validateLng);
  run('disruptions.json', validateDisruptions);
  run('flows.json', validateFlows);
  run('prices.json', validatePrices);
  run('fleet.json', validateFleet);
  run('agri.json', validateAgri);
  run('agri/psd.json', validatePsd);
  run('agri/fert.json', validateFert);
  run('agri/prices.json', validatePinkSheet);
  run('agri/freight.json', validateFreight);
  run('agri/soycost.json', validateSoyCost);
  run('agri/fx.json', validateFx);
  run('agri/chokepoints.json', validateChokepoints);
  run('agri/bsgi.json', validateBsgi);
  run('agri/rivers.json', validateRivers);
  run('agri/vhi.json', validateVhi);
  run('agri/usdm.json', validateUsdm);
  run('agri/eo/layers.json', validateEoLayers);
  run('agri/anchorage.json', validateAnchorage);
  run('agri/manifest.json', validateManifest);
  out.forEach((l) => console.log(l));
  if (routerStats) console.log(`router: ${routerStats.ok}/${routerStats.pairs} plant→terminal pairs routable over ${routerStats.nodes} lane nodes`);
  if (errors.length) {
    console.error(`\n${errors.length} error(s) in ${checks} checks:`);
    errors.forEach((e) => console.error('  ✗ ' + e));
    process.exit(1);
  }
  console.log(`\nAll ${checks} checks passed.`);
}
