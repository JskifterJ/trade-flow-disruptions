/* Agriculture globe: rotatable + zoomable orthographic globe of seaborne soy,
   corn, wheat and fertiliser trade: export and import hubs, shipping legs,
   chokepoints and the 2026 disruption events, with a commodity filter and a
   2025-baseline / 2026 toggle. Started as a copy of lng.js (globe, label
   engine, zoom/drag, side panel, search, deep links, chart helpers and the
   sea-lane router); the LNG-specific parts were removed.
   Everything is driven by data/agri.json. */

const W = 760, H = 760;
const BASE_SCALE = W / 2.15;
const NM_PER_RAD = 3440.065;
// Literal hexes mirror the :root tokens in agri.html (SVG attrs don't resolve
// CSS variables reliably) - keep in sync by hand.
const C = {
  ocean: '#0e1a26', land: '#1c2a38', landEdge: '#2c3e50', border: '#25374a', graticule: '#16222e',
  choke: '#c98500', ink: '#e8edf2', soft: '#8fa0b0', bg: '#0b1016', hubMulti: '#dfe6ee',
};
// Commodity hues (see the comment on --soy etc. in agri.html for why these four).
const COMMODITY = {
  soy: { c: '#2f7fe0', label: 'Soy' },
  corn: { c: '#86ebe3', label: 'Corn' },
  wheat: { c: '#cfa6ff', label: 'Wheat' },
  fert: { c: '#c8459a', label: 'Fertiliser' },
};
// flow: a sourced tonnage (exporter- or importer-reported). direction: no publishable
// bilateral tonnage exists, so the leg only shows the main trade direction.
const LEG_KIND = {
  flow: { label: 'trade flow' },
  direction: { label: 'main trade direction' },
};
const HUB_TYPE = {
  export: { label: 'Export hub' },
  import: { label: 'Import hub' },
};
// 2026 status of legs and chokepoints. In the 2026 view halted legs are drawn grey and dashed,
// disrupted legs amber, and rerouted legs keep their commodity colour along their 2026 path.
const STATUS = {
  normal: { c: '#0ca30c', label: 'Flowing normally' },
  rerouted: { c: '#fab219', label: 'Rerouted (longer voyage)' },
  disrupted: { c: '#ec835a', label: 'Disrupted / reduced' },
  halted: { c: '#8a96a3', label: 'Halted' },
};
// Event types for the 2026 disruption markers (same vocabulary as the LNG page).
const EVENT = {
  attack: { c: '#ff5a4a', label: 'attack on a ship' },
  strike: { c: '#ff8a3d', label: 'strike on a plant or port' },
  blockade: { c: '#e4574a', label: 'closure / blockade' },
  restriction: { c: '#d8c252', label: 'capacity limit / delay' },
  policy: { c: '#9aa8f0', label: 'tariffs / export rules' },
  supply: { c: '#3ccf8e', label: 'new supply / start-up' },
  info: { c: '#cfd8e3', label: 'key fact / flow change' },
};
// 2026 zones (closures, attack zones, capacity limits), as on the LNG page.
const ZONE_STYLE = {
  closure: { fill: '#e4574a', op: 0.24, stroke: '#ff7b6e', label: 'closed' },
  attack: { fill: 'url(#hatch-attack)', op: 1, stroke: '#ff5a4a', label: 'attack zone' },
  restriction: { fill: '#d8c252', op: 0.2, stroke: '#d8c252', label: 'capacity limit' },
};
// Router: which sea-lane graph nodes belong to which chokepoint.
const CHOKE_NODES = {
  hormuz: ['hormuz'], redsea: ['babelmandeb', 'redSea'], suez: ['suez'], panama: ['colon', 'panamaPac'],
  cape: ['capeS'], malacca: ['malacca'], turkish: ['bosporus', 'dardanelles'], kerch: ['kerch'], gibraltar: ['gibraltar'],
};

const fmt = (v) => (v >= 10 ? d3.format('.0f')(v) : d3.format('.1f')(v));
const fmtMt = (v) => d3.format(',.1f')(v);
// a leg's tonnage as shown: "≈" where the source marks the figure as an estimate (e.g. FAO imputed)
const legMt = (l) => `${l.estimate ? '≈ ' : ''}${fmtMt(legValue(l))} Mt`;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// source strings carry their URLs inline; render those as links
const linkify = (t) => {
  const raw = String(t);
  let out = '', at = 0;
  for (const { url, start, end } of agriUrls(raw)) { out += `${esc(raw.slice(at, start))}<a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a>`; at = end; }
  return out + esc(raw.slice(at));
};
function srcLine(el, label, text) { el.append('span').attr('class', 'src').html(`${esc(label)}${linkify(text)}`); }

let D = null;
let HUB = new Map(); // hub id -> hub
const DEFAULT_VIEW = [30, 8]; // [lon, lat] at the centre of the globe on load
const state = {
  k: 1, commodity: 'all', scenario: '2025', selected: null, layer: 'none', tab: 'legs', spin: false,
  driver: null, drvCommodity: 'soy', drvLoop: null, // section 2, the price-drivers diagram
};

// ---------------------------------------------------------------- globe setup
const svg = d3.select('#globe');
const projection = d3.geoOrthographic().scale(BASE_SCALE).translate([W / 2, H / 2]).clipAngle(90)
  // drop geometry outside the viewport: at high zoom this keeps paths small
  .clipExtent([[-10, -10], [W + 10, H + 10]])
  .rotate([-DEFAULT_VIEW[0], -DEFAULT_VIEW[1]]);
const path = d3.geoPath(projection);
const defs = svg.append('defs');
const glow = defs.append('radialGradient').attr('id', 'atmo');
glow.append('stop').attr('offset', '85%').attr('stop-color', '#3987e5').attr('stop-opacity', 0.18);
glow.append('stop').attr('offset', '100%').attr('stop-color', '#3987e5').attr('stop-opacity', 0);

const hatch = defs.append('pattern').attr('id', 'hatch-attack').attr('patternUnits', 'userSpaceOnUse')
  .attr('width', 7).attr('height', 7).attr('patternTransform', 'rotate(45)');
hatch.append('rect').attr('width', 7).attr('height', 7).attr('fill', '#ff5a4a').attr('fill-opacity', 0.1);
hatch.append('line').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 7).attr('stroke', '#ff5a4a').attr('stroke-width', 2).attr('stroke-opacity', 0.45);

const gAtmo = svg.append('circle').attr('cx', W / 2).attr('cy', H / 2).attr('fill', 'url(#atmo)');
const gSphere = svg.append('circle').attr('cx', W / 2).attr('cy', H / 2).attr('fill', C.ocean);
const gGrat = svg.append('path').datum(d3.geoGraticule10()).attr('fill', 'none').attr('stroke', C.graticule).attr('stroke-width', 0.5);
const gLand = svg.append('path').attr('fill', C.land).attr('stroke', C.landEdge).attr('stroke-width', 0.5);
const gBorders = svg.append('path').attr('fill', 'none').attr('stroke', C.border).attr('stroke-width', 0.4);
const gZones = svg.append('g').attr('class', 'zones');
const gLegs = svg.append('g').attr('class', 'legs');
const gLegHit = svg.append('g').attr('class', 'leg-hit');
const gRegions = svg.append('g').attr('class', 'regions');
const gAnchorages = svg.append('g').attr('class', 'anchorages');
const gHubs = svg.append('g').attr('class', 'hubs');
const gChokes = svg.append('g').attr('class', 'chokes');
const gEvents = svg.append('g').attr('class', 'events');
const gText = svg.append('g').attr('class', 'labels').style('pointer-events', 'none');

// On narrow screens the 760-unit viewBox is drawn at ~370px, which would put
// labels at ~5px. TS scales label text (and its offsets), MS the markers, so
// both stay readable on a phone; placement then simply shows fewer labels.
let TS = 1, MS = 1;
function updateScreenScale() {
  const w = svg.node().getBoundingClientRect().width || W;
  TS = Math.max(1, Math.min(1.9, (W / w) * 0.85));
  MS = 1 + (TS - 1) * 0.6;
}

const tip = d3.select('#tip');
function showTip(event, html) {
  tip.html(html).style('display', 'block');
  const pad = 14, r = tip.node().getBoundingClientRect();
  let x = event.clientX + pad, y = event.clientY + pad;
  if (x + r.width > window.innerWidth - 8) x = event.clientX - r.width - pad;
  if (y + r.height > window.innerHeight - 8) y = event.clientY - r.height - pad;
  tip.style('left', x + 'px').style('top', y + 'px');
}
const hideTip = () => tip.style('display', 'none');

function isFront(lon, lat) {
  const r = projection.rotate();
  return d3.geoDistance([lon, lat], [-r[0], -r[1]]) < Math.PI / 2 - 0.01;
}

// Resolve a leg path (named points or [lat, lon]) to [{lon, lat, name, key}]
function resolve(p) {
  return p.map((x) => {
    if (typeof x === 'string') {
      const q = D.points[x];
      if (!q) throw new Error('unknown point ' + x);
      return { lat: q[0], lon: q[1], name: q[2], key: x };
    }
    return { lat: x[0], lon: x[1], name: '', key: `${x[0]},${x[1]}` };
  });
}
function zoneFeature(z) {
  let geom;
  if (z.circle) geom = d3.geoCircle().center([z.circle[0], z.circle[1]]).radius(z.circle[2])();
  else {
    const ring = [...z.polygon, z.polygon[0]];
    geom = { type: 'Polygon', coordinates: [ring] };
    // d3-geo reads winding order: flip a ring that came out as "everything but this patch"
    if (d3.geoArea(geom) > 2 * Math.PI) geom = { type: 'Polygon', coordinates: [ring.slice().reverse()] };
  }
  return { type: 'Feature', geometry: geom, properties: z };
}
function arc(wps) {
  const coords = [];
  for (let i = 0; i < wps.length - 1; i++) {
    const a = [wps[i].lon, wps[i].lat], b = [wps[i + 1].lon, wps[i + 1].lat];
    const n = Math.max(8, Math.ceil(d3.geoDistance(a, b) * 60));
    const it = d3.geoInterpolate(a, b);
    for (let s = i ? 1 : 0; s <= n; s++) coords.push(it(s / n));
  }
  return { type: 'LineString', coordinates: coords };
}
// point roughly halfway along a LineString, by arc length
function midpoint(line) {
  const c = line.coordinates;
  let total = 0;
  const seg = [];
  for (let i = 1; i < c.length; i++) { const d = d3.geoDistance(c[i - 1], c[i]); seg.push(d); total += d; }
  let acc = 0;
  for (let i = 0; i < seg.length; i++) { if (acc + seg[i] >= total / 2) return c[i + 1]; acc += seg[i]; }
  return c[Math.floor(c.length / 2)];
}

// ------------------------------------------------------------- legs and hubs
const showsCommodity = (c) => state.commodity === 'all' || c === state.commodity;
const visibleLegs = () => D.legs.filter((l) => showsCommodity(l.commodity));
const visibleHubs = () => D.hubs.filter((h) => state.commodity === 'all' || h.commodities.includes(state.commodity));
const eventShown = (e) => !e.commodity || e.commodity === 'all' || showsCommodity(e.commodity);
const listedEvents = () => D.events.map((e, i) => ({ ...e, idx: i })).filter(eventShown);
// markers: the 2026 view shows every located event; the baseline only a selected one
const isSel = (kind, id) => state.selected && state.selected.kind === kind && state.selected.id === id;
const visibleEvents = () => listedEvents().filter((e) => e.lat != null && (state.scenario === '2026' || isSel('event', e.idx)));
const rerouted = (l) => state.scenario === '2026' && !!l.path2026;
const legPath = (l) => (rerouted(l) ? l.path2026 : l.path);
const legDays = (l) => (rerouted(l) ? l.days2026 : l.days);
// chokepoints on the drawn route: the hand-set list, or for a 2026 reroute the ones its path crosses
const legVia = (l) => (rerouted(l) ? chokesOn(l.path2026) : l.via);
// tonnes shown for the current scenario; direction legs have none
const legValue = (l) => (l.kind !== 'flow' ? null : state.scenario === '2026' ? (l.mt2026 ?? l.mt) : l.mt);
const legWidth = (mt) => Math.max(1.2, 1 + mt * 0.09);
const legStroke = (l) => (l.kind === 'flow' ? legWidth(legValue(l)) : 1.3);
const halted = (l) => state.scenario === '2026' && l.status2026 === 'halted';
const disrupted = (l) => state.scenario === '2026' && l.status2026 === 'disrupted';
const legColor = (l) => (halted(l) ? STATUS.halted.c : disrupted(l) ? STATUS.disrupted.c : COMMODITY[l.commodity].c);
const legDash = (l) => (halted(l) ? '6,4' : l.kind === 'direction' ? '5,4' : null);
// "Brazil → China soy"; partner overrides the import hub's country (EU-27 totals drawn to Rotterdam),
// and legs that would share a title (Brazil → China soy from five ports) add their export hub.
const legBaseTitle = (l) => `${HUB.get(l.from).country} → ${l.partner || HUB.get(l.to).country} ${COMMODITY[l.commodity].label.toLowerCase()}`;
let SAME_TITLE = new Set();
const legTitle = (l) => {
  const t = legBaseTitle(l);
  return SAME_TITLE.has(t) ? t.replace(' → ', ` (${HUB.get(l.from).name.replace(/\s*\(.*?\)/g, '')}) → `) : t;
};
const hubColor = (h) => (state.commodity !== 'all' ? COMMODITY[state.commodity].c : h.commodities.length === 1 ? COMMODITY[h.commodities[0]].c : C.hubMulti);
const chokeName = (id) => D.chokepoints.find((c) => c.id === id).name;
// Legs through a chokepoint. No tonnage sum is shown: legs mix years, reporting sides and
// sources, and Comex Stat figures may not be summed (CC BY-ND); mt is only used for sorting.
function chokeExposure(id) {
  const legs = visibleLegs().filter((l) => legVia(l).includes(id));
  return { legs, mt: d3.sum(legs, (l) => legValue(l) || 0) };
}

// ------------------------------------------------------------------ glyphs
function eventGlyph(sel, type) {
  const c = EVENT[type].c;
  sel.selectAll('*').remove();
  sel.append('circle').attr('class', 'approx-ring').attr('r', 10.5).attr('fill', 'none').attr('stroke', c).attr('stroke-width', 1).attr('stroke-dasharray', '2,2').style('display', 'none');
  if (type === 'attack' || type === 'strike') {
    const pts = d3.range(16).map((i) => { const r = i % 2 ? 3.2 : 8, a = (i * Math.PI) / 8; return [r * Math.sin(a), -r * Math.cos(a)]; });
    sel.append('path').attr('d', 'M' + pts.join('L') + 'Z').attr('fill', c).attr('stroke', C.bg).attr('stroke-width', 1);
    if (type === 'strike') sel.append('rect').attr('x', -2.2).attr('y', -2.2).attr('width', 4.4).attr('height', 4.4).attr('fill', C.bg);
  } else if (type === 'blockade') {
    sel.append('circle').attr('r', 6.5).attr('fill', c).attr('stroke', C.bg).attr('stroke-width', 1);
    sel.append('rect').attr('x', -4).attr('y', -1.3).attr('width', 8).attr('height', 2.6).attr('fill', '#fff');
  } else if (type === 'restriction') {
    sel.append('path').attr('d', 'M-6,-5 L6,-5 L0,6 Z').attr('fill', c).attr('stroke', C.bg).attr('stroke-width', 1);
  } else if (type === 'policy') {
    sel.append('rect').attr('x', -5.5).attr('y', -5.5).attr('width', 11).attr('height', 11).attr('rx', 2).attr('fill', c);
    sel.append('text').attr('text-anchor', 'middle').attr('y', 3.6).attr('font-size', 9.5).attr('font-weight', 700).attr('fill', C.bg).text('§');
  } else if (type === 'supply') {
    sel.append('circle').attr('r', 6.5).attr('fill', c).attr('stroke', C.bg).attr('stroke-width', 1);
    sel.append('path').attr('d', 'M0,-4 L3.6,0.6 L1.3,0.6 L1.3,4 L-1.3,4 L-1.3,0.6 L-3.6,0.6 Z').attr('fill', C.bg);
  } else {
    sel.append('circle').attr('r', 5.8).attr('fill', C.bg).attr('stroke', c).attr('stroke-width', 1.6);
    sel.append('text').attr('text-anchor', 'middle').attr('y', 3.4).attr('font-size', 8.5).attr('font-weight', 700).attr('fill', c).text('i');
  }
  sel.append('circle').attr('r', 11).attr('fill', 'transparent');
}

// ------------------------------------------------------------------ drawing
let LAND = { coarse: null, fine: null }, BORDERS = { coarse: null, fine: null };
function setWorld(coarse, fine) {
  LAND.coarse = topojson.feature(coarse, coarse.objects.land);
  BORDERS.coarse = topojson.mesh(coarse, coarse.objects.countries, (a, b) => a !== b);
  if (fine) {
    LAND.fine = topojson.feature(fine, fine.objects.land);
    BORDERS.fine = topojson.mesh(fine, fine.objects.countries, (a, b) => a !== b);
  }
}

function drawLegs() {
  // biggest first, then reversed so thin legs end up on top and stay clickable
  const lines = visibleLegs().sort((a, b) => (legValue(b) || 0) - (legValue(a) || 0))
    .map((l) => ({ l, key: l.id, line: arc(resolve(legPath(l))) })).reverse();
  gLegs.selectAll('path').data(lines, (d) => d.key).join('path')
    .attr('fill', 'none').attr('stroke-linecap', 'round')
    .each(function (d) { this.__line = d.line; });
  gLegHit.selectAll('path').data(lines, (d) => d.key).join('path')
    .attr('fill', 'none').attr('stroke', 'transparent').attr('stroke-width', 12).style('cursor', 'pointer')
    .each(function (d) { this.__line = d.line; })
    .on('mousemove', (e, d) => showTip(e, legTip(d.l)))
    .on('mouseleave', hideTip)
    .on('click', (e, d) => select('leg', d.l.id));
  styleLegs();
}

function styleLegs() {
  const hot = activeLegIds();
  gLegs.selectAll('path')
    .attr('stroke', (d) => legColor(d.l))
    .attr('stroke-width', (d) => legStroke(d.l))
    .attr('stroke-dasharray', (d) => legDash(d.l))
    .attr('opacity', (d) => (!hot ? 0.85 : hot.has(d.l.id) ? 1 : 0.12));
}

// ------------------------------------------------------------- crop regions
// Region markers are coloured by VHI minus the same-week mean of 1982-2025 (data/agri/vhi.json, NOAA STAR, cropland
// mean). Diverging scale centred on 0, clamped at +-10 VHI points: clay brown (poorer than normal) through a
// warm near-white neutral to blue-violet (better than normal). Both ends sit outside the commodity, status, event
// and chokepoint palettes (Lab distance, also under simulated deuteranopia) and give >= 3:1 against the ocean. Circles with a white ring, so they are not mistaken for the
// commodity-coloured hubs (triangles, squares) or the amber chokepoint diamonds; grey = no data.
const VHI = { data: null }, USDM = { data: null };
const VHI_SPAN = 10;
const vhiScale = d3.scaleLinear().domain([-VHI_SPAN, 0, VHI_SPAN]).range(['#a0654a', '#ebe6e0', '#7370b8']).interpolate(d3.interpolateRgb).clamp(true);
const vhiColor = (delta) => (delta == null || !Number.isFinite(delta) ? '#5d6f82' : d3.color(vhiScale(delta)).formatHex());
const signed = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)}`;
// ISO week "YYYY-Www" → UTC date of its Monday
function weekDate(year, w) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  return new Date(+jan4 - ((jan4.getUTCDay() + 6) % 7) * 864e5 + (w - 1) * 7 * 864e5);
}
const weekLabelDate = (wk) => weekDate(Number(wk.slice(0, 4)), Number(wk.slice(6))).toISOString().slice(0, 10);
// latest week, VHI, same-week normal and the difference for one region (null without data)
function regionStat(id) {
  const g = VHI.data?.regions?.[id];
  if (!g || !g.weeks?.length) return null;
  const [wk, v] = g.weeks.at(-1), n = g.normal.find((x) => x[0] === Number(wk.slice(6)));
  return { g, wk, v, normal: n ? n[1] : null, delta: n ? v - n[1] : null, year: Number(wk.slice(0, 4)) };
}
const regionOf = (id) => D.regions.find((r) => r.id === id);
const vhiSourceText = () => `NOAA STAR, Vegetation Health Index, cropland mean (Kogan et al.), https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/get_TS_admin.php`;
function regionTip(r) {
  const st = regionStat(r.id);
  const body = st ? `VHI ${st.v.toFixed(1)} in ${st.wk}<br>${st.delta == null ? 'no normal for this week' : `${signed(st.delta)} against the ${VHI.data.normalYears} mean for this week (${st.normal.toFixed(1)})`}` : 'No VHI data (see data/agri/manifest.json)';
  return `<b>${esc(r.name)}</b>, ${esc(r.country)}<br>${r.crops.map((c) => pill(COMMODITY[c].c, COMMODITY[c].label)).join(' ')}<br>${body}`;
}
// VHI chart: the latest calendar year over the same weeks of the year before and the 1982-2025 mean. opts.axes adds
// the scales and the hover; the mini version is a bare sparkline. Weeks are placed on their Monday of the latest year.
function vhiChart(box, id, { w, h, axes }) {
  const st = regionStat(id), year = st.year, g = st.g;
  const at = (y, wk) => weekDate(year, wk);
  const inYear = (d) => d <= new Date(Date.UTC(year, 11, 31));
  const cur = g.weeks.filter((p) => p[0].startsWith(String(year))).map((p) => ({ wk: p[0], date: at(year, Number(p[0].slice(6))), v: p[1] }));
  const prev = g.weeks.filter((p) => p[0].startsWith(String(year - 1))).map((p) => ({ wk: p[0], date: at(year, Number(p[0].slice(6))), v: p[1] })).filter((d) => inYear(d.date));
  const norm = g.normal.map(([k, v]) => ({ wk: k, date: at(year, k), v })).filter((d) => inYear(d.date));
  const all = [...cur, ...prev, ...norm].map((d) => d.v);
  const m = axes ? { t: 16, r: 8, b: 20, l: 28 } : { t: 3, r: 3, b: 3, l: 3 };
  const x = d3.scaleUtc().domain([new Date(Date.UTC(year, 0, 1)), new Date(Date.UTC(year, 11, 31))]).range([m.l, w - m.r]);
  const y = d3.scaleLinear().domain([Math.floor(d3.min(all) - 3), Math.ceil(d3.max(all) + 3)]).range([h - m.b, m.t]);
  const s = d3.select(box).append('svg').attr('width', w).attr('height', h).attr('viewBox', `0 0 ${w} ${h}`);
  if (axes) {
    s.append('g').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', (d) => y(d)).attr('y2', (d) => y(d)).attr('stroke', '#1c2733');
    s.append('g').selectAll('text').data(y.ticks(4)).join('text').attr('x', m.l - 4).attr('y', (d) => y(d) + 3.5).attr('text-anchor', 'end').attr('font-size', 10).attr('fill', C.soft).text((d) => d);
    s.append('text').attr('x', m.l - 4).attr('y', 9).attr('text-anchor', 'end').attr('font-size', 10).attr('fill', C.soft).text('VHI');
    s.append('g').selectAll('text').data(d3.utcMonth.range(x.domain()[0], new Date(Date.UTC(year, 11, 31)), 2)).join('text').attr('x', (d) => x(d)).attr('y', h - 6).attr('text-anchor', 'middle').attr('font-size', 10).attr('fill', C.soft).text(d3.utcFormat('%b'));
  }
  const line = d3.line().x((d) => x(d.date)).y((d) => y(d.v));
  s.append('path').attr('class', 'normal').attr('fill', 'none').attr('stroke', C.soft).attr('stroke-width', 1.1).attr('stroke-dasharray', '4 3').attr('d', line(norm));
  s.append('path').attr('class', 'line line-prev').attr('data-points', prev.length).attr('fill', 'none').attr('stroke', '#5d6f82').attr('stroke-width', 1.1).attr('d', line(prev));
  s.append('path').attr('class', 'line line-cur').attr('data-points', cur.length).attr('fill', 'none').attr('stroke', '#f1f4f7').attr('stroke-width', axes ? 2.4 : 2).attr('stroke-linejoin', 'round').attr('d', line(cur));
  s.append('circle').attr('cx', x(cur.at(-1).date)).attr('cy', y(cur.at(-1).v)).attr('r', axes ? 3 : 2.3).attr('fill', '#f1f4f7');
  const nAt = new Map(g.normal);
  s.append('rect').attr('class', 'hit').attr('x', 0).attr('y', 0).attr('width', w).attr('height', h).attr('fill', 'transparent')
    .on('mousemove', (e) => {
      const d = cur[d3.bisector((q) => q.date).center(cur, x.invert(d3.pointer(e)[0]))], n = nAt.get(Number(d.wk.slice(6)));
      showTip(e, `<b>${esc(regionOf(id).name)}, ${esc(d.wk)}</b> (week of ${fmtDay(d.date)})<br><span style="color:#f1f4f7">●</span> VHI ${d.v.toFixed(1)}${n == null ? '' : `<br>${VHI.data.normalYears} mean for this week ${n.toFixed(1)} (${signed(d.v - n)})`}`);
    }).on('mouseleave', hideTip);
  return s;
}
const vhiNote = 'VHI runs from 0 to 100 and combines a vegetation signal with a temperature signal from NOAA\'s satellite record; lower means poorer crop-land vegetation health. NOAA labels these products experimental, not official operational products.';
function regionDetail(el, r) {
  const st = regionStat(r.id);
  el.append('h4').text(`${r.name}, ${r.country}`);
  el.append('div').style('font-size', '11.5px').html(r.crops.map((c) => pill(COMMODITY[c].c, COMMODITY[c].label)).join(' ') + ' · cropland average');
  if (!st) { el.append('div').attr('class', 'stat').text('No VHI data: data/agri/vhi.json is missing or has no entry for this region (see data/agri/manifest.json).'); srcLine(el, 'Source: ', vhiSourceText()); return; }
  const c = vhiColor(st.delta);
  el.append('div').attr('class', 'stat').style('border-color', c).html(`<b style="color:${c}">${st.delta == null ? '' : `${signed(st.delta)} against normal`}</b><br>VHI ${st.v.toFixed(1)} in ${esc(st.wk)}${st.normal == null ? '' : `, the ${esc(VHI.data.normalYears)} mean for this week is ${st.normal.toFixed(1)}`}.`);
  const box = el.append('div').attr('class', 'spark').attr('id', 'region-chart');
  const w = Math.max(220, Math.min(400, (el.node().clientWidth || 320) - 4));
  vhiChart(box.node(), r.id, { w, h: 150, axes: true }).attr('role', 'img').attr('aria-label', `${r.name}: weekly VHI for ${st.year} (solid), ${st.year - 1} (grey) and the ${VHI.data.normalYears} mean (dashed). Latest ${st.wk}: ${st.v.toFixed(1)}.`);
  box.append('div').attr('class', 'cap').html(`Weekly VHI ${st.year} (white), ${st.year - 1} (grey), mean of the same week ${esc(VHI.data.normalYears)} (dashed). <span class="asof">as of ${esc(weekLabelDate(st.wk))}</span> (week ${esc(st.wk)}). ${esc(vhiNote)}`);
  srcLine(el, 'Source: ', `${vhiSourceText()}. ${VHI.data.licence}`);
}

// ------------------------------------------------------------------ ships at anchor (Task 12)
// Sentinel-1 radar counts per anchorage (data/agri/anchorage.json, written by scripts/eo/anchorage.py). The globe
// marker is a dark tag with the latest pass's count; the detail panel has the series and the latest quicklook;
// section 8 has one small chart per port. Neutral blue-grey: not a commodity, status, event or chokepoint colour.
const ANCH = { data: null };
const ANCH_C = '#b8c7d6';
const anchorOf = (id) => D.anchorages.find((a) => a.id === id);
const ANCH_CAVEAT = 'Large ships of every type are counted (bulk carriers, tankers, container ships), not only grain ships. Each count is one radar snapshot at the moment the satellite passed, not a queue length or a waiting time. Bright fixed objects (platforms, large buoys) and the edge of the coast can be counted as ships, and small boats can be missed.';
// latest pass, the passes of the 30 days before it and their median, and the median gap between passes
function anchorStat(id) {
  const p = ANCH.data?.ports?.[id];
  if (!p || !p.passes?.length) return null;
  const last = p.passes.at(-1), t = parseDay(last.date), from = d3.utcDay.offset(t, -30);
  const prior = p.passes.slice(0, -1).filter((x) => { const d = parseDay(x.date); return d >= from && d <= t; });
  const days = p.passes.map((x) => parseDay(x.date));
  const gap = d3.median(days.slice(1).map((d, i) => (d - days[i]) / 864e5).filter((g) => g > 0));
  return { p, last, prior, med: prior.length ? d3.median(prior, (x) => x.count) : null, gap };
}
const fmtCount = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
function anchorTrend(st) {
  if (st.med == null) return 'no other pass in the 30 days before';
  const d = st.last.count - st.med;
  return `${d > 0 ? 'above' : d < 0 ? 'below' : 'level with'} the median of the ${st.prior.length} pass${st.prior.length === 1 ? '' : 'es'} in the 30 days before (${fmtCount(st.med)})`;
}
const revisitText = (st) => (st.gap == null ? '' : `one pass every ≈ ${fmtCount(Math.round(st.gap * 2) / 2)} day${st.gap === 1 ? '' : 's'} (median gap)`);
function anchorTip(a) {
  const st = anchorStat(a.id);
  const body = st ? `<b>${st.last.count}</b> ships on the radar pass of ${esc(st.last.date)}<br>${esc(anchorTrend(st))}<br>Sentinel-1, every ship type` : 'No radar counts (see data/agri/manifest.json)';
  return `<b>${esc(a.name)}</b>: ships at anchor<br>${body}`;
}
// count per pass; opts.axes adds scales, a dot per pass and the hover; the mini version is a bare sparkline
function anchorChart(box, id, { w, h, axes }) {
  const st = anchorStat(id), ps = st.p.passes.map((x) => ({ ...x, d: parseDay(x.date) }));
  const m = axes ? { t: 14, r: 10, b: 20, l: 28 } : { t: 4, r: 4, b: 4, l: 4 };
  const x = d3.scaleUtc().domain(d3.extent(ps, (q) => q.d)).range([m.l, w - m.r]);
  const y = d3.scaleLinear().domain([0, Math.max(4, d3.max(ps, (q) => q.count))]).nice(4).range([h - m.b, m.t]);
  const s = d3.select(box).append('svg').attr('width', w).attr('height', h).attr('viewBox', `0 0 ${w} ${h}`);
  if (axes) {
    s.append('g').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', (d) => y(d)).attr('y2', (d) => y(d)).attr('stroke', '#1c2733');
    s.append('g').selectAll('text').data(y.ticks(4)).join('text').attr('x', m.l - 4).attr('y', (d) => y(d) + 3.5).attr('text-anchor', 'end').attr('font-size', 10).attr('fill', C.soft).text((d) => d);
    s.append('g').selectAll('text').data(x.ticks(4)).join('text').attr('x', (d) => x(d)).attr('y', h - 6).attr('text-anchor', 'middle').attr('font-size', 10).attr('fill', C.soft).text(d3.utcFormat('%b'));
  }
  s.append('path').attr('class', 'anch-line').attr('data-points', ps.length).attr('fill', 'none').attr('stroke', ANCH_C).attr('stroke-width', axes ? 1.6 : 1.4)
    .attr('stroke-linejoin', 'round').attr('d', d3.line().x((q) => x(q.d)).y((q) => y(q.count))(ps));
  if (axes) s.append('g').selectAll('circle').data(ps).join('circle').attr('cx', (q) => x(q.d)).attr('cy', (q) => y(q.count)).attr('r', 1.8).attr('fill', ANCH_C);
  s.append('circle').attr('cx', x(ps.at(-1).d)).attr('cy', y(ps.at(-1).count)).attr('r', axes ? 3.2 : 2.4).attr('fill', '#f1f4f7');
  if (axes) {
    s.append('rect').attr('class', 'hit').attr('x', 0).attr('y', 0).attr('width', w).attr('height', h).attr('fill', 'transparent')
      .on('mousemove', (e) => { const q = ps[d3.bisector((v) => v.d).center(ps, x.invert(d3.pointer(e)[0]))]; showTip(e, `<b>${esc(anchorOf(id).name)}, ${esc(q.date)}</b><br>${q.count} ships counted`); })
      .on('mouseleave', hideTip);
  }
  return s;
}
const anchSource = () => ANCH.data?.source ?? 'Copernicus Sentinel-1 GRD via Microsoft Planetary Computer, https://planetarycomputer.microsoft.com/dataset/sentinel-1-grd';
function anchorDetail(el, a) {
  el.append('h4').text(`${a.name}: ships at anchor (radar)`);
  el.append('div').style('font-size', '11.5px').text(a.note);
  const st = anchorStat(a.id);
  if (!st) { el.append('div').attr('class', 'stat').text('No radar counts: data/agri/anchorage.json is missing or has no entry for this anchorage (see data/agri/manifest.json).'); srcLine(el, 'Source: ', anchSource()); return; }
  el.append('div').attr('class', 'stat').style('border-color', ANCH_C).html(`<b style="color:${ANCH_C}">${st.last.count} ships</b> on the Sentinel-1 pass of ${esc(st.last.date)}, ${esc(anchorTrend(st))}.`);
  const box = el.append('div').attr('class', 'spark').attr('id', 'anchor-chart');
  const w = Math.max(220, Math.min(400, (el.node().clientWidth || 320) - 4));
  const ps = st.p.passes;
  anchorChart(box.node(), a.id, { w, h: 130, axes: true }).attr('role', 'img').attr('aria-label', `${a.name}: ships counted on each of ${ps.length} Sentinel-1 passes from ${ps[0].date} to ${st.last.date}; latest ${st.last.count}.`);
  box.append('div').attr('class', 'cap').html(`Ships counted on each radar pass, ${esc(ps[0].date)} to ${esc(st.last.date)}: ${ps.length} passes, ${esc(revisitText(st))}${st.p.windowDays > ANCH.data.method.windowDays ? ` (window widened to ${st.p.windowDays} days: fewer passes cover this port)` : ''}. <span class="asof">as of ${esc(st.last.date)}</span>`);
  if (st.last.quicklook) {
    const fig = el.append('figure').attr('class', 'quicklook');
    fig.append('img').attr('src', `data/agri/eo/${st.last.quicklook}`)
      .attr('alt', `Sentinel-1 radar image of the ${a.name} anchorage on ${st.last.date}, north up: ships are bright dots, the ${st.last.count} counted are circled in cyan and the counting area is outlined in amber.`);
    fig.append('figcaption').html(`Latest pass, ${esc(st.last.date)}, north up: ships are bright, counted ships circled, counting area outlined. ${esc(ANCH.data.credit)}. <span class="asof">as of ${esc(st.last.date)}</span>`);
  }
  el.append('div').attr('class', 'cap anch-caveat').text(ANCH_CAVEAT);
  srcLine(el, 'Source: ', `${anchSource()}. ${ANCH.data.credit}. ${ANCH.data.licence}`);
}

function drawAssets() {
  const tri = d3.symbol().type(d3.symbolTriangle);
  const sq = d3.symbol().type(d3.symbolSquare);
  gHubs.selectAll('g').data(visibleHubs(), (d) => d.id).join((en) => {
    const g = en.append('g').style('cursor', 'pointer')
      .on('mousemove', (e, d) => showTip(e, hubTip(d))).on('mouseleave', hideTip)
      .on('click', (e, d) => select('hub', d.id));
    g.append('path').attr('class', 'm').attr('stroke', C.bg).attr('stroke-width', 0.8);
    return g;
  }).each(function (d) {
    d3.select(this).select('path.m').attr('d', (d.type === 'export' ? tri.size(80) : sq.size(55))()).attr('fill', hubColor(d));
  });

  gRegions.selectAll('g').data(D.regions, (d) => d.id).join((en) => {
    const g = en.append('g').attr('data-id', (d) => d.id).style('cursor', 'pointer')
      .on('mousemove', (e, d) => showTip(e, regionTip(d))).on('mouseleave', hideTip)
      .on('click', (e, d) => select('region', d.id));
    g.append('circle').attr('class', 'm').attr('r', 6).attr('stroke', '#ffffff').attr('stroke-opacity', 0.85).attr('stroke-width', 1.4);
    return g;
  }).each(function (d) { d3.select(this).select('.m').attr('fill', vhiColor(regionStat(d.id)?.delta)); });

  gAnchorages.selectAll('g').data(D.anchorages, (d) => d.id).join((en) => {
    const g = en.append('g').attr('data-id', (d) => d.id).style('cursor', 'pointer')
      .on('mousemove', (e, d) => showTip(e, anchorTip(d))).on('mouseleave', hideTip)
      .on('click', (e, d) => select('anchorage', d.id));
    g.append('rect').attr('class', 'm').attr('y', -7).attr('height', 14).attr('rx', 3).attr('fill', C.bg).attr('stroke', ANCH_C).attr('stroke-width', 1.2);
    g.append('text').attr('class', 'n').attr('y', 3.4).attr('text-anchor', 'middle').attr('font-size', 9.5).attr('font-weight', 700).attr('fill', ANCH_C);
    return g;
  }).each(function (d) {
    const st = anchorStat(d.id), t = st ? String(st.last.count) : '–', w = 9 + 6 * t.length;
    d3.select(this).select('rect.m').attr('x', -w / 2).attr('width', w);
    d3.select(this).select('text.n').text(t);
  });

  gChokes.selectAll('g').data(D.chokepoints, (d) => d.id).join((en) => {
    const g = en.append('g').style('cursor', 'pointer')
      .on('mousemove', (e, d) => showTip(e, chokeTip(d))).on('mouseleave', hideTip)
      .on('click', (e, d) => select('choke', d.id));
    g.append('rect').attr('x', -5.5).attr('y', -5.5).attr('width', 11).attr('height', 11).attr('transform', 'rotate(45)')
      .attr('stroke', C.choke).attr('stroke-width', 2);
    return g;
  });

  gEvents.selectAll('g.ev').data(visibleEvents(), (d) => d.idx).join((en) => en.append('g').attr('class', 'ev').style('cursor', 'pointer')
    .each(function (d) { eventGlyph(d3.select(this), d.type); })
    .on('mousemove', (e, d) => showTip(e, eventTip(d))).on('mouseleave', hideTip)
    .on('click', (e, d) => select('event', d.idx)))
    .each(function (d) { d3.select(this).select('.approx-ring').style('display', d.approx ? null : 'none'); });

  const zones = state.scenario === '2026' ? D.zones.map(zoneFeature) : [];
  gZones.selectAll('path').data(zones, (d) => d.properties.name).join('path')
    .attr('fill', (d) => ZONE_STYLE[d.properties.kind].fill)
    .attr('fill-opacity', (d) => ZONE_STYLE[d.properties.kind].op)
    .attr('stroke', (d) => ZONE_STYLE[d.properties.kind].stroke)
    .attr('stroke-width', 1).attr('stroke-dasharray', '3,2')
    .on('mousemove', (e, d) => showTip(e, `<b>${esc(d.properties.name)}</b>`)).on('mouseleave', hideTip);

  buildTexts();
  styleAssets();
}

function styleAssets() {
  const a = state.selected;
  const isAct = (kind, id) => a && a.kind === kind && a.id === id;
  const hot = activeLegIds();
  const near = new Set(hot ? [...hot].flatMap((id) => { const l = D.legs.find((x) => x.id === id); return [l.from, l.to]; }) : []);
  gHubs.selectAll('g').attr('opacity', (d) => (!a || isAct('hub', d.id) || near.has(d.id) ? 1 : 0.35));
  gRegions.selectAll('g').attr('opacity', (d) => (!a || a.kind !== 'region' || isAct('region', d.id) ? 1 : 0.4));
  gRegions.selectAll('circle.m').attr('stroke-width', (d) => (isAct('region', d.id) ? 2.6 : 1.4));
  gAnchorages.selectAll('g').attr('opacity', (d) => (!a || a.kind !== 'anchorage' || isAct('anchorage', d.id) ? 1 : 0.4));
  gAnchorages.selectAll('rect.m').attr('stroke-width', (d) => (isAct('anchorage', d.id) ? 2.4 : 1.2));
  gChokes.selectAll('rect').attr('fill', (d) => (isAct('choke', d.id) ? C.choke : C.ocean));
  gEvents.selectAll('g.ev').attr('opacity', (d) => (!a || a.kind !== 'event' || isAct('event', d.idx) ? 1 : 0.4));
}

// ---------------------------------------------------------- label placement
// One text layer for leg tonnages, hub and chokepoint names, events and sea
// names. Each frame, labels are placed greedily by priority; a label that would
// overlap a placed one (or a marker) tries its other slots, else hides.
function buildTexts() {
  const T = [];
  visibleLegs().filter((l) => l.kind === 'flow').forEach((l) => T.push({ kind: 'leg', key: 'l-' + l.id, id: l.id, pt: midpoint(arc(resolve(legPath(l)))) }));
  visibleHubs().forEach((h) => T.push({ kind: 'hub', key: 'h-' + h.id, id: h.id, lon: h.lon, lat: h.lat }));
  D.chokepoints.forEach((c) => T.push({ kind: 'choke', key: 'c-' + c.id, id: c.id, lon: c.lon, lat: c.lat }));
  visibleEvents().forEach((e) => T.push({ kind: 'event', key: 'e-' + e.idx, id: e.idx, lon: e.lon, lat: e.lat, side: e.labelSide }));
  D.seas.forEach((s) => T.push({ kind: 'sea', key: 's-' + s.name, id: s.name, lon: s.lon, lat: s.lat, small: s.small }));
  gText.selectAll('text').data(T, (d) => d.key).join('text')
    .attr('paint-order', 'stroke').attr('stroke', C.bg).attr('stroke-linejoin', 'round')
    .each(function (d) {
      const t = d3.select(this);
      this.__w = null;
      if (d.kind === 'sea') {
        t.text(d.id).attr('letter-spacing', '0.14em').attr('font-style', 'italic').attr('fill', '#6f9fcf');
        d.size = d.small ? 9 : 10;
      } else if (d.kind === 'event') {
        const e = D.events[d.id];
        t.text(`${e.date} · ${e.title}`).attr('font-weight', 600).attr('fill', '#e8edf2');
        d.size = 10.5;
      } else if (d.kind === 'leg') {
        t.attr('font-weight', 600);
        d.size = 10.5;
      } else if (d.kind === 'hub') {
        t.text(HUB.get(d.id).name).attr('fill', '#cfd8e3');
        d.size = 9.8;
      } else {
        t.text(chokeName(d.id).replace(' / Turkish Straits', '')).attr('fill', '#e6b85c');
        d.size = 10.5;
      }
      d.size *= TS;
      t.attr('font-size', d.size).attr('stroke-width', (d.kind === 'leg' ? 3.2 : 3) * TS);
    });
  updateLegTexts();
}

function updateLegTexts() {
  gText.selectAll('text').filter((d) => d.kind === 'leg').each(function (d) {
    const l = D.legs.find((x) => x.id === d.id);
    d3.select(this).text(legMt(l)).attr('fill', halted(l) ? STATUS.halted.c : COMMODITY[l.commodity].c);
    this.__w = null;
  });
}

function textRule(d) {
  const a = state.selected, k = state.k;
  const act = (kind, id) => a && a.kind === kind && a.id === id;
  const hot = activeLegIds();
  switch (d.kind) {
    case 'leg': {
      const v = legValue(D.legs.find((x) => x.id === d.id));
      if (hot) return hot.has(d.id) ? { p: 95 } : null;
      return v >= 5 || k >= 2.2 ? { p: 60 + v / 10 } : null;
    }
    case 'event': return act('event', d.id) ? { p: 99, force: true } : k >= 2.5 ? { p: 70 } : null;
    case 'sea': return d.small && k < 2 ? null : { p: 12 };
    case 'choke': return act('choke', d.id) ? { p: 99, force: true } : { p: 55 };
    default: return act('hub', d.id) ? { p: 99, force: true } : { p: 45 };
  }
}

function placeTexts() {
  const nodes = gText.selectAll('text').nodes();
  const cand = [];
  nodes.forEach((n) => {
    const d = n.__data__;
    const rule = textRule(d);
    const lon = d.pt ? d.pt[0] : d.lon, lat = d.pt ? d.pt[1] : d.lat;
    if (!rule || !isFront(lon, lat)) { n.style.display = 'none'; return; }
    if (n.__w == null) { n.style.display = null; n.__w = n.getComputedTextLength(); }
    cand.push({ n, d, rule, lon, lat });
  });
  nodes.forEach((n) => { n.style.display = 'none'; });
  cand.sort((a, b) => b.rule.p - a.rule.p);
  const placed = [];
  const overlaps = (b) => placed.some((p) => b.x < p.x + p.w && b.x + b.w > p.x && b.y < p.y + p.h && b.y + b.h > p.y);
  // marker footprints of events block labels too
  gEvents.selectAll('g.ev').each(function (d) {
    if (this.style.display === 'none') return;
    const p = projection([d.lon, d.lat]);
    if (p) placed.push({ x: p[0] - 7 * MS, y: p[1] - 7 * MS, w: 14 * MS, h: 14 * MS });
  });
  // ...and so do the anchorage count badges (Black Sea: Kerch Strait and Bosporus labels sat on top of them)
  gAnchorages.selectAll('g').each(function (d) {
    if (this.style.display === 'none') return;
    const p = projection([d.lon, d.lat]);
    const w = +d3.select(this).select('rect.m').attr('width') || 14;
    if (p) placed.push({ x: p[0] - (w / 2) * MS, y: p[1] - 7 * MS, w: w * MS, h: 14 * MS });
  });
  cand.forEach(({ n, d, rule, lon, lat }) => {
    const p = projection([lon, lat]);
    if (!p) return;
    const w = n.__w, h = d.size + 3;
    const centred = d.kind === 'sea' || d.kind === 'leg';
    const dx = (d.kind === 'event' ? 11 : 8) * MS, dy0 = (d.kind === 'leg' ? -6 : d.kind === 'event' ? 4 : 3.5) * TS;
    const slots = centred ? ['middle', 'up', 'down']
      : d.side === 'left' ? ['end', 'start', 'above', 'below'] : ['start', 'end', 'above', 'below'];
    for (const s of slots) {
      const anchor = s === 'start' || s === 'end' ? s : 'middle';
      const dy = { above: -11 * MS, below: 19 * TS, up: dy0 - 13 * TS, down: dy0 + 13 * TS }[s] ?? dy0;
      const x0 = anchor === 'start' ? p[0] + dx : anchor === 'end' ? p[0] - dx - w : p[0] - w / 2;
      const box = { x: x0 - 2, y: p[1] + dy - h + 2, w: w + 4, h: h + 2 };
      if (box.x < 2 || box.x + box.w > W - 2 || box.y < 2 || box.y + box.h > H - 2) continue;
      if (!rule.force && overlaps(box)) continue;
      placed.push(box);
      n.style.display = null;
      n.setAttribute('text-anchor', anchor);
      n.setAttribute('x', anchor === 'start' ? p[0] + dx : anchor === 'end' ? p[0] - dx : p[0]);
      n.setAttribute('y', p[1] + dy);
      break;
    }
  });
}

function render() {
  const s = projection.scale();
  gSphere.attr('r', s);
  gAtmo.attr('r', s * 1.08);
  gGrat.attr('d', path);
  const fine = state.k >= 2.5 && LAND.fine;
  gLand.datum(fine ? LAND.fine : LAND.coarse).attr('d', path);
  gBorders.datum(fine ? BORDERS.fine : BORDERS.coarse).attr('d', state.k >= 1.6 ? path : null);
  gZones.selectAll('path').attr('d', path);
  gLegs.selectAll('path').attr('d', function () { return path(this.__line); });
  gLegHit.selectAll('path').attr('d', function () { return path(this.__line); });
  gVoyage.selectAll('path').attr('d', function () { return path(this.__line); });
  const place = function (d) {
    const front = isFront(d.lon, d.lat);
    const p = projection([d.lon, d.lat]);
    d3.select(this).attr('transform', front && p ? `translate(${p[0]},${p[1]})${MS > 1 ? ` scale(${MS})` : ''}` : null).style('display', front ? null : 'none');
  };
  gHubs.selectAll('g').each(place);
  gChokes.selectAll('g').each(place);
  gRegions.selectAll('g').each(place);
  gAnchorages.selectAll('g').each(place);
  gEvents.selectAll('g.ev').each(place);
  placeTexts();
  scheduleRaster();
}

// --------------------------------------------------------------- tooltips
const pill = (c, text) => `<span class="pill" style="color:${c};border-color:${c}">${text}</span>`;
function legFigure(l) {
  return l.kind === 'flow' ? `<b>${legMt(l)}</b> (${l.year}, ${l.reported}-reported)` : `<b>${LEG_KIND.direction.label}</b>, no publishable tonnage`;
}
function legTip(l) {
  const st = STATUS[l.status2026];
  return `<b>${legTitle(l)}</b><br>${HUB.get(l.from).name} → ${HUB.get(l.to).name}<br>${legFigure(l)}<br>Voyage: ${legDays(l)} days` +
    (state.scenario === '2026' ? `<br><span style="color:${st.c}">2026: ${st.label}</span>` : '');
}
function hubTip(h) {
  const ex = h.exportsMt ? Object.entries(h.exportsMt).map(([c, x]) => `<br>${esc(x.label || `${COMMODITY[c].label} exports`)} ${x.year}: <b>${fmtMt(x.mt)} Mt</b>`).join('') : '';
  return `<b>${h.name}</b> · ${h.country}<br>${HUB_TYPE[h.type].label}: ${h.commodities.map((c) => COMMODITY[c].label).join(', ')}${ex}`;
}
function chokeTip(c) {
  const e = chokeExposure(c.id), st = STATUS[c.status2026];
  return `<b>${c.name}</b><br>${e.legs.length} mapped leg${e.legs.length === 1 ? '' : 's'} through it` +
    `<br><span style="color:${st.c}">2026: ${st.label}</span>`;
}
function eventTip(d) {
  const t = EVENT[d.type];
  return `<span style="color:${t.c}">${t.label.toUpperCase()}</span><br><b>${d.date} · ${d.title}</b><br>${d.text}` +
    (d.approx ? '<br><i>Approximate location.</i>' : '') + `<br><span class="src">${esc(d.source)}</span>`;
}

// ---------------------------------------------------------------- selection
function activeLegIds() {
  const a = state.selected;
  if (!a) return null;
  if (a.kind === 'leg') return new Set([a.id]);
  if (a.kind === 'choke') return new Set(chokeExposure(a.id).legs.map((l) => l.id));
  if (a.kind === 'hub') return new Set(visibleLegs().filter((l) => l.from === a.id || l.to === a.id).map((l) => l.id));
  return null;
}
// is the item on the globe under the current commodity filter?
function isShown(kind, id) {
  if (kind === 'leg') return visibleLegs().some((l) => l.id === id);
  if (kind === 'hub') return visibleHubs().some((h) => h.id === id);
  if (kind === 'event') return D.events[id] != null && eventShown(D.events[id]);
  return kind === 'choke' || kind === 'region' || kind === 'anchorage';
}

function refresh() { styleLegs(); styleAssets(); renderList(); renderDetail(); render(); writeHash(); }

// opts.force: always select (deep links, search), never toggle off
function select(kind, id, opts = {}) {
  const same = !opts.force && state.selected && state.selected.kind === kind && state.selected.id === id;
  const wasEvent = state.selected && state.selected.kind === 'event';
  state.selected = same ? null : { kind, id };
  if (state.selected) {
    const tabFor = { leg: 'legs', hub: 'hubs', choke: 'chokes', region: 'regions', event: 'events' }[kind];
    if (tabFor && state.tab !== tabFor) { state.tab = tabFor; syncTabs(); } // anchorages have no tab (Ruling 5)
  }
  // in the baseline view only a selected event has a marker, so redraw the markers
  if (kind === 'event' || wasEvent) drawAssets();
  refresh();
  if (!state.selected || opts.noRotate) return;
  let focus, zoom;
  if (kind === 'leg') {
    const line = arc(resolve(legPath(D.legs.find((x) => x.id === id))));
    focus = d3.geoCentroid(line);
    const len = d3.geoLength(line);
    zoom = len < 0.25 ? 3 : len < 0.6 ? 1.8 : 1;
  } else if (kind === 'event') {
    const e = D.events[id];
    if (e.lat == null) return; // a policy or market event with no place on the map
    focus = [e.lon, e.lat];
    zoom = Math.max(state.k, 2.2);
  } else {
    const p = (kind === 'hub' ? D.hubs : kind === 'region' ? D.regions : kind === 'anchorage' ? D.anchorages : D.chokepoints).find((x) => x.id === id);
    focus = [p.lon, p.lat];
    zoom = Math.max(state.k, 2.2);
  }
  flyTo(focus, zoom);
  const row = document.querySelector('#list .row.on');
  if (row) { const ul = row.parentNode; if (row.offsetTop < ul.scrollTop || row.offsetTop > ul.scrollTop + ul.clientHeight - 40) ul.scrollTop = row.offsetTop - 40; }
}

function flyTo([lon, lat], k) {
  const from = projection.rotate();
  let dLon = (-lon - from[0]);
  dLon = ((dLon + 540) % 360) - 180;
  const to = [from[0] + dLon, Math.max(-70, Math.min(70, -lat))];
  const ri = d3.interpolate([from[0], from[1]], to);
  const k0 = state.k, k1 = k ?? k0;
  d3.transition().duration(1000).ease(d3.easeCubicInOut).tween('fly', () => (t) => {
    projection.rotate(ri(t));
    setZoom(k0 * Math.pow(k1 / k0, t), false);
    render();
  }).on('end', () => svg.call(zoomer.transform, d3.zoomIdentity.scale(state.k)));
}

function setZoom(k, rerender = true) {
  state.k = Math.max(0.85, Math.min(14, k));
  projection.scale(BASE_SCALE * state.k);
  if (rerender) render();
}

// ------------------------------------------------------------ EO raster layers
// Satellite layers (Task 11) are committed 1024x512 equirectangular PNGs (data/agri/eo/, written by npm run agri:eo,
// listed in layers.json with their date, legend, source and licence). They are drawn on #raster, a canvas
// under the SVG: for every canvas pixel inside the globe, the inverse projection gives lon/lat and the PNG pixel
// there is copied. The inverse is rasterInverse(): the closed form of projection.invert for d3's orthographic
// projection and rotation (the smoke test checks it against projection.invert); calling projection.invert per pixel
// cost ~0.5 µs, 300 ms for a 760 px globe. While a layer is on, the SVG drops its ocean, land and glow fills and the
// canvas paints them instead (the raster sits between land and the borders, graticule, legs and markers).
// ½ resolution while dragging, zooming or spinning; full resolution once the globe has been still for 180 ms.
// ?debug in the URL logs each draw's time.
// Colours: one diverging ramp for all three layers, the VHI marker ramp (vhiScale): clay brown = stressed / less
// vegetation / drier than normal, warm white = normal, blue-violet = better / wetter. Opacity grows from 0.3 at
// normal to 1 at the ends (scripts/eo/vhi_png.py ALPHA_*), so near-normal land stays faint. Composited over the land
// colour every class but "normal" has >= 3.1:1 contrast with plain land; the ends keep >= 17 Lab ΔE from every
// commodity, status, event and chokepoint colour, also under simulated deuteranopia (Machado 2009). Fertiliser
// magenta comes close to the faint violet classes under deuteranopia (ΔE 4-8), but legs and hubs are lines and
// markers over an area fill, and legs carry a dark halo while a raster is on (>= 4.3:1 for every commodity).
const LAYER_NAME = { none: 'None', vhi: 'Crop health', gdo_fpanv: 'Vegetation anomaly', gdo_smang: 'Soil moisture anomaly' };
const RASTER_ALPHA = [0.3, 1]; // normal, ends: mirrors ALPHA_NEUTRAL, ALPHA_END in scripts/eo/vhi_png.py
const EO = { meta: {}, px: {}, loading: Promise.resolve() };
const rasterCanvas = document.getElementById('raster');
const rctx = rasterCanvas.getContext('2d');
const rasterBuf = document.createElement('canvas');
const rbctx = rasterBuf.getContext('2d', { willReadFrequently: true });
const RASTER_DEBUG = /[?&]debug\b/.test(location.search);
const rasterStats = (window.__raster = { layer: 'none', scale: 0, ms: 0, drawn: 0, cssW: 0 });

// layers.json → decode every listed PNG once; options without a decodable PNG stay disabled
function initLayers(meta) {
  EO.meta = meta || {};
  EO.loading = Promise.all(Object.entries(EO.meta).filter(([id]) => LAYER_NAME[id]).map(([id, m]) => new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      EO.px[id] = { w: c.width, h: c.height, data: x.getImageData(0, 0, c.width, c.height).data };
      res();
    };
    img.onerror = () => { console.warn(`data/agri/eo/${m.file}: missing or unreadable`); res(); };
    img.src = `data/agri/eo/${m.file}`;
  }))).then(() => {
    d3.selectAll('#layers input').property('disabled', function () { return this.value !== 'none' && !EO.px[this.value]; });
  });
  return EO.loading;
}

function clearRaster() {
  clearTimeout(rasterIdle);
  rctx.setTransform(1, 0, 0, 1, 0, 0);
  rctx.clearRect(0, 0, rasterCanvas.width, rasterCanvas.height);
  Object.assign(rasterStats, { layer: 'none', scale: 0, ms: 0, drawn: 0 });
}

// projection.invert for the current view, without d3's per-call overhead: (x, y) in viewBox units → [lon, lat]
// in degrees, or null outside the globe. Orthographic: the view-frame unit vector is (√(1−ρ²), x, y); then the
// inverse of d3's rotation (γ, φ, then λ).
// drawRaster() inlines the same arithmetic with the same constants (inverseParams).
function inverseParams() {
  const [cx, cy] = projection.translate(), [l0, p0, g0] = projection.rotate().map((d) => d * Math.PI / 180);
  return { s: projection.scale(), cx, cy, l0, cp: Math.cos(p0), sp: Math.sin(p0), cg: Math.cos(g0), sg: Math.sin(g0), deg: 180 / Math.PI };
}
function rasterInverse() {
  const { s, cx, cy, l0, cp, sp, cg, sg, deg } = inverseParams();
  return (x, y) => {
    const X = (x - cx) / s, Y = (cy - y) / s, r2 = X * X + Y * Y;
    if (r2 >= 1) return null;
    const a = Math.sqrt(1 - r2), k = Y * cg - X * sg;
    let lon = (Math.atan2(X * cg + Y * sg, a * cp + k * sp) - l0) * deg;
    lon = ((lon + 540) % 360) - 180;
    return [lon, Math.asin(Math.max(-1, Math.min(1, k * cp - a * sp))) * deg];
  };
}

// The canvas backing store follows the device pixels (DPR capped at 2) so the land edge stays sharp; the raster
// is sampled once per CSS pixel at scale 1 (the 1024x512 source has no finer detail at globe zooms) and once per
// 2x2 CSS pixels at scale 0.5, then drawn scaled with smoothing.
function drawRaster(scale = 1) {
  const id = state.layer, src = EO.px[id];
  if (id === 'none' || !src) { clearRaster(); return; }
  const t0 = performance.now();
  const cssW = rasterCanvas.getBoundingClientRect().width || W;
  const n = Math.max(1, Math.round(cssW * Math.min(window.devicePixelRatio || 1, 2)));
  if (rasterCanvas.width !== n) { rasterCanvas.width = n; rasterCanvas.height = n; }
  const m = Math.max(1, Math.round(cssW * scale));
  if (rasterBuf.width !== m) { rasterBuf.width = m; rasterBuf.height = m; }
  const img = rbctx.createImageData(m, m), out = img.data;
  const { s, cx, cy, l0, cp, sp, cg, sg, deg } = inverseParams(), u = W / m;
  const sw = src.w, sh = src.h, sd = src.data;
  const i0 = Math.max(0, Math.floor((cx - s) / u)), i1 = Math.min(m, Math.ceil((cx + s) / u));
  const j0 = Math.max(0, Math.floor((cy - s) / u)), j1 = Math.min(m, Math.ceil((cy + s) / u));
  let drawn = 0;
  for (let j = j0; j < j1; j++) {
    const Y = (cy - (j + 0.5) * u) / s;
    for (let i = i0; i < i1; i++) {
      const X = ((i + 0.5) * u - cx) / s, r2 = X * X + Y * Y;
      if (r2 >= 1) continue;
      const a0 = Math.sqrt(1 - r2), kk = Y * cg - X * sg; // as in rasterInverse()
      const lon = (Math.atan2(X * cg + Y * sg, a0 * cp + kk * sp) - l0) * deg;
      const lat = Math.asin(Math.max(-1, Math.min(1, kk * cp - a0 * sp))) * deg;
      const sx = ((Math.floor((lon + 180) / 360 * sw) % sw) + sw) % sw;
      const sy = Math.min(sh - 1, Math.max(0, Math.floor((90 - lat) / 180 * sh)));
      const k = (sy * sw + sx) * 4, a = sd[k + 3];
      if (!a) continue;
      const o = (j * m + i) * 4;
      out[o] = sd[k]; out[o + 1] = sd[k + 1]; out[o + 2] = sd[k + 2]; out[o + 3] = a;
      drawn++;
    }
  }
  rbctx.putImageData(img, 0, 0);
  // base the SVG no longer paints: glow ring, ocean, land; then the raster
  rctx.setTransform(n / W, 0, 0, n / H, 0, 0);
  rctx.clearRect(0, 0, W, H);
  const glow = rctx.createRadialGradient(cx, cy, 0, cx, cy, s * 1.08);
  glow.addColorStop(0.85, 'rgba(57,135,229,0.18)'); glow.addColorStop(1, 'rgba(57,135,229,0)');
  rctx.fillStyle = glow;
  rctx.beginPath(); rctx.arc(cx, cy, s * 1.08, 0, 2 * Math.PI); rctx.fill();
  rctx.fillStyle = C.ocean;
  rctx.beginPath(); rctx.arc(cx, cy, s, 0, 2 * Math.PI); rctx.fill();
  rctx.fillStyle = C.land;
  rctx.beginPath(); d3.geoPath(projection, rctx)(state.k >= 2.5 && LAND.fine ? LAND.fine : LAND.coarse); rctx.fill();
  rctx.imageSmoothingEnabled = true;
  rctx.drawImage(rasterBuf, 0, 0, W, H);
  const ms = performance.now() - t0;
  Object.assign(rasterStats, { layer: id, scale, ms, drawn, cssW });
  if (RASTER_DEBUG) console.log(`drawRaster ${id} ×${scale}: ${ms.toFixed(1)} ms, ${m}×${m} samples, ${drawn} raster px`);
}

// called by render(): a render within 200 ms of the end of the previous one means the globe is moving
let rasterIdle = null, lastRasterCall = -1e9;
function scheduleRaster() {
  if (state.layer === 'none') return;
  const moving = performance.now() - lastRasterCall < 200;
  clearTimeout(rasterIdle);
  if (moving) {
    drawRaster(0.5);
    rasterIdle = setTimeout(() => drawRaster(1), 180);
  } else drawRaster(1);
  lastRasterCall = performance.now();
}

// legend colour as seen on the globe: the class colour at its opacity over the land colour
const onLand = (c, t) => d3.interpolateRgb(C.land, c)(RASTER_ALPHA[0] + (RASTER_ALPHA[1] - RASTER_ALPHA[0]) * Math.min(1, Math.abs(t)));
function renderLayerLegend() {
  const L = d3.select('#layer-legend');
  const m = EO.meta[state.layer];
  if (state.layer === 'none' || !m) { L.attr('hidden', true).html(''); return; }
  const g = m.legend, k = g.colors.length;
  let key;
  if (g.classes) {
    key = `<span class="cls" aria-hidden="true">${g.colors.map((c, i) => `<i style="background:${onLand(c, (2 * i) / (k - 1) - 1)}" title="${esc(g.classes[i])}"></i>`).join('')}</span>`;
    key = `${esc(g.classes[0])}${key}${esc(g.classes[k - 1])}.`;
  } else {
    const ramp = d3.scaleLinear().domain(g.colors.map((c, i) => (2 * i) / (k - 1) - 1)).range(g.colors).interpolate(d3.interpolateRgb);
    const stops = d3.range(-1, 1.0001, 0.25).map((t) => onLand(ramp(t), t));
    key = `${g.min}<i class="ramp" style="background:linear-gradient(90deg,${stops.join(',')})"></i>${g.max}.`;
  }
  const note = state.layer === 'vhi'
    ? ` Same colours as the crop-region markers, but on the 0–100 index (50 ≈ normal) rather than as a difference from the same-week mean. Drawn only on ${g.mask || 'cropland'}, so where fields are scattered among pasture and savanna (much of central Brazil) the map has gaps.`
    : ' Brown: below normal; violet: above; faint: within ±1.';
  L.attr('hidden', null).html(`<span><b>${esc(LAYER_NAME[state.layer])}</b>: ${esc(g.label)}: ${key}${esc(note)}</span>` +
    `<span class="src"><span class="asof">as of ${esc(m.date)}</span> · ${linkify(m.source)} · ${esc(m.licence)}</span>`);
}

function setLayer(id) {
  if (!Object.hasOwn(LAYER_NAME, id) || (id !== 'none' && !Object.hasOwn(EO.px, id))) id = 'none';
  state.layer = id;
  const on = id !== 'none';
  d3.selectAll('#layers input').property('checked', function () { return this.value === id; });
  gSphere.attr('fill-opacity', on ? 0 : null);
  gLand.attr('fill-opacity', on ? 0 : null);
  gAtmo.style('display', on ? 'none' : null);
  svg.classed('raster-on', on);
  renderLayerLegend();
  clearTimeout(rasterIdle);
  if (on) drawRaster(1); else clearRaster();
  writeHash();
}
d3.selectAll('#layers input').on('change', function () { if (this.checked) setLayer(this.value); });

// ------------------------------------------------------------- interaction
const zoomer = d3.zoom().scaleExtent([0.85, 14])
  .filter((e) => e.type === 'wheel' || (e.type === 'touchstart' && e.touches.length > 1) || e.type === 'dblclick')
  .on('zoom', (e) => setZoom(e.transform.k));
svg.call(zoomer).on('dblclick.zoom', null);

let dragStart = null;
svg.call(d3.drag()
  .filter((e) => !e.button && (!e.touches || e.touches.length === 1))
  .clickDistance(5)
  .on('start', (e) => { stopSpin(); dragStart = { r: projection.rotate(), x: e.x, y: e.y }; })
  .on('drag', (e) => {
    if (!dragStart) return;
    const s = 0.32 / state.k;
    projection.rotate([dragStart.r[0] + (e.x - dragStart.x) * s, Math.max(-85, Math.min(85, dragStart.r[1] - (e.y - dragStart.y) * s))]);
    hideTip();
    render();
  })
  .on('end', () => { dragStart = null; }));

let spinTimer = null;
function stopSpin() { if (spinTimer) { spinTimer.stop(); spinTimer = null; } state.spin = false; d3.select('#spin').style('color', null); }
d3.select('#spin').on('click', () => {
  if (spinTimer) return stopSpin();
  state.spin = true; d3.select('#spin').style('color', C.ink);
  let last = 0;
  spinTimer = d3.timer((el) => {
    const r = projection.rotate();
    projection.rotate([r[0] + (el - last) * 0.006, r[1]]);
    last = el; render();
  });
});
d3.select('#zin').on('click', () => svg.transition().duration(350).call(zoomer.scaleBy, 1.6));
d3.select('#zout').on('click', () => svg.transition().duration(350).call(zoomer.scaleBy, 1 / 1.6));
d3.select('#zreset').on('click', () => { const ev = state.selected && state.selected.kind === 'event'; state.selected = null; if (ev) drawAssets(); refresh(); flyTo(DEFAULT_VIEW, 1); });

const pressed = (sel, attr, value) => d3.selectAll(sel).classed('on', function () { return this.dataset[attr] === value; })
  .attr('aria-pressed', function () { return this.dataset[attr] === value; });
function setScenario(s) {
  state.scenario = s;
  pressed('#scenario button', 's', s);
  updateScenarioChrome();
  drawLegs(); drawAssets(); refresh();
}
// The filter removes other commodities' legs and hubs from the globe and the
// lists; a selection that is no longer shown is dropped.
function setCommodity(c) {
  state.commodity = c;
  pressed('#commodity button', 'c', c);
  if (state.selected && !isShown(state.selected.kind, state.selected.id)) state.selected = null;
  drawLegs(); drawAssets(); refresh();
}
d3.selectAll('#scenario button').on('click', function () { setScenario(this.dataset.s); });
d3.selectAll('#commodity button').on('click', function () { setCommodity(this.dataset.c); });
d3.select('#print').on('click', () => window.print());
d3.selectAll('#tabs .tab').on('click', function () { state.tab = this.dataset.mode; syncTabs(); renderList(); render(); });
function syncTabs() {
  d3.selectAll('#tabs .tab').classed('on', function () { return this.dataset.mode === state.tab; })
    .attr('aria-selected', function () { return this.dataset.mode === state.tab; })
    .attr('tabindex', function () { return this.dataset.mode === state.tab ? 0 : -1; });
  d3.select('#list').attr('aria-label', d3.select('#tabs .tab.on').text());
}
// tabs: ←/→/Home/End move between them (WAI-ARIA tabs pattern, automatic activation)
d3.select('#tabs').on('keydown', (e) => {
  const tabs = [...document.querySelectorAll('#tabs .tab')], i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (j == null) return;
  e.preventDefault();
  const t = tabs[(j + tabs.length) % tabs.length];
  t.focus(); t.click();
});
// List rows and table rows act as buttons: Tab reaches them, Enter/Space selects, ↑/↓ moves between them.
function keyable(sel) {
  d3.selectAll(sel).attr('tabindex', 0).attr('role', 'button')
    .attr('aria-pressed', function () { return this.classList.contains('on'); })
    .on('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.click(); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const all = [...document.querySelectorAll(sel)], i = all.indexOf(this);
      all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
    });
}

function updateScenarioChrome() {
  const now = state.scenario === '2026';
  d3.select('#scen-banner').classed('now', now).html(now
    ? '<b style="color:#ff8a80">2026:</b> halted legs turn grey and dashed, disrupted legs amber; rerouted legs keep their commodity colour and follow their 2026 route (US Gulf soybeans for China go round the Cape of Good Hope instead of through Panama). Tonnages stay at the baseline figure unless a source gives a 2026 one. Markers show the 2026 events and shaded areas the closures and attack zones; each status and event has its source in the detail panel and the Events tab.'
    : '<b style="color:#a9cdf5">2025 baseline:</b> line width is proportional to the leg\'s tonnage; labels show million tonnes, with the year and whether the exporter or the importer reported it in the detail panel.');
  const L = d3.select('#legend').html('');
  const sw = (svgInner, text) => L.append('span').html(`<svg width="18" height="12">${svgInner}</svg>${text}`);
  Object.values(COMMODITY).forEach((c) => sw(`<line x1="1" y1="6" x2="17" y2="6" stroke="${c.c}" stroke-width="4"/>`, c.label));
  sw(`<line x1="1" y1="6" x2="17" y2="6" stroke="${C.soft}" stroke-width="1.4" stroke-dasharray="4,3"/>`, 'main trade direction (no tonnage)');
  sw(`<path d="M9 1 L16 11 L2 11 Z" fill="${C.hubMulti}"/>`, 'export hub');
  sw(`<rect x="4" y="2" width="9" height="9" fill="${C.hubMulti}"/>`, 'import hub');
  sw(`<rect x="5" y="2" width="7" height="7" transform="rotate(45 8.5 5.5)" fill="none" stroke="${C.choke}" stroke-width="1.8"/>`, 'chokepoint');
  const rl = L.append('span').attr('class', 'vhi-legend');
  rl.html(`<svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="${vhiColor(0)}" stroke="#fff" stroke-opacity="0.85" stroke-width="1.4"/></svg>crop region, VHI minus its ${VHI.data?.normalYears ?? '1982-2025'} same-week mean: ${signed(-VHI_SPAN)}<i class="vhi-ramp" style="background:linear-gradient(90deg,${vhiColor(-VHI_SPAN)},${vhiColor(0)},${vhiColor(VHI_SPAN)})"></i>${signed(VHI_SPAN)} (grey: no data) <span class="asof">${VHI.data ? `as of ${esc(VHI.data.asOf)}` : 'no data yet'}</span>`);
  rl.attr('title', `Vegetation Health Index (NOAA STAR, cropland mean) minus its mean for the same week in ${VHI.data?.normalYears ?? '1982-2025'}`);
  L.append('span').attr('class', 'anch-legend').html(`<svg width="22" height="14" aria-hidden="true"><rect x="1" y="1" width="20" height="12" rx="3" fill="${C.bg}" stroke="${ANCH_C}" stroke-width="1.2"/><text x="11" y="10.4" text-anchor="middle" font-size="9" font-weight="700" fill="${ANCH_C}">12</text></svg>ships at anchor on the latest radar pass (Sentinel-1) <span class="asof">${ANCH.data ? `as of ${esc(ANCH.data.asOf)}` : 'no data yet'}</span>`);
  if (!now) return;
  sw(`<line x1="1" y1="6" x2="17" y2="6" stroke="${STATUS.halted.c}" stroke-width="3" stroke-dasharray="5,3"/>`, 'halted in 2026');
  sw(`<line x1="1" y1="6" x2="17" y2="6" stroke="${STATUS.disrupted.c}" stroke-width="3"/>`, 'disrupted in 2026');
  [...new Set(D.zones.map((z) => z.kind))].forEach((k) => {
    const z = ZONE_STYLE[k];
    sw(`<rect x="1" y="1" width="16" height="10" fill="${z.fill}" fill-opacity="${k === 'attack' ? 1 : 0.4}" stroke="${z.stroke}" stroke-dasharray="3,2"/>`, z.label);
  });
  [...new Set(D.events.map((e) => e.type))].forEach((type) => {
    const s = L.append('span');
    eventGlyph(s.append('svg').attr('width', 16).attr('height', 16).attr('viewBox', '-9 -9 18 18').style('vertical-align', '-4px').append('g'), type);
    s.append('span').text(EVENT[type].label);
  });
}

// ------------------------------------------------------------------ side list
function renderList() {
  // the list is rebuilt on every selection; keep keyboard focus on the same row
  const focused = [...document.querySelectorAll('#list .row')].indexOf(document.activeElement);
  const list = d3.select('#list').html('');
  const a = state.selected;
  const on = (kind, id) => a && a.kind === kind && a.id === id;
  const now = state.scenario === '2026';
  const filterNote = state.commodity === 'all' ? '' : ` · ${COMMODITY[state.commodity].label} only`;
  if (state.tab === 'legs') {
    const legs = visibleLegs().sort((x, y) => (legValue(y) || 0) - (legValue(x) || 0));
    const flows = legs.filter((l) => l.kind === 'flow');
    list.append('div').attr('class', 'group-label').text(`${legs.length} legs${filterNote} · ${flows.length} with a tonnage, ${legs.length - flows.length} direction only`);
    const max = d3.max(flows, legValue) || 1;
    legs.forEach((l) => {
      const v = legValue(l), cc = COMMODITY[l.commodity].c, st = STATUS[l.status2026];
      const r = list.append('div').attr('class', 'row').classed('on', on('leg', l.id)).on('click', () => select('leg', l.id));
      r.append('div').attr('class', 't').text(legTitle(l));
      r.append('div').attr('class', 'n').text(l.kind === 'flow' ? legMt(l) : 'direction');
      const sub = r.append('div').attr('class', 'sub');
      sub.append('div').attr('class', 'bar').append('i').style('width', (l.kind === 'flow' ? 100 * v / max : 0) + '%').style('background', cc);
      if (now) sub.append('span').attr('class', 'pill').style('color', st.c).style('border-color', st.c).text(st.label);
      else sub.append('span').text(`${legDays(l)} days`);
    });
  } else if (state.tab === 'hubs') {
    const hubs = visibleHubs();
    list.append('div').attr('class', 'group-label').text(`${hubs.length} hubs${filterNote}`);
    ['export', 'import'].forEach((type) => {
      const hs = hubs.filter((h) => h.type === type);
      if (!hs.length) return;
      list.append('div').attr('class', 'group-label').text(`${HUB_TYPE[type].label}s`);
      hs.forEach((h) => {
        const r = list.append('div').attr('class', 'row').classed('on', on('hub', h.id)).on('click', () => select('hub', h.id));
        r.append('div').attr('class', 't').text(h.name);
        r.append('div').attr('class', 'n').text(h.country);
        const sub = r.append('div').attr('class', 'sub');
        h.commodities.forEach((c) => sub.append('span').attr('class', 'pill').style('color', COMMODITY[c].c).style('border-color', COMMODITY[c].c).text(COMMODITY[c].label));
      });
    });
  } else if (state.tab === 'regions') {
    const rows = D.regions.map((r) => ({ r, st: regionStat(r.id) })).sort((x, y) => (x.st?.delta ?? 99) - (y.st?.delta ?? 99));
    list.append('div').attr('class', 'group-label').text(`${rows.length} crop regions · VHI minus the ${VHI.data?.normalYears ?? '1982-2025'} mean for the same week, lowest first`);
    rows.forEach(({ r, st }) => {
      const c = vhiColor(st?.delta);
      const row = list.append('div').attr('class', 'row').classed('on', on('region', r.id)).on('click', () => select('region', r.id));
      row.append('div').attr('class', 't').text(`${r.name}, ${r.country}`);
      row.append('div').attr('class', 'n').style('color', c).text(st && st.delta != null ? signed(st.delta) : 'no data');
      const sub = row.append('div').attr('class', 'sub');
      r.crops.forEach((k) => sub.append('span').attr('class', 'pill').style('color', COMMODITY[k].c).style('border-color', COMMODITY[k].c).text(COMMODITY[k].label));
      if (st) sub.append('span').text(`VHI ${st.v.toFixed(1)} · ${st.wk}`);
    });
  } else if (state.tab === 'events') {
    const evs = listedEvents();
    list.append('div').attr('class', 'group-label').text(`${evs.length} events in 2026${filterNote} · markers on the globe in the 2026 view`);
    evs.forEach((e) => {
      const t = EVENT[e.type];
      const r = list.append('div').attr('class', 'row').classed('on', on('event', e.idx)).on('click', () => select('event', e.idx));
      r.append('div').attr('class', 't').text(e.title);
      r.append('div').attr('class', 'n').text(e.date);
      const sub = r.append('div').attr('class', 'sub');
      sub.append('span').attr('class', 'pill').style('color', t.c).style('border-color', t.c).text(t.label);
      // first cited URL as a short link; the full source list is in the detail panel
      const url = (agriUrls(e.source)[0] || {}).url;
      if (url) {
        sub.append('a').attr('class', 'evsrc').attr('href', url).attr('target', '_blank').attr('rel', 'noopener')
          .attr('tabindex', -1).text(new URL(url).hostname.replace(/^www\./, ''))
          .on('click', (ev) => ev.stopPropagation());
      }
      if (e.lat == null) sub.append('span').text('no map location');
    });
  } else {
    list.append('div').attr('class', 'group-label').text(`${D.chokepoints.length} chokepoints · legs on the map passing through${filterNote}`);
    D.chokepoints.map((c) => ({ c, e: chokeExposure(c.id) })).sort((x, y) => y.e.mt - x.e.mt || y.e.legs.length - x.e.legs.length).forEach(({ c, e }) => {
      const st = STATUS[c.status2026];
      const r = list.append('div').attr('class', 'row').classed('on', on('choke', c.id)).on('click', () => select('choke', c.id));
      r.append('div').attr('class', 't').text(c.name);
      r.append('div').attr('class', 'n').text(`${e.legs.length} leg${e.legs.length === 1 ? '' : 's'}`);
      const sub = r.append('div').attr('class', 'sub');
      if (now) sub.append('span').attr('class', 'pill').style('color', st.c).style('border-color', st.c).text(st.label);
      else sub.append('span').text(`${e.legs.length} mapped leg${e.legs.length === 1 ? '' : 's'}`);
    });
  }
  keyable('#list .row');
  if (focused >= 0) document.querySelectorAll('#list .row')[focused]?.focus({ preventScroll: true });
}

function renderDetail() {
  const el = d3.select('#detail').html('');
  const a = state.selected;
  if (!a) {
    el.append('span').attr('class', 'placeholder').text('Select a shipping leg, hub, chokepoint, crop region, anchorage or 2026 event, in the list, the search box or on the globe, to see its figures, its source and its 2026 status.');
    return;
  }
  renderDetailBody(el, a);
  const btn = el.append('button').attr('class', 'btn linkbtn').attr('type', 'button').text('Copy link to this view')
    .on('click', () => {
      writeHash();
      const done = () => btn.text('Link copied');
      if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(done, () => btn.text('Copy the address bar'));
      else btn.text('Copy the address bar');
    });
}
function renderDetailBody(el, a) {
  if (a.kind === 'leg') {
    const l = D.legs.find((x) => x.id === a.id), st = STATUS[l.status2026], cc = COMMODITY[l.commodity];
    const w = resolve(legPath(l));
    el.append('h4').text(legTitle(l));
    el.append('div').style('font-size', '11.5px').html(`${pill(cc.c, cc.label)} ${HUB.get(l.from).name} → ${HUB.get(l.to).name}`);
    el.append('div').attr('class', 'fig').html(l.kind === 'flow'
      ? `<div><b>${legMt(l)}</b>${l.year}, ${l.reported}-reported${l.estimate ? ' (estimate)' : ''}</div><div><b>${legDays(l)}</b>days at sea${rerouted(l) ? ' on the 2026 route' : ''}</div>`
      : `<div><b>${LEG_KIND.direction.label}</b>no publishable bilateral tonnage</div><div><b>${legDays(l)}</b>days at sea</div>`);
    el.append('div').text(l.why);
    el.append('div').style('margin-top', '6px').style('font-size', '11.5px')
      .html(`<b style="color:var(--ink)">Load:</b> ${w[0].name} → <b style="color:var(--ink)">Discharge:</b> ${w[w.length - 1].name}` +
        (legVia(l).length ? ` · <b style="color:var(--ink)">Via:</b> ${legVia(l).map(chokeName).join(', ')}` : ' · no major chokepoint'));
    el.append('div').attr('class', 'stat').style('border-color', st.c).html(`<b style="color:${st.c}">2026: ${st.label}</b><br>${esc(l.statusText)}`);
    srcLine(el, 'Source: ', l.source);
    if (l.statusSource) srcLine(el, '2026 status: ', l.statusSource);
  } else if (a.kind === 'hub') {
    const h = D.hubs.find((x) => x.id === a.id);
    el.append('h4').text(h.name);
    el.append('div').style('font-size', '11.5px').html(`${h.country} · ${HUB_TYPE[h.type].label} · ${h.commodities.map((c) => pill(COMMODITY[c].c, COMMODITY[c].label)).join(' ')}`);
    // hub totals: sourced figures only (a sum of the hub's legs would mix years and sources)
    if (h.exportsMt) {
      el.append('div').attr('class', 'fig').html(Object.entries(h.exportsMt).map(([c, x]) => `<div><b>${fmtMt(x.mt)} Mt</b>${esc(x.label || `${COMMODITY[c].label} exports`)}, ${x.year}</div>`).join(''));
    }
    el.append('div').style('margin-top', '6px').text(h.note);
    const legs = [...(activeLegIds() || [])].map((id) => D.legs.find((l) => l.id === id))
      .map((l) => legTitle(l) + (l.kind === 'flow' ? ` (${legMt(l)}, ${l.year})` : ` (${LEG_KIND.direction.label})`));
    if (legs.length) el.append('div').style('margin-top', '8px').style('font-size', '11.5px').text('Legs on the map: ' + legs.join(' · '));
    srcLine(el, 'Source: ', h.source);
    if (h.exportsMt) Object.entries(h.exportsMt).forEach(([c, x]) => srcLine(el, `${x.label || `${COMMODITY[c].label} exports`}: `, x.source));
  } else if (a.kind === 'event') {
    const e = D.events[a.id], t = EVENT[e.type];
    el.append('h4').text(e.title);
    el.append('div').style('font-size', '11.5px').html(`${esc(e.date)} · ${pill(t.c, t.label)}${e.commodity && e.commodity !== 'all' ? ' ' + pill(COMMODITY[e.commodity].c, COMMODITY[e.commodity].label) : ''}`);
    el.append('div').style('margin-top', '6px').text(e.text);
    if (e.lat == null) el.append('div').style('margin-top', '6px').style('font-size', '11.5px').text('No single place on the map (a policy, price or market event).');
    else if (e.approx) el.append('div').style('margin-top', '6px').style('font-size', '11.5px').text('Approximate location.');
    srcLine(el, 'Source: ', e.source);
  } else if (a.kind === 'region') {
    regionDetail(el, regionOf(a.id));
  } else if (a.kind === 'anchorage') {
    anchorDetail(el, anchorOf(a.id));
  } else {
    const c = D.chokepoints.find((x) => x.id === a.id), e = chokeExposure(c.id), st = STATUS[c.status2026];
    el.append('h4').text(c.name);
    el.append('div').text(c.why);
    el.append('div').attr('class', 'stat').style('border-color', st.c).html(`<b style="color:${st.c}">2026: ${st.label}</b><br>${esc(c.statusText)}`);
    if (e.legs.length) el.append('div').style('margin-top', '8px').style('font-size', '11.5px').text('Legs through here: ' + e.legs.map((l) => legTitle(l) + (l.kind === 'flow' ? ` (${legMt(l)}, ${l.year})` : '')).join(' · '));
    chokeSpark(el, c.id);
    srcLine(el, 'Source: ', c.source);
  }
}

// ------------------------------------------------------------------ charts
// Chart helpers kept from lng.js for the sections added in later tasks.
function hbars(sel, rows, { color = C.choke, max, valueText, tipText, labelWidth }) {
  const root = d3.select(sel).html('').append('div').attr('class', 'hb');
  if (labelWidth) root.style('grid-template-columns', `${labelWidth}px 1fr 92px`);
  const m = max ?? d3.max(rows, (r) => r.v);
  rows.forEach((r) => {
    const tipFn = (e) => showTip(e, tipText ? tipText(r) : `<b>${r.name}</b><br>${valueText(r)}`);
    root.append('div').attr('class', 'lab').attr('title', r.name).text(r.name).on('mousemove', tipFn).on('mouseleave', hideTip);
    const t = root.append('div').attr('class', 'track').on('mousemove', tipFn).on('mouseleave', hideTip);
    if (r.v2 != null) {
      t.append('div').attr('class', 'fill a2').style('width', Math.max(0.5, 100 * r.v / m) + '%').style('background', color);
      t.append('div').attr('class', 'fill b').style('width', Math.max(0.5, 100 * r.v2 / m) + '%').style('background', r.color2 || C.soft);
    } else {
      t.append('div').attr('class', 'fill').style('width', Math.max(0.5, 100 * r.v / m) + '%').style('background', r.color || color);
    }
    root.append('div').attr('class', 'val').text(valueText(r));
  });
}

// Table view: a <details> under a chart with the same numbers, for keyboard and
// screen-reader users, copying into a spreadsheet, and checking a value without hovering.
// tables: [{ caption?, cols: [...], rows: [[...], ...] }]. A column named "Source" is set small.
function tableView(chartSel, tables) {
  const card = d3.select(d3.select(chartSel).node().closest('.card'));
  let det = card.select(`details.tview[data-for="${chartSel}"]`);
  if (det.empty()) {
    det = card.append('details').attr('class', 'tview').attr('data-for', chartSel);
    det.append('summary').text('Show as table');
  }
  det.selectAll('div.tv-wrap').remove();
  const wrap = det.append('div').attr('class', 'tv-wrap');
  tables.forEach((tb) => {
    const t = wrap.append('table').attr('class', 'tv');
    if (tb.caption) t.append('caption').text(tb.caption);
    const src = tb.cols.indexOf('Source');
    // numbers right-aligned: a column is numeric when its first filled cell starts like one
    const isNum = (v) => /^[≈+−-]?\$?\d/.test(String(v ?? ''));
    const numCol = tb.cols.map((c, i) => i > 0 && isNum(tb.rows.map((r) => r[i]).find((v) => v != null && v !== '')));
    t.append('thead').append('tr').selectAll('th').data(tb.cols).join('th').attr('scope', 'col').classed('num', (d, i) => numCol[i]).text((d) => d);
    t.append('tbody').selectAll('tr').data(tb.rows).join('tr').selectAll('td').data((r) => r).join('td')
      .classed('src', (d, i) => i === src).classed('num', (d, i) => numCol[i]).text((d) => (d == null || d === '' ? '–' : d));
  });
}

const parseDay = d3.utcParse('%Y-%m-%d');
const parseMonth = d3.utcParse('%Y-%m');
// Charts are drawn at the container's pixel width (not a scaled viewBox) so text stays readable on phones.
function timeFrame(sel, xDomain, yDomain, yLabel, yFmt = (d) => d, { top = 30, left = 34 } = {}) {
  const wrap = d3.select(sel).html('');
  const w = Math.max(280, wrap.node().clientWidth || 600), h = (w < 500 ? 250 : 280) + (top - 30);
  const m = { t: top, r: w < 500 ? 14 : 20, b: 26, l: left };
  const x = d3.scaleUtc().domain(xDomain).range([m.l, w - m.r]);
  const y = d3.scaleLinear().domain(yDomain).range([h - m.b, m.t]).nice();
  const s = wrap.append('svg').attr('width', w).attr('height', h).attr('viewBox', `0 0 ${w} ${h}`);
  s.append('g').selectAll('line').data(y.ticks(5)).join('line')
    .attr('x1', m.l).attr('x2', w - m.r).attr('y1', (d) => y(d)).attr('y2', (d) => y(d))
    .attr('stroke', (d) => (d === 0 ? '#3a4f66' : '#1c2733')).attr('stroke-width', 1);
  s.append('g').selectAll('text').data(y.ticks(5)).join('text')
    .attr('x', m.l - 6).attr('y', (d) => y(d) + 3.5).attr('text-anchor', 'end').attr('font-size', 10.5).attr('fill', C.soft).text(yFmt);
  s.append('text').attr('x', m.l - 6).attr('y', top - 18).attr('text-anchor', 'end').attr('font-size', 10.5).attr('fill', C.soft).text(yLabel);
  const ticks = x.ticks(w < 500 ? 4 : 7);
  s.append('g').selectAll('text').data(ticks).join('text')
    .attr('x', (d) => x(d)).attr('y', h - 8).attr('text-anchor', 'middle').attr('font-size', 10.5).attr('fill', C.soft)
    .text((d) => (xDomain[1] - xDomain[0] > 300 * 864e5 && d.getUTCMonth() === 0 ? d3.utcFormat('%Y')(d) : d3.utcFormat('%b')(d)));
  return { s, x, y, w, h, m };
}

// ------------------------------------------------------- sea-lane router
// Graph: every consecutive waypoint pair of every leg path (2025 and 2026)
// plus extra lanes. Hubs hook onto their nearest node. Used by the voyage
// calculator in a later task.
let GRAPH = null;
function buildGraph() {
  const nodes = new Map(), adj = new Map();
  const addPath = (wps) => {
    wps.forEach((w) => { if (!nodes.has(w.key)) { nodes.set(w.key, w); adj.set(w.key, []); } });
    for (let i = 0; i < wps.length - 1; i++) {
      const a = wps[i], b = wps[i + 1];
      const d = d3.geoDistance([a.lon, a.lat], [b.lon, b.lat]) * NM_PER_RAD;
      adj.get(a.key).push({ to: b.key, d }); adj.get(b.key).push({ to: a.key, d });
    }
  };
  D.legs.forEach((l) => { addPath(resolve(l.path)); if (l.path2026) addPath(resolve(l.path2026)); });
  D.extraLanes.forEach((r) => addPath(resolve(r)));
  GRAPH = { nodes, adj };
}
function nearestNode(lon, lat) {
  let best = null, bd = Infinity;
  GRAPH.nodes.forEach((n, key) => { const d = d3.geoDistance([lon, lat], [n.lon, n.lat]); if (d < bd) { bd = d; best = key; } });
  return { key: best, d: bd * NM_PER_RAD };
}
function shortest(from, to, blocked) {
  const dist = new Map([[from, 0]]), prev = new Map(), done = new Set();
  while (true) {
    let u = null, du = Infinity;
    dist.forEach((d, k) => { if (!done.has(k) && d < du) { du = d; u = k; } });
    if (u == null) return null;
    if (u === to) break;
    done.add(u);
    for (const { to: v, d } of GRAPH.adj.get(u)) {
      if (blocked.has(v) && v !== to) continue;
      const nd = du + d;
      if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); }
    }
  }
  const keys = [to];
  while (keys[0] !== from) keys.unshift(prev.get(keys[0]));
  return { keys, nm: dist.get(to) };
}
function chokesOn(keys) {
  return Object.entries(CHOKE_NODES).filter(([, ns]) => keys.some((k) => ns.includes(k))).map(([c]) => c);
}

// ------------------------------------------------------------- deep links
// The hash mirrors the view, e.g. agri.html#leg=brazil-china-soy, #hub=santos,
// #choke=hormuz, #commodity=wheat, #scenario=2026. Ids are slugs; links are
// matched by slug, so they survive capitalisation and accents. A linked leg or
// hub that the commodity in the link would hide wins: the filter goes back to All.
// LINK is the one map of hash keys. A key with `kind` selects that kind of item (`pool` is where it is found by
// slug); the other keys carry the view state (`get` writes it, applyHash reads it). Events are keyed by their
// stable `id` slug in data/agri.json, never by position, so links survive new events being added.
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const SEL_KEYS = {
  leg: { kind: 'leg', pool: () => D.legs }, hub: { kind: 'hub', pool: () => D.hubs }, choke: { kind: 'choke', pool: () => D.chokepoints },
  region: { kind: 'region', pool: () => D.regions }, port: { kind: 'anchorage', pool: () => D.anchorages, alias: 'anchorage' },
  event: { kind: 'event', pool: () => D.events, index: true },
};
const LINK = {
  scenario: { get: () => (state.scenario === '2026' ? '2026' : null) },
  commodity: { get: () => (state.commodity !== 'all' ? state.commodity : null) },
  ...SEL_KEYS,
  layer: { get: () => (state.layer !== 'none' ? state.layer : null) },
  from: { get: () => (VOY.touched ? VOY.from : null) },
  to: { get: () => (VOY.touched ? VOY.to : null) },
  open: { get: () => (VOY.touched ? VOY_PASSAGES.filter((k) => VOY.open[k]).join(',') || 'none' : null) },
  // the chain: the route is written whenever the view is not the default, so #route=…&quarter=… round-trips
  route: { get: () => (state.chainQ !== chainDefaultQ() || state.chainRoute !== chainDefaultRoute() ? state.chainRoute : null) },
  quarter: { get: () => (state.chainQ !== chainDefaultQ() ? state.chainQ : null) },
  // the drivers diagram: #driver=<node id> opens that driver's card
  driver: { get: () => state.driver },
};
let hashLock = true; // until boot has read the incoming hash
// the id used in the state for a linked item: an event's state id is its position, every other kind's is its id
function fromLink(key, v) {
  if (v == null) return null;
  const sel = SEL_KEYS[key], pool = sel.pool(), i = pool.findIndex((x) => x.id === slug(v));
  return i < 0 ? null : sel.index ? i : pool[i].id;
}
const linkId = (key, id) => (SEL_KEYS[key].index ? D.events[id].id : id);
function writeHash() {
  if (!D || hashLock) return;
  const q = [];
  Object.entries(LINK).forEach(([k, l]) => {
    const v = l.kind ? (state.selected?.kind === l.kind ? linkId(k, state.selected.id) : null) : l.get();
    if (v != null) q.push(`${k}=${v}`);
  });
  const url = location.pathname + location.search + (q.length ? '#' + q.join('&') : '');
  if (url !== location.pathname + location.search + location.hash) history.replaceState(null, '', url);
}
function applyHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  hashLock = true;
  const sc = q.get('scenario') === '2026' ? '2026' : '2025';
  if (sc !== state.scenario) setScenario(sc);
  let target = null;
  Object.entries(SEL_KEYS).forEach(([k, l]) => { const id = fromLink(k, q.get(k) ?? (l.alias ? q.get(l.alias) : null)); if (id != null) target = { kind: l.kind, id }; });
  const c = Object.hasOwn(COMMODITY, q.get('commodity')) ? q.get('commodity') : 'all';
  if (c !== state.commodity) setCommodity(c);
  if (target && !isShown(target.kind, target.id)) setCommodity('all');
  if (target) select(target.kind, target.id, { force: true });
  else if (state.selected) { state.selected = null; refresh(); }
  // layers decode in the background: apply #layer= once they have (unknown or missing → none)
  const ly = q.get('layer') ?? 'none';
  EO.loading.then(() => { if (ly !== state.layer) setLayer(ly); });
  // voyage calculator: #from=<export hub>&to=<import hub>&open=<passages>; unknown values are dropped
  const vf = D.hubs.find((h) => h.type === 'export' && h.id === slug(q.get('from') ?? '')), vt = D.hubs.find((h) => h.type === 'import' && h.id === slug(q.get('to') ?? ''));
  const vo = q.get('open');
  if (vf || vt || vo != null) {
    if (vf) VOY.from = vf.id;
    if (vt) VOY.to = vt.id;
    const on = (vo ?? '').split(',').map(slug).filter((k) => VOY_PASSAGES.includes(k));
    if (on.length || vo === 'none') VOY.open = Object.fromEntries(VOY_PASSAGES.map((k) => [k, on.includes(k)]));
    VOY.touched = true;
    renderVoyageInputs(); renderVoyage(true);
  }
  // chain: #route=<route id>&quarter=<YYYYQn>; an unknown route or a quarter no route has falls back to the default
  const cr = q.get('route'), cq = q.get('quarter');
  setChain(chainRouteOk(cr) ? cr : chainDefaultRoute(), chainQuarterOk(cq) ? cq : chainDefaultQ());
  // drivers: #driver=<node id>; an unknown id is dropped. A newly linked driver is scrolled to (its card on a phone).
  const dv = D.drivers.nodes.find((n) => n.id === slug(q.get('driver') ?? ''))?.id ?? null;
  if (dv !== state.driver) selectDriver(dv, { scroll: true });
  hashLock = false;
  writeHash(); // drop anything unrecognised
}
window.addEventListener('hashchange', () => { if (D) applyHash(); });

// ------------------------------------------------------------------ search
// One box over every hub, leg and chokepoint (ARIA combobox).
const KIND_LABEL = { leg: 'shipping leg', hub: 'hub', choke: 'chokepoint', region: 'crop region', driver: 'price driver' };
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
let SEARCH = [];
function buildSearch() {
  SEARCH = [
    ...D.hubs.map((h) => ({ kind: 'hub', id: h.id, label: h.name, sub: h.country, more: h.commodities.map((c) => COMMODITY[c].label).join(' ') })),
    ...D.legs.map((l) => ({ kind: 'leg', id: l.id, label: legTitle(l), sub: `${HUB.get(l.from).name} → ${HUB.get(l.to).name}`, more: '' })),
    ...D.chokepoints.map((c) => ({ kind: 'choke', id: c.id, label: c.name, sub: '', more: '' })),
    ...D.regions.map((r) => ({ kind: 'region', id: r.id, label: r.name, sub: r.country, more: r.crops.map((c) => COMMODITY[c].label).join(' ') })),
    ...D.drivers.nodes.map((n) => ({ kind: 'driver', id: n.id, label: n.label, sub: 'what moves prices', more: '' })),
  ].map((it) => ({ ...it, hay: norm(`${it.label} ${it.sub} ${it.more} ${KIND_LABEL[it.kind]}`), lab: norm(it.label) }));
}
function searchMatches(text) {
  const n = norm(text);
  if (!n) return [];
  const words = n.split(' ');
  return SEARCH.filter((it) => words.every((w) => it.hay.includes(w)))
    .map((it) => ({ it, score: it.lab.startsWith(n) ? 0 : it.lab.split(' ').some((w) => w.startsWith(words[0])) ? 1 : 2 }))
    .sort((a, b) => a.score - b.score || a.it.label.localeCompare(b.it.label)).slice(0, 8).map((x) => x.it);
}
function initSearch() {
  buildSearch();
  const input = d3.select('#q'), res = d3.select('#q-res');
  let hits = [], cur = -1;
  const close = () => { res.attr('hidden', '').html(''); input.attr('aria-expanded', 'false').attr('aria-activedescendant', null); hits = []; cur = -1; };
  const mark = () => {
    res.selectAll('li').attr('aria-selected', (d, i) => i === cur);
    input.attr('aria-activedescendant', cur >= 0 ? `q-opt-${cur}` : null);
    const li = res.node().querySelectorAll('li')[cur];
    if (li) li.scrollIntoView({ block: 'nearest' });
  };
  const choose = (it) => {
    if (!it) return;
    if (it.kind === 'driver') { selectDriver(it.id, { scroll: true }); input.property('value', ''); close(); return; }
    if (!isShown(it.kind, it.id)) setCommodity('all');
    select(it.kind, it.id, { force: true });
    input.property('value', '');
    close();
  };
  input.on('input', function () {
    hits = searchMatches(this.value); cur = hits.length ? 0 : -1;
    res.html('');
    if (!this.value.trim()) return close();
    res.attr('hidden', null); input.attr('aria-expanded', 'true');
    if (!hits.length) { res.append('li').attr('class', 'none').attr('role', 'option').attr('aria-disabled', 'true').text('No match'); return; }
    res.selectAll('li').data(hits).join('li').attr('role', 'option').attr('id', (d, i) => `q-opt-${i}`)
      .html(() => '<b></b><span></span>')
      .on('mousedown', (e) => e.preventDefault()) // keep focus in the input
      .on('click', (e, d) => choose(d))
      .each(function (d) {
        d3.select(this).select('b').text(d.label);
        d3.select(this).select('span').text(`${KIND_LABEL[d.kind]}${d.sub ? ' · ' + d.sub : ''}`);
      });
    mark();
  });
  input.on('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits.length) return;
      e.preventDefault();
      cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; mark();
    } else if (e.key === 'Enter') { e.preventDefault(); choose(hits[cur]); }
    else if (e.key === 'Escape') { input.property('value', ''); close(); }
  });
  input.on('blur', () => setTimeout(close, 120));
}

// ------------------------------------------------------------------ who exports, who imports
// Section 2: USDA PSD top exporters/importers per crop (year toggle) and FAOSTAT fertiliser exporters.
// Both files are written by scripts/agri/ (npm run agri:fetch); a missing file leaves that card saying so.
const FAO_FLAG = { A: 'official value', E: 'estimated value', I: 'imputed by a receiving agency', L: 'missing value', P: 'provisional value', X: 'from international organisations' };
const faoFlagText = (f) => `FAOSTAT flag ${f}: ${FAO_FLAG[f] ?? 'see FAOSTAT flag list'}`;
const SHOWN = 8;
const FERT_PRODUCTS = { urea: 'Urea', ammonia: 'Ammonia', potash: 'Potash (MOP)', dap: 'DAP' };
const who = { psd: null, fert: null, year: null, product: 'urea' };

function chartBlock(card, id, title) {
  const ch = card.append('div').attr('class', 'chart').attr('id', `ch-${id}`);
  if (title) ch.append('h4').text(title);
  ch.append('div').attr('id', `bars-${id}`);
  return ch;
}
function chartFoot(id, asOf, source, licence) {
  const f = d3.select(`#ch-${id}`).selectAll('.foot').data([0]).join('div').attr('class', 'foot');
  f.html(`<span class="asof">${asOf ? `as of ${esc(asOf)}` : 'no data yet'}</span> · ${linkify(source)} · ${esc(licence)}`);
}
function noData(id, why) { d3.select(`#bars-${id}`).html('').append('div').attr('class', 'nodata').text(why); }

function renderWho() {
  const wrap = d3.select('#who-charts');
  if (wrap.select('.card').empty()) {
    ['soy', 'corn', 'wheat'].forEach((c) => {
      const card = wrap.append('div').attr('class', 'card').attr('id', `card-${c}`);
      card.append('h3').text(`${COMMODITY[c].label}: top exporters and importers`);
      card.append('div').attr('class', 'cap').attr('id', `cap-${c}`);
      chartBlock(card, `${c}-exp`, 'Exporters'); chartBlock(card, `${c}-imp`, 'Importers');
    });
    const fc = wrap.append('div').attr('class', 'card').attr('id', 'card-fert');
    fc.append('h3').text('Fertiliser: top exporters, 2024');
    fc.append('div').attr('class', 'cap').text('Country totals in million tonnes of product (FAOSTAT has no partner matrix for fertilisers).');
    fc.append('div').attr('class', 'seg').attr('id', 'fert-product').attr('role', 'group').attr('aria-label', 'Fertiliser product');
    chartBlock(fc, 'fert-exp', null);
    fc.append('ul').attr('class', 'shares').attr('id', 'fert-shares');
  }
  const psd = who.psd, fert = who.fert;
  // crops
  d3.select('#my').selectAll('button').data(psd?.years ?? []).join('button').attr('type', 'button')
    .attr('data-y', (y) => y).text((y) => y).on('click', function () { who.year = this.dataset.y; renderWho(); });
  pressed('#my button', 'y', who.year);
  ['soy', 'corn', 'wheat'].forEach((c) => {
    const data = psd?.crops?.[c];
    if (!data) { ['exp', 'imp'].forEach((k) => { noData(`${c}-${k}`, 'No data: data/agri/psd.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(`${c}-${k}`, null, 'USDA FAS PSD', ''); }); return; }
    const y = who.year, color = COMMODITY[c].c;
    d3.select(`#cap-${c}`).text(`Million tonnes, marketing year ${y}. World exports (sum of all countries) ${y}: ${fmtMt(data.world.exports[y])} Mt.`);
    const tables = [];
    for (const [side, key, worldKey] of [['exp', 'exporters', 'exports'], ['imp', 'importers', 'imports']]) {
      const worldMt = data.world[worldKey][y];
      const rows = [...data[key]].sort((a, b) => b.mt[y] - a.mt[y]).slice(0, SHOWN).filter((r) => r.mt[y] > 0).map((r) => ({ name: r.name, v: r.mt[y] }));
      const share = (v) => `${d3.format('.0%')(v / worldMt)} of world ${worldKey}`;
      hbars(`#bars-${c}-${side}`, rows, { color, valueText: (r) => `${fmtMt(r.v)} Mt`, tipText: (r) => `<b>${esc(r.name)}</b><br>${fmtMt(r.v)} Mt ${worldKey}, ${y}<br>${share(r.v)}` });
      chartFoot(`${c}-${side}`, psd.asOf, `USDA FAS PSD, ${psd.release} release: ${psd.source}`, psd.licence);
      tables.push({ caption: key === 'exporters' ? 'Exporters' : 'Importers', cols: ['Country', ...psd.years.map((yr) => `${yr} (Mt)`), `Share of world, ${y}`],
        rows: [...data[key]].sort((a, b) => b.mt[y] - a.mt[y]).map((r) => [r.name, ...psd.years.map((yr) => fmtMt(r.mt[yr])), d3.format('.1%')(r.mt[y] / worldMt)]) });
    }
    tableView(`#ch-${c}-exp`, tables);
  });
  // fertiliser
  d3.select('#fert-product').selectAll('button').data(fert ? Object.keys(FERT_PRODUCTS) : []).join('button').attr('type', 'button')
    .attr('data-p', (p) => p).text((p) => FERT_PRODUCTS[p]).on('click', function () { who.product = this.dataset.p; renderWho(); });
  pressed('#fert-product button', 'p', who.product);
  const f = fert?.products?.[who.product];
  if (!f) { noData('fert-exp', 'No data: data/agri/fert.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot('fert-exp', null, 'FAOSTAT Fertilizers by Product', ''); return; }
  const rows = f.exporters.slice(0, SHOWN).map((r) => ({ name: r.name, v: r.mt, flag: r.flag }));
  hbars('#bars-fert-exp', rows, {
    color: COMMODITY.fert.c, labelWidth: 150,
    valueText: (r) => `${fmtMt(r.v)} Mt${r.flag === 'X' ? ' †' : ''}`,
    tipText: (r) => `<b>${esc(r.name)}</b><br>${fmtMt(r.v)} Mt ${FERT_PRODUCTS[who.product].toLowerCase()} exports, ${fert.year}<br>${d3.format('.0%')(r.v / f.world)} of world exports<br>${faoFlagText(r.flag)}`,
  });
  const note = d3.select('#ch-fert-exp').selectAll('.flagnote').data(rows.some((r) => r.flag === 'X') ? [0] : []).join('div').attr('class', 'flagnote');
  note.text(`† ${faoFlagText('X')}.`);
  chartFoot('fert-exp', fert.asOf, `FAOSTAT Fertilizers by Product, ${fert.year}: ${fert.source}`, fert.licence);
  d3.select('#ch-fert-exp .foot').raise();
  d3.select('#fert-shares').selectAll('li').data(fert.shares).join('li').html((s) => `<b>${esc(s.label)}.</b> ${esc(s.text)} <span class="src">${linkify(s.source)}</span>`);
  tableView('#ch-fert-exp', Object.entries(FERT_PRODUCTS).map(([p, label]) => ({
    caption: `${label}, exporters ${fert.year} (world ${fmtMt(fert.products[p].world)} Mt)`, cols: ['Country', 'Mt', 'FAOSTAT flag'],
    rows: fert.products[p].exporters.map((r) => [r.name, fmtMt(r.mt), `${r.flag}: ${FAO_FLAG[r.flag] ?? r.flag}`]),
  })));
}

// ------------------------------------------------------------------ prices and affordability
// Section 3: World Bank Pink Sheet monthly prices (data/agri/prices.json, written by scripts/agri/prices.mjs)
// in three groups since 2020-01 with the 2026 events marked, and urea ÷ maize since 2000-01.
const prices = { data: null };
let priceTimer = null;
const PRICE_FROM = '2020-01';
const PRICE_GROUPS = {
  grains: { title: 'Grains', cap: 'US export prices, US$ per tonne, monthly.', ids: ['maize', 'wheat_srw', 'wheat_hrw'], colors: ['#86ebe3', '#cfa6ff', '#8b6bc4'] },
  oilseeds: { title: 'Oilseeds and products', cap: 'Soybeans, soybean oil and soybean meal, US$ per tonne, monthly.', ids: ['soybeans', 'soy_oil', 'soy_meal'], colors: ['#2f7fe0', '#8fc1f0', '#1f56a0'] },
  fertiliser: { title: 'Fertiliser', cap: 'Urea (Middle East), DAP (US Gulf) and potash (Brazil), US$ per tonne, monthly.', ids: ['urea', 'dap', 'kcl'], colors: ['#c8459a', '#f0a3d3', '#8e2e6c'] },
};
const DASHES = [null, '6 3', '2 3'];
// events from agri.json (matched by slug id; the date and wording stay in one place) with a short chart label
const PRICE_EVENTS = [['strait-of-hormuz-closes', 'Hormuz closes'], ['qafco-urea-complex-at-mesaieed-shuts', 'QAFCO shuts'], ['panama-cuts-the-neopanamax-draft', 'Panama draft cut']];
const fmtUsd = d3.format(',.0f'), fmtMonth = d3.utcFormat('%b %Y');
const priceSource = (P) => `World Bank Commodity Markets, Pink Sheet monthly prices (nominal US$): ${P.source}`;

// vertical annotation lines. marks: [{date: Date, label, tip, dotted?, row}], label baselines stack in rows.
function addMarks(s, x, m, h, marks) {
  marks.forEach((mk) => {
    const px = x(mk.date), ty = 11 + mk.row * 12;
    const g = s.append('g').attr('class', 'mark-g').attr('data-mark', mk.label);
    g.append('line').attr('x1', px).attr('x2', px).attr('y1', ty + 3).attr('y2', h - m.b)
      .attr('stroke', mk.dotted ? C.soft : C.choke).attr('stroke-width', 1).attr('stroke-dasharray', mk.dotted ? '1 3' : '4 3').attr('opacity', 0.9);
    g.append('text').attr('class', 'mark').attr('x', px - 3).attr('y', ty).attr('text-anchor', 'end').text(mk.label);
  });
}
function eventMarks(only) {
  return PRICE_EVENTS.filter(([, l]) => !only || only.includes(l)).map(([id, label], row) => {
    const ev = D.events.find((e) => e.id === id);
    return ev ? { date: parseDay(ev.date), label, tip: ev.title, row } : null;
  }).filter(Boolean);
}
// hover: nearest month under the pointer → tooltip with rows [{name, color, v}]
function hoverLayer(s, x, m, w, h, months, rowsAt, head = (mo) => fmtMonth(mo.date)) {
  const line = s.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', C.ink).attr('stroke-width', 1).attr('opacity', 0).attr('pointer-events', 'none');
  s.append('rect').attr('class', 'hit').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b).attr('fill', 'transparent')
    .on('mousemove', (e) => {
      const t = x.invert(d3.pointer(e)[0]);
      const i = d3.bisector((d) => d.date).center(months, t), mo = months[i];
      line.attr('x1', x(mo.date)).attr('x2', x(mo.date)).attr('opacity', 0.5);
      showTip(e, `<b>${head(mo)}</b><br>${rowsAt(mo).join('<br>')}`);
    })
    .on('mouseleave', () => { line.attr('opacity', 0); hideTip(); });
}
function legend(id, items) {
  const lg = d3.select(`#ch-${id}`).selectAll('.legend').data([0]).join('div').attr('class', 'legend');
  lg.lower();
  lg.selectAll('span').data(items).join('span').html((d) => (d.box // a bar segment: a filled square
    ? `<svg width="12" height="10" aria-hidden="true"><rect width="12" height="10" rx="2" fill="${d.color}"/></svg>`
    : `<svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" stroke="${d.color}" stroke-width="2.5"${d.dash ? ` stroke-dasharray="${d.dash}"` : ''}/></svg>`) + esc(d.label));
  d3.select(`#ch-${id} h4`).lower();
}
function priceNotes(id, breaks) {
  d3.select(`#ch-${id}`).selectAll('.flagnote').data(breaks).join('div').attr('class', 'flagnote').text((b) => `† Basis change, ${fmtMonth(parseMonth(b.month))}: ${b.text}`);
  d3.select(`#ch-${id} .foot`)?.raise();
}

function priceChart(group) {
  const g = PRICE_GROUPS[group], P = prices.data, id = `price-${group}`;
  const ser = g.ids.map((sid, i) => ({ sid, s: P.series[sid], color: g.colors[i], dash: DASHES[i] }));
  const from = parseMonth(PRICE_FROM), to = parseMonth(P.latest);
  const pts = ser.map((o) => new Map(o.s.points.filter((p) => p[0] >= PRICE_FROM).map((p) => [p[0], p[1]])));
  const months = [...new Set(pts.flatMap((mp) => [...mp.keys()]))].sort().map((mo) => ({ month: mo, date: parseMonth(mo) }));
  const yMax = d3.max(pts.flatMap((mp) => [...mp.values()]));
  const { s, x, y, w, h, m } = timeFrame(`#bars-${id}`, [from, to], [0, yMax * 1.05], 'US$/t', fmtUsd, { top: 62, left: 42 });
  s.attr('role', 'img').attr('aria-label', `${g.title}: monthly prices in US dollars per tonne, ${PRICE_FROM} to ${P.latest}. The same numbers are in the table below.`);
  // every break gets a note; one at or before the first month shown has no mark to draw (it is the left edge)
  const breaks = [...new Map(ser.filter((o) => o.s.break).map((o) => [o.s.break.month, o.s.break])).values()];
  const marks = [...eventMarks(), ...breaks.filter((b) => b.month > PRICE_FROM).map((b) => ({ date: parseMonth(b.month), label: 'basis change †', dotted: true, row: 3 }))];
  addMarks(s, x, m, h, marks);
  ser.forEach((o, i) => {
    const mp = pts[i], data = months.filter((d) => mp.has(d.month));
    s.append('path').attr('class', `line line-${o.sid}`).attr('data-points', data.length).attr('fill', 'none').attr('stroke', o.color).attr('stroke-width', 2).attr('stroke-linejoin', 'round')
      .attr('stroke-dasharray', o.dash).attr('d', d3.line().x((d) => x(d.date)).y((d) => y(mp.get(d.month)))(data));
  });
  hoverLayer(s, x, m, w, h, months, (mo) => ser.map((o, i) => `<span style="color:${o.color}">●</span> ${esc(o.s.label)}: <b>${pts[i].has(mo.month) ? `$${fmtUsd(pts[i].get(mo.month))}` : 'n/a'}</b>`));
  legend(id, ser.map((o) => ({ label: o.s.label, color: o.color, dash: o.dash })));
  priceNotes(id, breaks);
  chartFoot(id, P.asOf, priceSource(P), P.licence);
  d3.select(`#ch-${id} .foot`).raise();
  tableView(`#ch-${id}`, [{ caption: `${g.title}, US$ per tonne, nominal (latest month first)`, cols: ['Month', ...ser.map((o) => o.s.label)],
    rows: [...months].reverse().map((mo) => [mo.month, ...pts.map((mp) => (mp.has(mo.month) ? fmtUsd(mp.get(mo.month)) : null))]) }]);
}

function affordChart() {
  const P = prices.data, id = 'afford';
  const maize = new Map(P.series.maize.points), urea = P.series.urea.points;
  const rows = urea.filter((p) => maize.has(p[0])).map((p) => ({ month: p[0], date: parseMonth(p[0]), urea: p[1], maize: maize.get(p[0]), r: p[1] / maize.get(p[0]) }));
  const med = d3.median(rows, (d) => d.r), last = rows.at(-1);
  d3.select('#cap-afford').text(`Tonnes of maize that buy one tonne of urea (urea price ÷ maize price, both US$ per tonne). Higher means fertiliser is dearer relative to grain. ${fmtMonth(last.date)}: ${last.r.toFixed(2)}; median since ${rows[0].month}: ${med.toFixed(2)}.`);
  const { s, x, y, w, h, m } = timeFrame(`#bars-${id}`, [rows[0].date, last.date], [0, d3.max(rows, (d) => d.r) * 1.05], 't maize', d3.format('.1f'), { top: 40, left: 42 });
  s.attr('role', 'img').attr('aria-label', `Tonnes of maize per tonne of urea, monthly, ${rows[0].month} to ${last.month}. Median ${med.toFixed(2)}, latest ${last.r.toFixed(2)}. The same numbers are in the table below.`);
  const brk = P.series.urea.break, hormuz = D.events.find((e) => e.id === PRICE_EVENTS[0][0]);
  addMarks(s, x, m, h, [...(brk ? [{ date: parseMonth(brk.month), label: 'urea basis change †', dotted: true, row: 1 }] : []), ...(hormuz ? [{ date: parseDay(hormuz.date), label: PRICE_EVENTS[0][1], row: 0 }] : [])]);
  s.append('line').attr('class', 'median').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(med)).attr('y2', y(med)).attr('stroke', C.soft).attr('stroke-width', 1).attr('stroke-dasharray', '5 4');
  { // put the label where the line is farthest from the median, on the side away from it
    const lw = 84, ym = y(med), slots = d3.range(m.l + 4, w - m.r - lw, 12).map((x0) => {
      const near = rows.filter((d) => x(d.date) >= x0 - 4 && x(d.date) <= x0 + lw + 4).map((d) => y(d.r) - ym);
      return { x0, gap: near.length ? d3.min(near, Math.abs) : 1e3, below: near.length ? d3.mean(near) < 0 : false };
    });
    const best = slots.reduce((a, b) => (b.gap > a.gap ? b : a), slots[0] || { x0: m.l + 4, below: false });
    s.append('text').attr('class', 'mark').attr('x', best.x0).attr('y', best.below ? ym + 12 : ym - 4).style('stroke', 'var(--panel)').style('stroke-width', '3.5px').style('paint-order', 'stroke').attr('stroke-linejoin', 'round').text(`median ${med.toFixed(2)}`);
  }
  s.append('path').attr('class', 'line line-afford').attr('data-points', rows.length).attr('fill', 'none').attr('stroke', COMMODITY.fert.c).attr('stroke-width', 2).attr('stroke-linejoin', 'round')
    .attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d.r))(rows));
  hoverLayer(s, x, m, w, h, rows, (d) => [`<b>${d.r.toFixed(2)}</b> t maize per t urea`, `urea $${fmtUsd(d.urea)} ÷ maize $${d.maize.toFixed(1)}`]);
  priceNotes(id, brk ? [brk] : []);
  chartFoot(id, P.asOf, priceSource(P), P.licence);
  d3.select(`#ch-${id} .foot`).raise();
  tableView(`#ch-${id}`, [{ caption: `Urea ÷ maize, ${rows[0].month} to ${last.month} (median ${med.toFixed(2)}; latest month first)`, cols: ['Month', 'Urea (US$/t)', 'Maize (US$/t)', 't maize per t urea'],
    rows: [...rows].reverse().map((d) => [d.month, fmtUsd(d.urea), d.maize.toFixed(1), d.r.toFixed(2)]) }]);
}

function renderPrices() {
  const wrap = d3.select('#price-charts');
  if (wrap.select('.card').empty()) {
    for (const [group, g] of Object.entries(PRICE_GROUPS)) {
      const card = wrap.append('div').attr('class', 'card').attr('id', `card-price-${group}`);
      card.append('h3').text(g.title);
      card.append('div').attr('class', 'cap').text(g.cap);
      chartBlock(card, `price-${group}`, null);
    }
    const ac = wrap.append('div').attr('class', 'card').attr('id', 'card-afford');
    ac.append('h3').text('Fertiliser affordability: urea against maize');
    ac.append('div').attr('class', 'cap').attr('id', 'cap-afford');
    chartBlock(ac, 'afford', null);
  }
  const ids = [...Object.keys(PRICE_GROUPS).map((g) => `price-${g}`), 'afford'];
  if (!prices.data) {
    ids.forEach((id) => { noData(id, 'No data: data/agri/prices.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(id, null, 'World Bank Pink Sheet', ''); });
    d3.select('#cap-afford').text('Tonnes of maize that buy one tonne of urea.');
    return;
  }
  Object.keys(PRICE_GROUPS).forEach(priceChart);
  affordChart();
}

// ------------------------------------------------------------------ ocean freight
// Section 4: monthly US Gulf and PNW → Japan ocean rates since 2015 and their spread (data/agri/freight.json,
// written by scripts/agri/freight.mjs), plus the latest GTR weekly fixtures table (hand-entered from the PDF).
const freight = { data: null };
const FREIGHT_FROM = '2015-01';
const FREIGHT_LINES = [{ id: 'gulf_japan', label: 'US Gulf → Japan', color: '#86ebe3', dash: null }, { id: 'pnw_japan', label: 'PNW → Japan', color: '#cfa6ff', dash: '6 3' }];
const freightSource = (F) => `USDA AMS Grain Transportation Report, ocean freight rates, dataset ehs5-yac3 (rates by O'Neil Commodity Consulting / World Perspectives, Inc.): ${F.source}`;

function freightRows() {
  const F = freight.data, pnw = new Map(F.monthly.pnw_japan);
  return F.monthly.gulf_japan.filter((p) => pnw.has(p[0]) && p[0] >= FREIGHT_FROM)
    .map((p) => ({ month: p[0], date: parseMonth(p[0]), gulf: p[1], pnw: pnw.get(p[0]), spread: p[1] - pnw.get(p[0]) }));
}
function freightChart() {
  const F = freight.data, id = 'freight-rates', rows = freightRows(), last = rows.at(-1);
  const { s, x, y, w, h, m } = timeFrame(`#bars-${id}`, [rows[0].date, last.date], [0, d3.max(rows, (d) => Math.max(d.gulf, d.pnw)) * 1.05], 'US$/t', fmtUsd, { top: 50, left: 42 });
  s.attr('role', 'img').attr('aria-label', `Monthly ocean freight rates, US Gulf and Pacific Northwest to Japan, ${rows[0].month} to ${last.month}, US dollars per tonne. The same numbers are in the table below.`);
  addMarks(s, x, m, h, eventMarks(['Hormuz closes', 'Panama draft cut']));
  FREIGHT_LINES.forEach((o) => {
    const k = o.id === 'gulf_japan' ? 'gulf' : 'pnw';
    s.append('path').attr('class', `line line-${o.id}`).attr('data-points', rows.length).attr('fill', 'none').attr('stroke', o.color).attr('stroke-width', 2).attr('stroke-linejoin', 'round')
      .attr('stroke-dasharray', o.dash).attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d[k]))(rows));
  });
  hoverLayer(s, x, m, w, h, rows, (d) => FREIGHT_LINES.map((o) => `<span style="color:${o.color}">●</span> ${o.label}: <b>$${(o.id === 'gulf_japan' ? d.gulf : d.pnw).toFixed(2)}</b>`));
  legend(id, FREIGHT_LINES);
  chartFoot(id, F.asOf, freightSource(F), F.licence);
  tableView(`#ch-${id}`, [{ caption: 'Ocean freight rates to Japan, US$ per tonne (latest month first)', cols: ['Month', 'US Gulf → Japan', 'PNW → Japan'],
    rows: [...rows].reverse().map((d) => [d.month, d.gulf.toFixed(2), d.pnw.toFixed(2)]) }]);
}
function spreadChart() {
  const F = freight.data, id = 'freight-spread', rows = freightRows(), last = rows.at(-1);
  const med = d3.median(rows, (d) => d.spread);
  d3.select('#cap-spread').text(`US Gulf rate minus PNW rate, US$ per tonne. ${fmtMonth(last.date)}: $${last.spread.toFixed(2)}; median since ${rows[0].month}: $${med.toFixed(2)}.`);
  const lo = Math.min(0, d3.min(rows, (d) => d.spread));
  const { s, x, y, w, h, m } = timeFrame(`#bars-${id}`, [rows[0].date, last.date], [lo, d3.max(rows, (d) => d.spread) * 1.05], 'US$/t', fmtUsd, { top: 40, left: 42 });
  s.attr('role', 'img').attr('aria-label', `Spread between the US Gulf and PNW rates to Japan, monthly, ${rows[0].month} to ${last.month}. Median ${med.toFixed(2)}, latest ${last.spread.toFixed(2)} US dollars per tonne. The same numbers are in the table below.`);
  addMarks(s, x, m, h, eventMarks(['Hormuz closes', 'Panama draft cut']));
  s.append('line').attr('class', 'median').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(med)).attr('y2', y(med)).attr('stroke', C.soft).attr('stroke-width', 1).attr('stroke-dasharray', '5 4');
  s.append('text').attr('class', 'mark').attr('x', m.l + 4).attr('y', y(med) - 4).text(`median $${med.toFixed(0)}`);
  s.append('path').attr('class', 'line line-spread').attr('data-points', rows.length).attr('fill', 'none').attr('stroke', '#8fc1f0').attr('stroke-width', 2).attr('stroke-linejoin', 'round')
    .attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d.spread))(rows));
  hoverLayer(s, x, m, w, h, rows, (d) => [`Spread <b>$${d.spread.toFixed(2)}</b>`, `Gulf $${d.gulf.toFixed(2)} − PNW $${d.pnw.toFixed(2)}`]);
  chartFoot(id, F.asOf, freightSource(F), F.licence);
  tableView(`#ch-${id}`, [{ caption: `Gulf minus PNW rate to Japan, US$ per tonne (median ${med.toFixed(2)}; latest month first)`, cols: ['Month', 'Spread'],
    rows: [...rows].reverse().map((d) => [d.month, d.spread.toFixed(2)]) }]);
}
function fixturesTable() {
  const F = freight.data, X = F.fixtures, id = 'fixtures';
  d3.select('#cap-fixtures').html(`${esc(X.table)}, GTR issue of ${esc(X.issue)}. Freight rate in US$ per metric ton, F.O.B. <a href="${esc(X.pdf)}" target="_blank" rel="noopener">GTR PDF</a>.`);
  const cols = ['Route', 'Grain', 'Entry date', 'Loading date', 'Volume (t)', 'US$/t'];
  const wrap = d3.select(`#bars-${id}`).html('').append('div').attr('class', 'fx-wrap');
  const t = wrap.append('table').attr('class', 'fx').attr('id', 'fixtures-table');
  t.append('caption').text('Reported ocean fixtures, in the order the GTR lists them');
  t.append('thead').append('tr').selectAll('th').data(cols).join('th').attr('scope', 'col').attr('class', (d, i) => (i >= 4 ? 'num' : null)).text((d) => d);
  t.append('tbody').selectAll('tr').data(X.rows).join('tr').selectAll('td')
    .data((r) => [r.route, r.grain, r.entry, r.loading, r.tonnes.toLocaleString('en-US'), r.usdPerT.toFixed(2)]).join('td').attr('class', (d, i) => (i >= 4 ? 'num' : null)).text((d) => d);
  chartFoot(id, X.date, X.source, F.licence);
}
function renderFreight() {
  const wrap = d3.select('#freight-charts');
  if (wrap.select('.card').empty()) {
    const c1 = wrap.append('div').attr('class', 'card').attr('id', 'card-freight-rates');
    c1.append('h3').text('Heavy-grain ocean rate to Japan: US Gulf and PNW');
    c1.append('div').attr('class', 'cap').text('US$ per tonne, monthly.');
    chartBlock(c1, 'freight-rates', null);
    const c2 = wrap.append('div').attr('class', 'card').attr('id', 'card-freight-spread');
    c2.append('h3').text('Gulf minus PNW spread');
    c2.append('div').attr('class', 'cap').attr('id', 'cap-spread');
    chartBlock(c2, 'freight-spread', null);
    const c3 = wrap.append('div').attr('class', 'card wide').attr('id', 'card-fixtures');
    c3.append('h3').text('Latest reported fixtures');
    c3.append('div').attr('class', 'cap').attr('id', 'cap-fixtures');
    chartBlock(c3, 'fixtures', null);
  }
  if (!freight.data) {
    ['freight-rates', 'freight-spread', 'fixtures'].forEach((id) => { noData(id, 'No data: data/agri/freight.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(id, null, 'USDA AMS Grain Transportation Report', ''); });
    return;
  }
  freightChart(); spreadChart(); fixturesTable();
}

// ------------------------------------------------------------------ chokepoint traffic, Black Sea Grain Initiative
// Section 5: weekly dry-bulk transits per chokepoint against its own 2023 mean (data/agri/chokepoints.json,
// scripts/agri/portwatch.mjs), and the Black Sea Grain Initiative's monthly and by-commodity tonnes
// (data/agri/bsgi.json, scripts/agri/bsgi.mjs). The same weekly series feeds the sparkline in the chokepoint detail.
const traffic = { data: null, bsgi: null };
const fmt1 = d3.format('.1f'), fmtDay = d3.utcFormat('%-d %b %Y');
const PW_SOURCE = (T) => `International Monetary Fund, PortWatch, Daily Chokepoints Data (dry-bulk ships per day, weekly means computed here from the daily series; complete weeks only), https://portwatch.imf.org/`;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
// complete weeks only: the open last week would read as a collapse
function chokeSeries(id) {
  const c = traffic.data?.chokepoints?.[id];
  return c ? c.weekly.filter((w) => !w[2]).map((w) => ({ week: w[0], date: parseDay(w[0]), v: w[1] })) : null;
}
// 2023 mean of the weeks starting in 2023, and the mean of the latest four complete weeks
function chokeStats(id) {
  const ser = chokeSeries(id);
  if (!ser?.length) return null;
  const y23 = ser.filter((d) => d.week < '2024-01-01');
  if (!y23.length) return null;
  const last4 = ser.slice(-4), base = mean(y23.map((d) => d.v)), now = mean(last4.map((d) => d.v));
  return { ser, base, now, pct: base >= 1 ? Math.round((100 * now) / base) : null, from: last4[0].date, to: last4.at(-1).date };
}
const statsText = (st) => `latest 4 weeks ${fmt1(st.now)} a day against ${fmt1(st.base)} in 2023${st.pct == null ? '' : ` (${st.pct}% of 2023)`}`;
const hormuzDate = () => D.events.find((e) => e.id === 'strait-of-hormuz-closes').date; // from agri.json, not hard-coded

// a bare line (no axes) with its 2023 mean dashed; returns the scales for the caller's hover layer
function miniLine(sel, st, { w, h, event }) {
  const x = d3.scaleUtc().domain([st.ser[0].date, st.ser.at(-1).date]).range([2, w - 2]);
  const y = d3.scaleLinear().domain([0, d3.max(st.ser, (d) => d.v) * 1.08 || 1]).range([h - 2, 4]);
  const s = d3.select(sel).append('svg').attr('width', w).attr('height', h).attr('viewBox', `0 0 ${w} ${h}`);
  s.append('line').attr('class', 'baseline').attr('x1', 2).attr('x2', w - 2).attr('y1', y(st.base)).attr('y2', y(st.base)).attr('stroke', C.soft).attr('stroke-width', 1).attr('stroke-dasharray', '4 3');
  if (event) s.append('line').attr('class', 'event').attr('x1', x(event)).attr('x2', x(event)).attr('y1', 0).attr('y2', h).attr('stroke', C.choke).attr('stroke-width', 1).attr('stroke-dasharray', '1 3');
  s.append('path').attr('class', 'spark-line').attr('data-points', st.ser.length).attr('fill', 'none').attr('stroke', '#86ebe3').attr('stroke-width', 1.6).attr('stroke-linejoin', 'round')
    .attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d.v))(st.ser));
  s.append('circle').attr('cx', x(st.ser.at(-1).date)).attr('cy', y(st.ser.at(-1).v)).attr('r', 2.5).attr('fill', '#86ebe3');
  s.append('rect').attr('class', 'hit').attr('x', 0).attr('y', 0).attr('width', w).attr('height', h).attr('fill', 'transparent')
    .on('mousemove', (e) => {
      const d = st.ser[d3.bisector((q) => q.date).center(st.ser, x.invert(d3.pointer(e)[0]))];
      showTip(e, `<b>Week of ${fmtDay(d.date)}</b><br>${fmt1(d.v)} dry-bulk ships a day<br><span style="color:${C.soft}">2023 mean ${fmt1(st.base)}</span>`);
    }).on('mouseleave', hideTip);
  return s;
}

// chokepoint detail panel: sparkline + the numbers behind it
function chokeSpark(el, id) {
  const box = el.append('div').attr('class', 'spark').attr('id', 'choke-spark');
  const st = chokeStats(id);
  if (!st) { box.append('div').attr('class', 'cap').text(traffic.data ? 'No PortWatch traffic series for this chokepoint (see data/agri/manifest.json and the build log).' : 'No traffic data: data/agri/chokepoints.json is missing or unreadable.'); return; }
  const w = Math.max(200, Math.min(380, (el.node().clientWidth || 300) - 4));
  miniLine(box.node(), st, { w, h: 56, event: id === 'hormuz' ? parseDay(hormuzDate()) : null })
    .attr('role', 'img').attr('aria-label', `Weekly dry-bulk transits a day at ${chokeName(id)}, ${st.ser[0].week} to ${st.ser.at(-1).week}: ${statsText(st)}.`);
  box.append('div').attr('class', 'cap').html(`Dry-bulk ships a day through ${esc(chokeName(id))}, weekly means since ${esc(st.ser[0].week)}: ${esc(statsText(st))}. Dashed line: 2023 mean${id === 'hormuz' ? '; dotted line: 28 Feb 2026' : ''}. <span class="asof">as of ${esc(traffic.data.asOf)}</span> · Source: IMF PortWatch (non-commercial use).`);
}

function chokeMultiples() {
  const T = traffic.data, id = 'choke-traffic';
  const rows = D.chokepoints.map((c) => ({ c, st: chokeStats(c.id) }));
  const have = rows.filter((r) => r.st), missing = rows.filter((r) => !r.st);
  const host = d3.select(`#bars-${id}`).html('').append('div').attr('class', 'mini-grid');
  const w = Math.max(200, Math.floor((host.node().clientWidth || 600) / Math.max(1, Math.floor((host.node().clientWidth || 600) / 244))) - 14);
  have.forEach(({ c, st }) => {
    const m = host.append('div').attr('class', 'mini').attr('data-choke', c.id);
    m.append('h5').text(c.name);
    miniLine(m.node(), st, { w, h: 60, event: parseDay(hormuzDate()) })
      .attr('role', 'img').attr('aria-label', `${c.name}: weekly dry-bulk transits a day since ${st.ser[0].week}; ${statsText(st)}.`);
    m.append('div').attr('class', 'mini-cap').text(statsText(st));
  });
  missing.forEach(({ c }) => host.append('div').attr('class', 'mini nodata').text(`${c.name}: no PortWatch series (flagged in the build log).`));
  d3.select('#cap-choke-traffic').text(`Dry-bulk ships per day, weekly means from the first week of 2023. Dashed line: the chokepoint's own 2023 mean. Dotted amber line: ${fmtDay(parseDay(hormuzDate()))}, when the Strait of Hormuz closed. Each chart has its own vertical scale, from zero.`);
  chartFoot(id, T.asOf, PW_SOURCE(T), T.licence);
  const byWeek = have.map((r) => new Map(r.st.ser.map((d) => [d.week, d.v])));
  tableView(`#ch-${id}`, [{ caption: 'Dry-bulk ships a day, weekly mean, complete weeks (latest week first)', cols: ['Week starting', ...have.map((r) => r.c.name)],
    rows: [...new Set(have.flatMap((r) => r.st.ser.map((d) => d.week)))].sort().reverse().map((wk) => [wk, ...byWeek.map((mp) => (mp.has(wk) ? fmt1(mp.get(wk)) : null))]) }]);
}

const BSGI_GROUPS = [
  { id: 'Corn', label: 'Corn', color: '#86ebe3', of: ['Corn'] },
  { id: 'Wheat', label: 'Wheat', color: '#cfa6ff', of: ['Wheat'] },
  { id: 'Sunflower', label: 'Sunflower oil, meal, seed and pellets', color: '#8fc1f0', of: ['Sunflower oil', 'Sunflower meal', 'Sunflower seed', 'Sunflower pellets'] },
  { id: 'Other', label: 'Everything else', color: '#5d6f82', of: null },
];
const groupOf = (com) => (BSGI_GROUPS.find((g) => g.of?.includes(com)) ?? BSGI_GROUPS.at(-1)).id;
const bsgiSource = (B) => `Black Sea Grain Initiative vessel movements, Joint Coordination Centre, via the Humanitarian Data Exchange dataset page https://data.humdata.org/dataset/black-sea-grain-initiative-vessel-movements (CSV resource: ${B.source})`;
function bsgiMonthly() {
  const B = traffic.bsgi, id = 'bsgi-monthly';
  const months = B.months.map((m) => ({ ...m, date: parseMonth(m.month), g: Object.fromEntries(BSGI_GROUPS.map((g) => [g.id, 0])) }));
  months.forEach((m) => Object.entries(m.byCommodity).forEach(([com, t]) => { m.g[groupOf(com)] += t; }));
  const dom = [d3.utcMonth.offset(months[0].date, 0), d3.utcMonth.offset(months.at(-1).date, 1)];
  const { s, x, y, h, m: mg } = timeFrame(`#bars-${id}`, dom, [0, d3.max(months, (d) => d.t) / 1e6 * 1.05], 'Mt', (d) => d, { top: 30, left: 34 });
  s.attr('role', 'img').attr('aria-label', `Black Sea Grain Initiative departures by month, million tonnes, ${months[0].month} to ${months.at(-1).month}. The same numbers are in the table below.`);
  const bw = Math.max(4, x(d3.utcMonth.offset(months[0].date, 1)) - x(months[0].date) - 4);
  months.forEach((mo) => {
    let acc = 0;
    BSGI_GROUPS.forEach((g) => {
      const v = mo.g[g.id] / 1e6;
      if (!v) return;
      s.append('rect').attr('class', `bsgi-bar bsgi-${g.id}`).attr('data-month', mo.month).attr('x', x(mo.date) + 2).attr('width', bw).attr('y', y(acc + v)).attr('height', y(acc) - y(acc + v)).attr('fill', g.color)
        .on('mousemove', (e) => showTip(e, `<b>${fmtMonth(mo.date)}</b>${mo.month === B.last.slice(0, 7) ? ` (to ${fmtDay(parseDay(B.last))})` : ''}<br><span style="color:${g.color}">●</span> ${esc(g.label)}: <b>${fmt1(mo.g[g.id] / 1e6)} Mt</b><br>Month total: ${fmt1(mo.t / 1e6)} Mt`)).on('mouseleave', hideTip);
      acc += v;
    });
  });
  legend(id, BSGI_GROUPS.map((g) => ({ label: g.label, color: g.color })));
  chartFoot(id, B.last, bsgiSource(B), B.licence);
  tableView(`#ch-${id}`, [{ caption: 'Tonnes leaving by month of departure (million tonnes, by commodity group)', cols: ['Month', ...BSGI_GROUPS.map((g) => g.label), 'Total'],
    rows: months.map((mo) => [mo.month, ...BSGI_GROUPS.map((g) => fmt1(mo.g[g.id] / 1e6)), fmt1(mo.t / 1e6)]) }]);
}
function bsgiCommodities() {
  const B = traffic.bsgi, id = 'bsgi-commodity', SHOWN_N = 6;
  const top = B.byCommodity.slice(0, SHOWN_N), rest = B.byCommodity.slice(SHOWN_N);
  const rows = [...top.map(([name, t]) => ({ name, v: t / 1e6 })), { name: `Other (${rest.length} commodities)`, v: rest.reduce((s, [, t]) => s + t, 0) / 1e6 }];
  hbars(`#bars-${id}`, rows, { color: '#8fc1f0', valueText: (r) => `${r.v.toFixed(2)} Mt`, tipText: (r) => `<b>${esc(r.name)}</b><br>${r.v.toFixed(2)} Mt, ${(100 * r.v * 1e6 / B.total_t).toFixed(1)}% of the total` });
  chartFoot(id, B.last, bsgiSource(B), B.licence);
  tableView(`#ch-${id}`, [{ caption: 'Tonnes by commodity, whole initiative', cols: ['Commodity', 'Tonnes'], rows: B.byCommodity.map(([n, t]) => [n, t.toLocaleString('en-US')]) }]);
}
function renderTraffic() {
  const wrap = d3.select('#traffic-charts');
  if (wrap.select('.card').empty()) {
    const c1 = wrap.append('div').attr('class', 'card wide').attr('id', 'card-choke-traffic');
    c1.append('h3').text('Dry-bulk ships through each chokepoint, against 2023');
    c1.append('div').attr('class', 'cap').attr('id', 'cap-choke-traffic');
    chartBlock(c1, 'choke-traffic', null);
    const c2 = wrap.append('div').attr('class', 'card').attr('id', 'card-bsgi');
    c2.append('h3').text('Black Sea Grain Initiative: tonnes leaving by month');
    c2.append('div').attr('class', 'cap').attr('id', 'cap-bsgi');
    chartBlock(c2, 'bsgi-monthly', null);
    const c3 = wrap.append('div').attr('class', 'card').attr('id', 'card-bsgi-commodity');
    c3.append('h3').text('What the ships carried');
    c3.append('div').attr('class', 'cap').attr('id', 'cap-bsgi-commodity');
    chartBlock(c3, 'bsgi-commodity', null);
  }
  if (traffic.data) chokeMultiples();
  else { noData('choke-traffic', 'No data: data/agri/chokepoints.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot('choke-traffic', null, 'IMF PortWatch', ''); }
  if (traffic.bsgi) {
    const B = traffic.bsgi;
    d3.select('#cap-bsgi').text(`${(B.total_t / 1e6).toFixed(2)} Mt in ${B.voyages.toLocaleString('en-US')} outbound vessel calls (${B.cargoLines.toLocaleString('en-US')} cargo lines), departures ${fmtDay(parseDay(B.first))} to ${fmtDay(parseDay(B.last))}, by month of departure. The last month is a part month.`);
    d3.select('#cap-bsgi-commodity').text(`Million tonnes, whole initiative, ${B.byCommodity.length} commodities.`);
    bsgiMonthly(); bsgiCommodities();
  } else ['bsgi-monthly', 'bsgi-commodity'].forEach((id) => { noData(id, 'No data: data/agri/bsgi.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(id, null, 'Black Sea Grain Initiative, Joint Coordination Centre', ''); });
}

// ------------------------------------------------------------------ rivers
// Section 6: three gauges against their own history (data/agri/rivers.json, scripts/agri/rivers.mjs). Each chart
// draws the latest data year over the p10-p90 band and median of the same day of year in earlier years, and the
// year before in grey. Day of year skips Feb 29 (folded into Feb 28), so a band point sits on the same calendar
// date in every year.
const rivers = { data: null };
const DOY_CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const doyOf = (day) => (day.slice(5) === '02-29' ? 59 : DOY_CUM[Number(day.slice(5, 7)) - 1] + Number(day.slice(8, 10)));
const RIVER_PANELS = [
  { id: 'stlouis_stage', title: 'Mississippi at St. Louis: gage height', yLabel: 'ft', yFmt: (d) => d, show: (v) => `${v.toFixed(1)} ft`,
    what: 'Daily mean gage height in feet (USGS 07010000, parameter 00065, "Gage height"). The gauge zero is local, so negative values are normal in drought.' },
  { id: 'memphis_flow', title: 'Mississippi at Memphis: discharge', left: 68, yLabel: '1,000 ft³/s', yFmt: (d) => d / 1000, show: (v) => `${fmtUsd(v)} ft³/s`,
    what: 'Daily mean discharge in cubic feet per second (USGS 07032000, parameter 00060). USGS publishes no daily stage series at Memphis, so this panel shows flow, not water level.' },
  { id: 'rosario_level', title: 'Paraná at Rosario: river level', yLabel: 'm', yFmt: (d) => d, show: (v) => `${v.toFixed(2)} m`,
    what: 'Daily mean of the hydrometric height readings in metres (INA Alerta series 34, Paraná at Rosario).',
    licenceNote: 'INA publishes no licence or terms statement for these data (checked 9 December 2026); they are shown as cited data of the Instituto Nacional del Agua (INA), Argentina.' },
];
const riverSource = (g, p) => `${p.id === 'rosario_level' ? 'Instituto Nacional del Agua (INA), Argentina, Sistema de Alerta Hidrológico, series 34' : 'US Geological Survey, National Water Information System'}: ${g.source}`;
// calendar date of a non-leap day of year in `year` (doy 60 onward moves one day in a leap year)
function riverDate(year, doy) {
  const leap = new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1;
  return d3.utcDay.offset(new Date(Date.UTC(year, 0, 1)), doy - 1 + (leap && doy >= 60 ? 1 : 0));
}
function riverChart(p, g) {
  const id = `river-${p.id}`, year = g.year, first = new Date(Date.UTC(year, 0, 1)), end = new Date(Date.UTC(year, 11, 31));
  const prev = g.series.filter((d) => d[0].startsWith(String(year - 1))).map((d) => ({ date: riverDate(year, doyOf(d[0])), day: d[0], v: d[1] }));
  const cur = g.series.filter((d) => d[0].startsWith(String(year))).map((d) => ({ date: parseDay(d[0]), day: d[0], v: d[1] }));
  const band = g.band.map(([k, lo, md, hi]) => ({ date: riverDate(year, k), lo, md, hi }));
  const all = [...cur.map((d) => d.v), ...prev.map((d) => d.v), ...band.flatMap((b) => [b.lo, b.hi])];
  const { s, x, y, w, h, m } = timeFrame(`#bars-${id}`, [first, end], [d3.min(all), d3.max(all) * 1.04], p.yLabel, p.yFmt, { top: 40, left: p.left ?? 46 });
  const last = cur.at(-1);
  s.attr('role', 'img').attr('aria-label', `${p.title}, daily values for ${year}, against the 10th to 90th percentile of the same day in earlier years. Latest ${last.day}: ${p.show(last.v)}. The same numbers are in the table below.`);
  s.append('path').attr('class', 'band').attr('fill', '#8fc1f0').attr('opacity', 0.2).attr('d', d3.area().x((d) => x(d.date)).y0((d) => y(d.lo)).y1((d) => y(d.hi))(band));
  s.append('path').attr('class', 'median').attr('fill', 'none').attr('stroke', C.soft).attr('stroke-width', 1.2).attr('stroke-dasharray', '5 4').attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d.md))(band));
  s.append('path').attr('class', 'line line-prev').attr('data-points', prev.length).attr('fill', 'none').attr('stroke', '#5d6f82').attr('stroke-width', 1.2).attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d.v))(prev));
  s.append('path').attr('class', 'line line-cur').attr('data-points', cur.length).attr('fill', 'none').attr('stroke', '#86ebe3').attr('stroke-width', 2).attr('stroke-linejoin', 'round').attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d.v))(cur));
  s.append('circle').attr('cx', x(last.date)).attr('cy', y(last.v)).attr('r', 3).attr('fill', '#86ebe3');
  s.append('text').attr('class', 'mark').attr('x', Math.min(x(last.date) + 6, w - m.r - 60)).attr('y', y(last.v) - 8).text(p.show(last.v));
  const bandAt = new Map(g.band.map((b) => [b[0], b]));
  const line = s.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', C.ink).attr('stroke-width', 1).attr('opacity', 0).attr('pointer-events', 'none');
  s.append('rect').attr('class', 'hit').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b).attr('fill', 'transparent')
    .on('mousemove', (e) => {
      const d = cur[d3.bisector((q) => q.date).center(cur, x.invert(d3.pointer(e)[0]))], b = bandAt.get(doyOf(d.day));
      line.attr('x1', x(d.date)).attr('x2', x(d.date)).attr('opacity', 0.5);
      showTip(e, `<b>${fmtDay(d.date)}</b><br><span style="color:#86ebe3">●</span> ${p.show(d.v)}${b ? `<br>Same day, earlier years: median ${p.show(b[2])}, 10th to 90th percentile ${p.show(b[1])} to ${p.show(b[3])}` : ''}`);
    })
    .on('mouseleave', () => { line.attr('opacity', 0); hideTip(); });
  legend(id, [{ label: `${year}`, color: '#86ebe3' }, { label: `${year - 1}`, color: '#5d6f82' }, { label: 'Median, earlier years', color: C.soft, dash: '5 4' }, { label: '10th to 90th percentile', color: '#8fc1f0' }]);
  d3.select(`#cap-${id}`).html(`${esc(p.what)} Latest value ${esc(last.day)}: <b>${esc(p.show(last.v))}</b>. Band: ${g.bandYears} years of data from ${g.bandFrom}, excluding ${year}${p.id === 'memphis_flow' ? ' (the daily record has gaps; days with fewer than three years are left out)' : ''}.${p.licenceNote ? ` <b>${esc(p.licenceNote)}</b>` : ''}`);
  chartFoot(id, g.last, riverSource(g, p), g.licence);
  const byDay = new Map(cur.map((d) => [d.day, d.v]));
  tableView(`#ch-${id}`, [{ caption: `${p.title}, ${year}, with the median and 10th to 90th percentile of the same day in earlier years (latest day first)`, cols: ['Date', `Value (${g.unit})`, 'Median', 'p10', 'p90'],
    rows: [...byDay].reverse().map(([day, v]) => { const b = bandAt.get(doyOf(day)); return [day, v, b?.[2] ?? null, b?.[1] ?? null, b?.[3] ?? null]; }) }]);
}
function renderRivers() {
  const wrap = d3.select('#rivers-charts');
  if (wrap.select('.card').empty()) {
    RIVER_PANELS.forEach((p) => {
      const c = wrap.append('div').attr('class', 'card').attr('id', `card-river-${p.id}`);
      c.append('h3').text(p.title);
      c.append('div').attr('class', 'cap').attr('id', `cap-river-${p.id}`);
      chartBlock(c, `river-${p.id}`, null);
    });
  }
  RIVER_PANELS.forEach((p) => {
    const g = rivers.data?.gauges?.[p.id];
    if (!g) { noData(`river-${p.id}`, 'No data: data/agri/rivers.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(`river-${p.id}`, null, p.id === 'rosario_level' ? 'INA Argentina' : 'USGS National Water Information System', ''); return; }
    riverChart(p, g);
  });
}

// ------------------------------------------------------------------ crop health (section 7)
// Fifteen VHI small multiples (data/agri/vhi.json) and the US Drought Monitor for six Corn Belt states
// (data/agri/usdm.json). Both charts carry their own as-of date and the source's licence or credit.
const USDM_NAMES = { 17: 'Illinois', 18: 'Indiana', 19: 'Iowa', 20: 'Kansas', 27: 'Minnesota', 31: 'Nebraska' };
const USDM_SOURCE = 'US Drought Monitor, National Drought Mitigation Center, University of Nebraska-Lincoln: https://droughtmonitor.unl.edu (data service https://usdmdataservices.unl.edu)';
const USDM_CREDIT = 'The U.S. Drought Monitor is jointly produced by the National Drought Mitigation Center at the University of Nebraska-Lincoln, the U.S. Department of Agriculture, the National Oceanic and Atmospheric Administration and NASA. Data courtesy of NDMC, via https://droughtmonitor.unl.edu.';
function vhiGrid() {
  const id = 'vhi-grid', V = VHI.data;
  if (!V) { noData(id, 'No data: data/agri/vhi.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(id, null, 'NOAA STAR Vegetation Health', ''); return; }
  const host = d3.select(`#bars-${id}`).html('').append('div').attr('class', 'mini-grid');
  const avail = host.node().clientWidth || 600, w = Math.max(200, Math.floor(avail / Math.max(1, Math.floor(avail / 244))) - 14);
  const have = [];
  D.regions.forEach((r) => {
    const st = regionStat(r.id), m = host.append('div').attr('class', 'mini').attr('data-region', r.id);
    m.append('h5').text(`${r.name}, ${r.country}`);
    if (!st) { m.append('div').attr('class', 'nodata').text('no VHI series (flagged in the build log)'); return; }
    have.push({ r, st });
    vhiChart(m.node(), r.id, { w, h: 64, axes: false }).attr('role', 'img').attr('aria-label', `${r.name}: weekly VHI ${st.year} against the ${V.normalYears} mean; latest ${st.wk} ${st.v.toFixed(1)}${st.delta == null ? '' : `, ${signed(st.delta)} against normal`}.`);
    m.append('div').attr('class', 'mini-cap').html(`${st.wk}: VHI ${st.v.toFixed(1)}${st.delta == null ? '' : `, <b style="color:${vhiColor(st.delta)}">${signed(st.delta)}</b> vs normal`}`);
  });
  d3.select('#cap-vhi-grid').html(`Latest calendar year (white) against the year before (grey) and the mean of the same week ${esc(V.normalYears)} (dashed); each small chart has its own vertical scale. Figures are the latest published week per region (<span class="asof">as of ${esc(V.asOf)}</span>, the newest week's Monday). ${esc(vhiNote)}`);
  chartFoot(id, V.asOf, vhiSourceText(), `${V.licence}`);
  const latest = have.map(({ r, st }) => [r.name, st.wk, st.v.toFixed(2), st.normal?.toFixed(2) ?? null, st.delta == null ? null : signed(st.delta)]);
  const years = [...new Set(have.map((h) => h.st.year))].sort().reverse();
  const byWk = have.map(({ st }) => new Map(st.g.weeks.map((p) => [p[0], p[1]])));
  const wks = [...new Set(have.flatMap(({ st }) => st.g.weeks.filter((p) => p[0].startsWith(String(years[0]))).map((p) => p[0])))].sort().reverse();
  tableView(`#ch-${id}`, [
    { caption: `Latest week per region: VHI, mean of the same week ${V.normalYears}, difference`, cols: ['Region', 'Week', 'VHI', 'Mean', 'Difference'], rows: latest },
    { caption: `Weekly VHI in ${years[0]} (latest week first)`, cols: ['Week', ...have.map(({ r }) => r.name)], rows: wks.map((wk) => [wk, ...byWk.map((mp) => (mp.has(wk) ? mp.get(wk).toFixed(2) : null))]) },
  ]);
}
function usdmChart() {
  const id = 'usdm', U = USDM.data;
  if (!U) { noData(id, 'No data: data/agri/usdm.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(id, null, 'US Drought Monitor', ''); return; }
  const states = Object.entries(U.states).map(([f, s]) => ({ f, abbr: s.abbr, name: USDM_NAMES[f] ?? s.abbr, pts: s.weeks.map((p) => ({ date: parseDay(p[0]), day: p[0], v: p[1] })) }));
  const byDay = new Map();
  states.forEach((s) => s.pts.forEach((p) => { const o = byDay.get(p.day) ?? { date: p.date, day: p.day, vals: {} }; o.vals[s.abbr] = p.v; byDay.set(p.day, o); }));
  const mean = [...byDay.values()].filter((o) => Object.keys(o.vals).length === states.length).sort((a, b) => a.date - b.date).map((o) => ({ ...o, v: d3.mean(Object.values(o.vals)) }));
  const { s, x, y, w, h, m } = timeFrame(`#bars-${id}`, [mean[0].date, mean.at(-1).date], [0, 100], '%', (d) => d, { top: 34, left: 40 });
  s.attr('role', 'img').attr('aria-label', `Share of six Corn Belt states in drought of category D1 or worse, weekly, ${mean[0].day} to ${mean.at(-1).day}. Latest ${mean.at(-1).day}, mean of the six states ${mean.at(-1).v.toFixed(1)} percent. The same numbers are in the table below.`);
  const line = d3.line().x((d) => x(d.date)).y((d) => y(d.v));
  states.forEach((st) => s.append('path').attr('class', 'usdm-state').attr('data-points', st.pts.length).attr('fill', 'none').attr('stroke', '#7f93a8').attr('stroke-width', 1).attr('opacity', 0.7).attr('d', line(st.pts)));
  s.append('path').attr('class', 'usdm-mean').attr('data-points', mean.length).attr('fill', 'none').attr('stroke', '#e0a458').attr('stroke-width', 2.4).attr('stroke-linejoin', 'round').attr('d', line(mean));
  const last = mean.at(-1);
  s.append('circle').attr('cx', x(last.date)).attr('cy', y(last.v)).attr('r', 3).attr('fill', '#e0a458');
  s.append('text').attr('class', 'mark').attr('x', Math.min(x(last.date) + 6, w - m.r - 40)).attr('y', y(last.v) - 8).text(`${last.v.toFixed(0)}%`);
  const line0 = s.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', C.ink).attr('stroke-width', 1).attr('opacity', 0).attr('pointer-events', 'none');
  s.append('rect').attr('class', 'hit').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b).attr('fill', 'transparent')
    .on('mousemove', (e) => {
      const d = mean[d3.bisector((q) => q.date).center(mean, x.invert(d3.pointer(e)[0]))];
      line0.attr('x1', x(d.date)).attr('x2', x(d.date)).attr('opacity', 0.5);
      showTip(e, `<b>Week of ${fmtDay(d.date)}</b><br><span style="color:#e0a458">●</span> mean of six states ${d.v.toFixed(1)}%<br>` + states.slice().sort((a, b) => (d.vals[b.abbr] ?? 0) - (d.vals[a.abbr] ?? 0)).map((st) => `${esc(st.name)} ${d.vals[st.abbr].toFixed(1)}%`).join('<br>'));
    }).on('mouseleave', () => { line0.attr('opacity', 0); hideTip(); });
  legend(id, [{ label: 'Mean of the six states', color: '#e0a458' }, { label: 'Each state', color: '#7f93a8' }]);
  d3.select('#cap-usdm').html(`Share of each state's area in drought of category D1 (moderate) or worse, weekly (maps dated Tuesday), for ${states.map((st) => esc(st.name)).join(', ')}. The thick line is the simple mean of the six states, not weighted by area or crop. Latest map ${esc(last.day)}: <b>${last.v.toFixed(1)}%</b>. It blends satellite data with expert judgement and covers the United States only. <b>${esc(USDM_CREDIT)}</b>`);
  chartFoot(id, U.asOf, USDM_SOURCE, USDM_CREDIT);
  tableView(`#ch-${id}`, [{ caption: '% of state area in D1 or worse, weekly (latest first)', cols: ['Map date', ...states.map((st) => st.name), 'Mean of six'],
    rows: mean.slice().reverse().map((o) => [o.day, ...states.map((st) => o.vals[st.abbr].toFixed(2)), o.v.toFixed(2)]) }]);
}
function renderCropHealth() {
  const wrap = d3.select('#crophealth-charts');
  if (wrap.select('.card').empty()) {
    const a = wrap.append('div').attr('class', 'card wide').attr('id', 'card-vhi');
    a.append('h3').text('Crop health by growing region: NOAA vegetation health index (VHI)');
    a.append('div').attr('class', 'cap').attr('id', 'cap-vhi-grid');
    chartBlock(a, 'vhi-grid', null);
    const b = wrap.append('div').attr('class', 'card wide').attr('id', 'card-usdm');
    b.append('h3').text('US Corn Belt: share of each state in drought (US Drought Monitor)');
    b.append('div').attr('class', 'cap').attr('id', 'cap-usdm');
    chartBlock(b, 'usdm', null);
  }
  vhiGrid();
  usdmChart();
}

// ------------------------------------------------------------------ ships at anchor (section 8)
// the method sentence comes from the parameters stored in the file, so it cannot drift from what was run
function anchMethod(A) {
  const P = A.method.params, p = Object.values(P).find((q) => q.water !== 'sar') ?? Object.values(P)[0];
  const river = Object.entries(P).filter(([, q]) => q.water === 'sar').map(([id, q]) => `${anchorOf(id)?.name ?? id}: open water taken from the radar image itself, ${q.coast_buffer_m} m off the banks`);
  return `Method: VV radar backscatter smoothed over 5 × 5 pixels of 10 m; a ship is a patch at least ${p.threshold_db} dB brighter than the open water in the image, peaking at least ${p.peak_db} dB brighter, of ${p.min_px} to ${p.max_px} pixels, with its centre inside the anchorage area; land (Natural Earth 10 m land, grown by ${p.coast_buffer_m} m) is left out${river.length ? ` (${river.join('; ')})` : ''}.`;
}
// One small chart per anchorage (data/agri/anchorage.json): ships counted on every Sentinel-1 pass of the window.
function renderAnchorages() {
  const wrap = d3.select('#anchorage-charts'), id = 'anchorage', A = ANCH.data;
  if (wrap.select('.card').empty()) {
    const c = wrap.append('div').attr('class', 'card wide').attr('id', 'card-anchorage');
    c.append('h3').text('Ships at anchor off five grain ports, counted on Sentinel-1 radar images');
    c.append('div').attr('class', 'cap').attr('id', 'cap-anchorage');
    chartBlock(c, id, null);
  }
  if (!A) { noData(id, 'No data: data/agri/anchorage.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(id, null, anchSource(), ''); return; }
  const host = d3.select(`#bars-${id}`).html('').append('div').attr('class', 'mini-grid');
  const avail = host.node().clientWidth || 600, w = Math.max(200, Math.floor(avail / Math.max(1, Math.floor(avail / 244))) - 14);
  const have = [];
  D.anchorages.forEach((a) => {
    const st = anchorStat(a.id);
    const m = host.append('div').attr('class', 'mini').attr('data-anchorage', a.id).attr('role', 'button').attr('tabindex', 0)
      .attr('title', `Open ${a.name} on the globe`).style('cursor', 'pointer').on('click', () => select('anchorage', a.id, { force: true }))
      .on('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select('anchorage', a.id, { force: true }); } });
    m.append('h5').text(a.name);
    if (!st) { m.append('div').attr('class', 'nodata').text('no radar counts (flagged in the build log)'); return; }
    have.push({ a, st });
    anchorChart(m.node(), a.id, { w, h: 64, axes: false }).attr('role', 'img').attr('aria-label', `${a.name}: ships counted on ${st.p.passes.length} Sentinel-1 passes since ${st.p.passes[0].date}; latest ${st.last.date}: ${st.last.count}.`);
    m.append('div').attr('class', 'mini-cap').html(`${esc(st.last.date)}: <b>${st.last.count}</b> ships · ${esc(revisitText(st))}`);
  });
  const gaps = have.map(({ a, st }) => `${a.name} ≈ ${fmtCount(Math.round(st.gap * 2) / 2)}`).join(', ');
  d3.select('#cap-anchorage').html(`Ships counted inside each anchorage area on every Sentinel-1 radar pass of the last ${A.method.windowDays} days; each small chart has its own vertical scale, from zero. Days between passes (median): ${esc(gaps)}. Select a chart to open the port on the globe with the latest radar image. ${esc(ANCH_CAVEAT)} ${esc(anchMethod(A))} <b>${esc(A.credit)}</b>. <span class="asof">as of ${esc(A.asOf)}</span> (newest pass).`);
  chartFoot(id, A.asOf, A.source, `${A.credit}. ${A.licence}`);
  tableView(`#ch-${id}`, [{ caption: 'Ships counted per Sentinel-1 pass (latest first)', cols: ['Anchorage', 'Pass date', 'Ships'],
    rows: have.flatMap(({ a, st }) => st.p.passes.slice().reverse().map((x) => [a.name, x.date, String(x.count)])) }]);
}

// ------------------------------------------------------------------ voyage calculator (section 9) and origin card (section 10)
// Pure maths is in agri-voyage.js (globalThis.AgriVoyage, tested in scripts/agri/voyage.test.mjs). Routes run on the
// sea-lane graph above; closing a passage blocks its CHOKE_NODES. Everything else (rates, tolls, tariffs) is in agri.json.
const { voyageCost, panamaToll, rateFor } = globalThis.AgriVoyage;
const VOY_PASSAGES = ['panama', 'suez', 'redsea', 'turkish', 'hormuz', 'cape'];
const VOY_SIZES = { regular: 'Regular (beam under 91 ft)', super: 'Super (91 to 107 ft)', neopanamax: 'Neopanamax (107 ft and wider)' };
const VOY = { from: 'us-gulf', to: 'china-north', size: 'super', touched: false, open: Object.fromEntries(VOY_PASSAGES.map((k) => [k, true])), inputs: {} };
const ORIGIN = { view: 'freight' };
const gVoyage = svg.insert('g', '.labels').attr('class', 'voyage-route').style('pointer-events', 'none');
const fmtInt = d3.format(',.0f');
const usd = (v) => `$${v.toFixed(2)}`;

function voyDefaults() {
  const d = D.voyage.defaults;
  VOY.inputs = { dwt: d.dwt.value, speedKn: d.speedKn.value, hireUsdDay: d.hireUsdDay.value, bunkerUsdT: d.bunkerUsdT.value, consumptionTDay: d.consumptionTDay.value };
}
function routeBetween(fromHub, toHub, open) {
  const A = HUB.get(fromHub), B = HUB.get(toHub);
  const a = nearestNode(A.lon, A.lat), b = nearestNode(B.lon, B.lat);
  const blocked = new Set(VOY_PASSAGES.filter((k) => !open[k]).flatMap((k) => CHOKE_NODES[k]));
  const r = shortest(a.key, b.key, blocked);
  if (!r) return null;
  const wps = [{ lon: A.lon, lat: A.lat, name: A.name, key: 'src' }, ...r.keys.map((k) => GRAPH.nodes.get(k)), { lon: B.lon, lat: B.lat, name: B.name, key: 'dst' }];
  return { wps, nm: r.nm + a.d + b.d, chokes: chokesOn(r.keys) };
}
const ALL_OPEN = Object.fromEntries(VOY_PASSAGES.map((k) => [k, true]));
function tollFor(route) { return route.chokes.includes('panama') ? panamaToll({ dwt: VOY.inputs.dwt, size: VOY.size, laden: true }, D.voyage.panamaToll) : 0; }
const cargoT = () => VOY.inputs.dwt * D.voyage.defaults.cargoShareOfDwt.value;
function modelCost(route) { return voyageCost({ nm: route.nm, speedKn: VOY.inputs.speedKn, hireUsdDay: VOY.inputs.hireUsdDay, bunkerUsdT: VOY.inputs.bunkerUsdT, consumptionTDay: VOY.inputs.consumptionTDay, cargoT: cargoT(), tollUsd: tollFor(route) }); }
// sourced rates with the all-open router distance attached (rateFor scales by it)
function ratedRoutes() {
  return D.voyage.routeRates.map((r) => ({ ...r, nm: routeBetween(r.from, r.to, ALL_OPEN)?.nm })).filter((r) => r.nm);
}
// benchmark rate for a route: the sourced rate itself when the route is the all-open one, else scaled by distance (≈)
function benchmarkRate(route) {
  const rates = ratedRoutes(), open = routeBetween(VOY.from, VOY.to, ALL_OPEN);
  const base = rateFor(VOY.from, VOY.to, rates, open.nm);
  if (!base) return null;
  if (Math.abs(route.nm - open.nm) < 5) return base;
  return { usdPerT: base.usdPerT * route.nm / open.nm, approx: true, basis: `${base.basis}; scaled by this route's distance (${fmtInt(route.nm)} nm against ${fmtInt(open.nm)} nm all open)` };
}
const viaText = (r) => r.chokes.map(chokeName).join(', ') || 'open ocean';

function renderVoyageInputs() {
  const box = d3.select('#voy-in').html('');
  const hubSel = (label, key, type) => {
    const lab = box.append('label').text(label);
    const s = lab.append('select').attr('data-k', key).on('change', function () { VOY[key] = this.value; VOY.touched = true; renderVoyage(); });
    d3.groups(D.hubs.filter((h) => h.type === type).sort((a, b) => a.country.localeCompare(b.country) || a.name.localeCompare(b.name)), (h) => h.country).forEach(([country, hs]) => {
      const og = s.append('optgroup').attr('label', country);
      hs.forEach((h) => og.append('option').attr('value', h.id).property('selected', h.id === VOY[key]).text(h.name));
    });
  };
  hubSel('Load at (export hub)', 'from', 'export');
  hubSel('Discharge at (import hub)', 'to', 'import');
  const dflt = D.voyage.defaults;
  const num = (label, key, min, max, step, f) => {
    const lab = box.append('label').text(label + ' ');
    const out = lab.append('output').text(f(VOY.inputs[key]));
    box.append('input').attr('type', 'range').attr('data-k', key).attr('aria-label', label).attr('min', min).attr('max', max).attr('step', step).property('value', VOY.inputs[key])
      .on('input', function () { VOY.inputs[key] = +this.value; out.text(f(VOY.inputs[key])); renderVoyage(); });
    const d = dflt[key];
    box.append('div').attr('class', 'why').html(d.assumption ? `Default ${f(d.value)}: assumption, not sourced. ${esc(d.note)}` : `Default ${f(d.value)}: ${linkify(d.source)}`);
  };
  num('Ship size (dwt)', 'dwt', 20000, 200000, 1000, (v) => `${fmtInt(v)} t`);
  const sl = box.append('label').text('Panama size class');
  sl.append('select').attr('data-k', 'size').on('change', function () { VOY.size = this.value; renderVoyage(); })
    .selectAll('option').data(Object.entries(VOY_SIZES)).join('option').attr('value', (d) => d[0]).property('selected', (d) => d[0] === VOY.size).text((d) => d[1]);
  num('Speed (knots)', 'speedKn', 9, 16, 0.5, (v) => `${v} kn`);
  num('Daily hire (US$/day)', 'hireUsdDay', 5000, 40000, 500, (v) => `$${fmtInt(v)}`);
  num('Bunker price (US$/t)', 'bunkerUsdT', 400, 1200, 5, (v) => `$${fmtInt(v)}`);
  num('Fuel burn (t/day)', 'consumptionTDay', 15, 45, 1, (v) => `${v} t`);
  const tg = box.append('div').attr('class', 'toggles');
  tg.append('div').attr('class', 'cap').text('Open passages');
  VOY_PASSAGES.forEach((k) => {
    const l = tg.append('label').attr('class', 'chk');
    l.append('input').attr('type', 'checkbox').attr('data-k', k).property('checked', VOY.open[k])
      .on('change', function () { VOY.open[k] = this.checked; VOY.touched = true; renderVoyage(); });
    l.append('span').text(chokeName(k) + (D.chokepoints.find((c) => c.id === k).status2026 !== 'normal' ? ` (2026: ${D.chokepoints.find((c) => c.id === k).status2026})` : ''));
  });
  const pr = box.append('div').attr('class', 'presets');
  pr.append('button').attr('class', 'btn').attr('type', 'button').attr('id', 'voy-open-all').text('All open').on('click', () => setOpen(ALL_OPEN));
  pr.append('button').attr('class', 'btn').attr('type', 'button').attr('id', 'voy-2026').text('Halted passages closed')
    .attr('title', 'Closes every passage whose 2026 status in the data is halted').on('click', () => setOpen(Object.fromEntries(VOY_PASSAGES.map((k) => [k, D.chokepoints.find((c) => c.id === k).status2026 !== 'halted']))));
  pr.append('button').attr('class', 'btn').attr('type', 'button').attr('id', 'voy-clear').text('Clear route from globe').style('display', 'none').on('click', () => { showVoyage(null); });
}
function setOpen(o) {
  VOY.open = { ...o }; VOY.touched = true;
  d3.selectAll('#voy-in .toggles input').each(function () { this.checked = VOY.open[this.dataset.k]; });
  renderVoyage();
}
function renderVoyage(draw = true) {
  const out = d3.select('#voy-out').html('');
  const best = routeBetween(VOY.from, VOY.to, VOY.open);
  if (!best) {
    out.append('div').attr('class', 'voy-none').html('<b>No open route.</b> Every sea lane between these hubs passes a closed passage. Open another one (for example Panama, the Cape of Good Hope or the Red Sea).');
    showVoyage(null);
    writeHash();
    chainOceanNote();
    return;
  }
  const alts = [{ label: 'Shortest open route', r: best }];
  best.chokes.filter((c) => VOY_PASSAGES.includes(c)).forEach((c) => {
    const r = routeBetween(VOY.from, VOY.to, { ...VOY.open, [c]: false });
    if (r && !alts.some((x) => Math.abs(x.r.nm - r.nm) < 5)) alts.push({ label: `Avoiding ${chokeName(c)}`, r });
  });
  const wrap = out.append('div').attr('class', 'tbl-wrap');
  const tbl = wrap.append('table').attr('class', 'voy');
  tbl.append('thead').append('tr').selectAll('th').data(['Route', 'Distance', 'Days at sea', 'Freight, sourced or ≈ scaled', 'Model cost (your inputs)', 'Panama toll', 'Via']).join('th').attr('scope', 'col').text((d) => d);
  const body = tbl.append('tbody');
  alts.forEach((a, i) => {
    const r = a.r, bm = benchmarkRate(r), mc = modelCost(r), toll = tollFor(r);
    const tr = body.append('tr').attr('class', 'alt').classed('on', draw && i === 0).on('click', function () { body.selectAll('tr').classed('on', false); d3.select(this).classed('on', true); showVoyage(r, true); });
    tr.selectAll('td').data([
      `<b>${esc(a.label)}</b>`, `${fmtInt(r.nm)} nm`, mc.days.toFixed(1),
      bm ? `<span title="${esc(bm.basis)}">${bm.approx ? '≈ ' : ''}${usd(bm.usdPerT)}/t</span>` : 'no sourced rate',
      `≈ ${usd(mc.freightUsdT)}/t`, toll ? `$${fmtInt(toll)} laden (≈ ${usd(toll / cargoT())}/t)` : 'none', esc(viaText(r)),
    ]).join('td').html((d) => d);
  });
  keyable('#voy-out tr.alt');
  const bm = benchmarkRate(best), openAll = routeBetween(VOY.from, VOY.to, ALL_OPEN), P = D.voyage.panamaToll;
  out.append('div').attr('class', 'note').html(
    `<b>Reading it:</b> from ${esc(HUB.get(VOY.from).name)} to ${esc(HUB.get(VOY.to).name)} the shortest open route is ${fmtInt(best.nm)} nm (${(best.nm / (24 * VOY.inputs.speedKn)).toFixed(1)} days at ${VOY.inputs.speedKn} kn)` +
    (openAll && openAll.nm < best.nm - 5 ? `, ${fmtInt(best.nm - openAll.nm)} nm longer than with every passage open` : '') + '. ' +
    (bm ? `Freight: ${bm.approx ? '≈ ' : ''}${usd(bm.usdPerT)}/t (basis: ${esc(bm.basis)}). ` : 'No sourced rate is near enough to scale. ') +
    `Model cost = (hire + fuel × bunker price) × days at sea + toll, per tonne of cargo (${fmtInt(cargoT())} t, ${Math.round(D.voyage.defaults.cargoShareOfDwt.value * 100)}% of deadweight, USDA GTR glossary). It is a laden one-way voyage; a ship's real costs also include port time, waiting and the ballast return, so the benchmark and the model need not agree. ` +
    `<br><span class="muted">Panama toll: ${esc(P.source)} The ballast toll is ${Math.round(P.ballastFactor * 100)}% of the laden toll. The Suez Canal toll is not modelled, which understates the cost of any route through Suez (including the Panama-closed alternative); the Bosporus is not charged here either. Distances run along the globe's illustrative sea lanes.</span>`);
  const rateDate = d3.max(D.voyage.routeRates, (r) => r.date), bunkerDate = D.voyage.defaults.bunkerUsdT.asOf;
  out.append('div').attr('class', 'foot').html(`<span class="asof">as of ${esc(d3.max([rateDate, bunkerDate]))}</span> · newest freight rate entered ${esc(rateDate)} (USDA GTR); bunker price of ${esc(bunkerDate)} (Ship & Bunker via USDA AMS); Panama Canal Authority tariff read ${esc(P.asOf)}; ship size, speed, hire and fuel burn are your inputs.`);
  if (draw) showVoyage(best, false);
  else writeHash();
  chainOceanNote();
}
function showVoyage(r, fly) {
  state.voyageRoute = r;
  gVoyage.selectAll('*').remove();
  if (r) {
    const line = arc(r.wps);
    gVoyage.append('path').attr('fill', 'none').attr('stroke', C.bg).attr('stroke-width', 6).attr('stroke-linecap', 'round').node().__line = line;
    gVoyage.append('path').attr('class', 'voy-line').attr('fill', 'none').attr('stroke', '#ffffff').attr('stroke-width', 2.6).attr('stroke-dasharray', '7,4').attr('stroke-linecap', 'round').node().__line = line;
    if (fly) { const len = d3.geoLength(line); flyTo(d3.geoCentroid(line), len < 0.3 ? 3 : len < 0.8 ? 1.6 : 1); }
  }
  d3.select('#voy-clear').style('display', r ? null : 'none');
  render(); writeHash();
}
function renderVoyageSection() {
  voyDefaults();
  renderVoyageInputs();
  renderVoyage(false);
}

// ---- origin switch card
function originRows() {
  const rates = ratedRoutes(), dst = 'china-north';
  return ['us-gulf', 'us-pnw', 'santos'].map((id) => {
    const open = routeBetween(id, dst, ALL_OPEN), shut = routeBetween(id, dst, { ...ALL_OPEN, panama: false });
    const rate = open ? rateFor(id, dst, rates, open.nm) : null;
    const viaPanama = open?.chokes.includes('panama');
    const raw = D.voyage.routeRates.find((r) => r.from === id && r.to === dst);
    const level = (series) => series.filter((t) => t.from <= D.tariffs.chinaOnUsSoy.at(-1).from).at(-1);
    const tariff = id === 'santos' ? level(D.tariffs.chinaOnBrazilSoy) : level(D.tariffs.chinaOnUsSoy);
    return { id, hub: HUB.get(id), open, shut, rate, raw, viaPanama, tariff, toll: viaPanama ? tollFor(open) : 0 };
  });
}
const ORIGIN_SRC = () => `USDA AMS Grain Transportation Report, Table 20 (rates by Maritime Research, Inc.) ${D.voyage.routeRates[0].source.match(/https?:\S+/)[0]} ; Panama Canal Authority tariff https://pancanal.com/en/maritime-services/en-tolls/ ; tariff sources are linked in the tariff view`;
function originFreight() {
  const rows = originRows(), sp = VOY.inputs.speedKn;
  const wrap = d3.select('#bars-origin-snap').html('').append('div').attr('class', 'tbl-wrap');
  const t = wrap.append('table').attr('class', 'og').attr('id', 'origin-table');
  t.append('caption').text('Latest sourced freight, route, Panama toll and China\'s tariff per origin, all to northern China').style('text-align', 'left').style('color', '#8fa0b0').style('font-size', '11.5px');
  t.append('thead').append('tr').selectAll('th').data(['Origin', 'Freight, US$/t', 'Rate entered', 'Distance', 'Days', 'Panama toll, ≈ US$/t', 'China\'s tariff on soy']).join('th').attr('scope', 'col').text((d) => d);
  const b = t.append('tbody');
  rows.forEach((r) => {
    const days = r.open.nm / (24 * sp);
    b.append('tr').html(
      `<td>${esc(r.hub.name)}</td><td>${r.rate ? `${r.rate.approx ? '≈ ' : ''}${usd(r.rate.usdPerT)}` : 'n/a'}${r.raw?.routeLabel ? `<br><span class="muted">${esc(r.raw.routeLabel)}</span>` : ''}</td>` +
      `<td>${r.raw ? esc(r.raw.date) : '–'}</td><td>${fmtInt(r.open.nm)} nm</td><td>${days.toFixed(1)}</td>` +
      `<td>${r.viaPanama ? `≈ ${usd(r.toll / cargoT())}` : 'not used'}</td><td>${r.tariff.inferred ? `${r.tariff.ratePct}% MFN base rate (inferred: no additional tariff on non-US origin)` : `${r.tariff.ratePct}% (since ${esc(r.tariff.from)})`}</td>`);
  });
  const us = rows[0], cape = routeBetween('us-gulf', 'china-north', { ...ALL_OPEN, panama: false, suez: false, redsea: false });
  const stat = (r) => r.chokes.filter((c) => c !== 'panama').map((c) => `${chokeName(c)}: ${D.chokepoints.find((x) => x.id === c).status2026} in 2026`).join('; ');
  const alt = (r, label) => `${label} +${fmtInt(r.nm - us.open.nm)} nm (+${((r.nm - us.open.nm) / (24 * sp)).toFixed(1)} days)${stat(r) ? ` [${esc(stat(r))}]` : ''}`;
  d3.select('#cap-origin-snap').html(
    `Latest reported fixtures. Freight rates are USDA's reported fixtures (entry dates ${esc(d3.min(D.voyage.routeRates, (r) => r.date))} to ${esc(d3.max(D.voyage.routeRates, (r) => r.date))}; the GTR gives Brazil and the Pacific Northwest only as country-level routes, shown with ≈). Distance and days come from the globe's sea lanes at ${sp} kn. ` +
    (us.viaPanama && us.shut && cape ? `If the Panama Canal were closed the US Gulf run to northern China would be longer either way: ${alt(us.shut, `via ${esc(viaText(us.shut))}`)}, or ${alt(cape, 'round the Cape of Good Hope')}. ` : '') +
    `<b>FOB prices are not compared.</b> Daily FOB soybean quotes for Brazil and the US Gulf come from licensed providers whose terms bar republishing, and no open series with a licence that allows it exists, so this card sets side by side only what separates the two origins on the way to China: freight, the canal toll or the longer voyage, and China's tariff. It is not a delivered-price comparison. The monthly freight series are in section 4.`);
  chartFoot('origin-snap', D.voyage.routeRates.reduce((a, r) => (r.date > a ? r.date : a), ''), ORIGIN_SRC(), 'US federal work (public domain); ACP figures cited, not copied');
  tableView('#ch-origin-snap', [{ caption: 'Origin comparison, northern China', cols: ['Origin', 'Freight US$/t', 'Approximate', 'Rate entered', 'Distance nm', 'Panama toll US$/t', 'Tariff %', 'Tariff since', 'Freight source'],
    rows: rows.map((r) => [r.hub.name, r.rate?.usdPerT.toFixed(2), r.rate?.approx ? 'yes' : 'no', r.raw?.date, fmtInt(r.open.nm), r.viaPanama ? (r.toll / cargoT()).toFixed(2) : '', r.tariff.ratePct, r.tariff.inferred ? 'inferred base rate' : r.tariff.from, r.raw?.source.split(': ')[0]]) }]);
}
function originTariff() {
  const T = D.tariffs, id = 'origin-tariff', end = parseDay(D.lastUpdated);
  const series = [{ id: 'us', label: 'China on US soy', color: COMMODITY.soy.c, dash: null, rows: T.chinaOnUsSoy }, { id: 'br', label: 'China on Brazil soy (3% base rate, inferred)', color: '#f2f2f2', dash: '6 3', rows: T.chinaOnBrazilSoy }];
  const start = parseDay(d3.min(series, (s) => s.rows[0].from));
  const { s, x, y, w, h, m } = timeFrame('#bars-origin-tariff', [start, end], [0, d3.max(series, (q) => d3.max(q.rows, (r) => r.ratePct)) * 1.15], '%', (d) => d);
  s.attr('role', 'img').attr('aria-label', `China's total import tariff on soybeans, US origin against Brazilian origin, from ${series[0].rows[0].from}. The same numbers are in the table below.`);
  const placed = [];
  series.forEach((q) => {
    const pts = q.rows.map((r) => ({ date: parseDay(r.from), v: r.ratePct }));
    pts.push({ date: end, v: pts.at(-1).v });
    s.append('path').attr('class', `line line-${q.id}`).attr('fill', 'none').attr('stroke', q.color).attr('stroke-width', 2.2).attr('stroke-dasharray', q.dash)
      .attr('d', d3.line().curve(d3.curveStepAfter).x((d) => x(d.date)).y((d) => y(d.v))(pts));
    q.rows.forEach((r) => {
      const px = x(parseDay(r.from)), py = y(r.ratePct);
      s.append('circle').attr('cx', px).attr('cy', py).attr('r', 3.2).attr('fill', q.color);
      // label beside the dot: the first spot that stays inside the plot and clear of the labels already placed
      // (the 3% Brazil label sits in the 12 px between its line and the 13% US line, so it tries the tight offset first)
      const t = s.append('text').attr('class', 'mark').text(`${r.ratePct}%`);
      const spots = (q.id === 'br' ? [[6, -3, 'start']] : []).concat([[6, -6, 'start'], [6, 13, 'start'], [-6, -6, 'end'], [-6, 13, 'end']]);
      for (const [dx, dy, anchor] of spots) {
        t.attr('x', px + dx).attr('y', py + dy).attr('text-anchor', anchor);
        const b = t.node().getBBox();
        const inside = b.x >= m.l + 2 && b.x + b.width <= w - 2 && b.y >= 0 && b.y + b.height <= h - m.b;
        if (inside && !placed.some((o) => b.x < o.x + o.width && o.x < b.x + b.width && b.y < o.y + o.height && o.y < b.y + b.height)) break;
      }
      placed.push(t.node().getBBox());
    });
  });
  legend(id, series.map((q) => ({ label: q.label, color: q.color, dash: q.dash })));
  d3.select('#cap-origin-tariff').html(`Step series: each dot is a sourced level and holds until the next. ${esc(T.note)}`);
  const rows = [...T.chinaOnUsSoy.map((r) => ['US', r]), ...T.chinaOnBrazilSoy.map((r) => ['Brazil', r])];
  const tw = d3.select('#bars-origin-tariff').append('div').attr('class', 'tbl-wrap');
  const tb = tw.append('table').attr('class', 'og').attr('id', 'tariff-table');
  // the long source strings sit in a numbered list under the table; the table keeps a short [n] mark, so its columns stay readable on a phone
  tb.append('thead').append('tr').selectAll('th').data(['Origin', 'From', 'Total tariff', 'Additional', 'Source']).join('th').attr('scope', 'col').text((d) => d);
  tb.append('tbody').selectAll('tr').data(rows).join('tr').html(([o, r], i) => `<td>${o}</td><td>${r.inferred ? 'throughout (inferred)' : esc(r.from)}</td><td>${r.ratePct}%</td><td>${r.additionalPct ?? '–'}%</td><td>[${i + 1}]</td>`);
  tw.append('ol').attr('class', 'tsrc').attr('id', 'tariff-sources').selectAll('li').data(rows).join('li').html(([o, r]) => `<b>${o}${r.inferred ? '' : ', from ' + esc(r.from)}:</b> ${linkify(r.source)}`);
  tableView('#ch-origin-tariff', [{ caption: 'China\'s tariff on soybeans, sourced levels', cols: ['Origin', 'From', 'Total tariff %', 'Additional %'], rows: rows.map(([o, r]) => [o, r.from, r.ratePct, r.additionalPct ?? '']) }]);
}
function renderOrigin() {
  const wrap = d3.select('#origin-charts');
  if (wrap.select('.card').empty()) {
    const c = wrap.append('div').attr('class', 'card wide').attr('id', 'card-origin').style('grid-column', '1 / -1');
    c.append('h3').text('What separates the two origins on the way to China');
    const seg = c.append('div').attr('class', 'seg').attr('id', 'origin-view').attr('role', 'group').attr('aria-label', 'Origin card view');
    [['freight', 'Freight and route'], ['tariff', "China's tariff"]].forEach(([v, l]) => seg.append('button').attr('type', 'button').attr('data-v', v).attr('aria-pressed', v === ORIGIN.view).classed('on', v === ORIGIN.view).text(l)
      .on('click', () => { ORIGIN.view = v; renderOrigin(); }));
    c.append('div').attr('class', 'cap').attr('id', 'cap-origin-snap');
    chartBlock(c, 'origin-snap', null);
    c.append('div').attr('class', 'cap').attr('id', 'cap-origin-tariff');
    chartBlock(c, 'origin-tariff', null);
    chartFoot('origin-tariff', D.tariffs.chinaOnUsSoy.at(-1).from, "Each level's source is numbered in the list under the table.", 'cited facts');
  }
  d3.selectAll('#origin-view button').classed('on', function () { return this.dataset.v === ORIGIN.view; }).attr('aria-pressed', function () { return this.dataset.v === ORIGIN.view; });
  const f = ORIGIN.view === 'freight';
  d3.select('#cap-origin-snap').style('display', f ? null : 'none'); d3.select('#ch-origin-snap').style('display', f ? null : 'none');
  d3.select('#cap-origin-tariff').style('display', f ? 'none' : null); d3.select('#ch-origin-tariff').style('display', f ? 'none' : null);
  d3.select('#card-origin details.tview[data-for="#ch-origin-snap"]').style('display', f ? null : 'none');
  d3.select('#card-origin details.tview[data-for="#ch-origin-tariff"]').style('display', f ? 'none' : null);
  if (f) originFreight(); else originTariff();
}

// ------------------------------------------------------------------ print
// "print briefing": the print stylesheet in agri.html does the layout; this stamps the date and the link.
window.addEventListener('beforeprint', () => {
  d3.select('#print-meta').text(`Briefing printed ${new Date().toISOString().slice(0, 10)} from ${location.href} · data as of ${D ? D.lastUpdated : '?'}`);
});


// ------------------------------------------------------------- section 1: the chain ("trace a tonne")
// One tonne of soybeans from the farm to Shanghai, step by step, from USDA AMS's quarterly cost figures
// (data/agri/soycost.json, written by scripts/agri/soycost.mjs). The figures are shown exactly as published; the only
// arithmetic is in AgriChain (US landed = farm value + transport; ≈ incl. tariff = landed × (1 + rate)).
// state.chainRoute / state.chainQ hold the view; #route= and #quarter= carry it in the hash.
const CHAIN = { data: null };
const CHAIN_DEFAULT_ROUTE = 'us-davenport';
const CHAIN_ROUTES = [
  { id: 'us-davenport', short: 'US: Iowa → Gulf', tiny: 'US: Iowa → Gulf', color: COMMODITY.soy.c, dash: null, tariff: 'chinaOnUsSoy', origin: 'US' },
  { id: 'br-mt-santos-truck', short: 'Brazil: Santos by truck', tiny: 'BR: Santos, truck', color: '#e8edf2', dash: null, tariff: 'chinaOnBrazilSoy', origin: 'Brazilian' },
  { id: 'br-mt-santos-rail', short: 'Brazil: Santos by rail', tiny: 'BR: Santos, rail', color: '#cfa6ff', dash: '6 3', tariff: 'chinaOnBrazilSoy', origin: 'Brazilian' },
  { id: 'br-mt-santarem', short: 'Brazil: Santarém', tiny: 'BR: Santarém', color: '#f0a8d0', dash: '2 3', tariff: 'chinaOnBrazilSoy', origin: 'Brazilian' },
];
const CHAIN_MODES = [{ k: 'truck', label: 'Truck', color: '#b8c4d0' }, { k: 'barge', label: 'Barge', color: '#86ebe3' }, { k: 'rail', label: 'Rail', color: '#cfa6ff' }, { k: 'ocean', label: 'Ocean', color: '#3987e5' }];
const qLabel = (q) => q.replace('Q', ' Q');
const fmtDayLong = d3.utcFormat('%-d %b %Y');
const chainRoute = () => CHAIN_ROUTES.find((r) => r.id === state.chainRoute);
// the routes present in soycost.json: a route that vanished from the data is left out rather than throwing
const chainRoutesIn = () => (CHAIN.data ? CHAIN_ROUTES.filter((r) => Object.hasOwn(CHAIN.data.routes, r.id)) : CHAIN_ROUTES);
const chainDefaultRoute = () => { const rs = chainRoutesIn(); return rs.some((r) => r.id === CHAIN_DEFAULT_ROUTE) ? CHAIN_DEFAULT_ROUTE : rs[0]?.id ?? CHAIN_DEFAULT_ROUTE; };
const chainSource = (S) => `USDA AMS Grain Transportation, soybean transportation cost indicators, datasets g9w7-d2kh (US) and j7xv-dz9h (Brazil): ${S.source}`;
// default quarter: the latest one with figures for every route
const chainDefaultQ = () => (CHAIN.data ? AgriChain.commonQuarters(CHAIN.data, chainRoutesIn().map((r) => r.id)).at(-1) ?? null : null);
const chainRouteOk = (id) => id != null && CHAIN_ROUTES.some((r) => r.id === id) && !!CHAIN.data && Object.hasOwn(CHAIN.data.routes, id);
// a linked quarter is kept if any route has a figure for it (the steps then say which routes lack one)
const chainQuarterOk = (q) => /^\d{4}Q[1-4]$/.test(q ?? '') && !!CHAIN.data && Object.values(CHAIN.data.routes).some((r) => r.quarters.some((e) => e.q === q));
function setChain(route, q) {
  if (route === state.chainRoute && q === state.chainQ) return;
  state.chainRoute = route; state.chainQ = q;
  renderChain();
  writeHash();
}

function chainIcons() {
  const dark = '#22344a', soy = COMMODITY.soy.c, sea = '#2c3e50';
  const svg = (inner) => `<svg viewBox="0 0 120 46" class="ico" aria-hidden="true">${inner}</svg>`;
  const plant = (x) => `<path d="M${x} 38 V20" stroke="${C.soft}" stroke-width="1.6"/><ellipse cx="${x - 5}" cy="28" rx="5" ry="2.6" fill="${soy}"/><ellipse cx="${x + 5}" cy="24" rx="5" ry="2.6" fill="${soy}"/><ellipse cx="${x - 4}" cy="19" rx="4" ry="2.2" fill="${soy}" opacity=".75"/>`;
  return [
    svg(`<rect x="0" y="38" width="120" height="8" fill="${C.land}"/>${[14, 38, 62, 86, 110].map(plant).join('')}`),
    svg(`<rect x="0" y="40" width="120" height="6" fill="${C.land}"/><rect x="6" y="12" width="16" height="28" fill="${dark}"/><path d="M6 12 a8 6 0 0 1 16 0" fill="${dark}"/><rect x="25" y="16" width="14" height="24" fill="${dark}"/><path d="M25 16 a7 5 0 0 1 14 0" fill="${dark}"/><path d="M22 8 H34" stroke="${C.soft}" stroke-width="1.5"/>` +
      `<rect x="54" y="20" width="40" height="15" rx="1" fill="${soy}" opacity=".85"/><path d="M94 24 H106 L112 30 V35 H94 Z" fill="${C.soft}"/><circle cx="64" cy="38" r="3.4" fill="${C.ink}"/><circle cx="84" cy="38" r="3.4" fill="${C.ink}"/><circle cx="104" cy="38" r="3.4" fill="${C.ink}"/>`),
    svg(`<path d="M0 10 H120 M0 14 H120" stroke="${C.soft}" stroke-width="1"/>${[6, 22, 38, 54, 70, 86, 102, 118].map((x) => `<path d="M${x} 9 V15" stroke="${C.soft}" stroke-width="1"/>`).join('')}<rect x="64" y="2" width="22" height="7" fill="${dark}" stroke="${C.soft}" stroke-width=".8"/><rect x="88" y="2" width="22" height="7" fill="${dark}" stroke="${C.soft}" stroke-width=".8"/>` +
      `<rect x="0" y="30" width="120" height="16" fill="${C.ocean}"/><rect x="6" y="27" width="26" height="8" fill="${dark}" stroke="${soy}" stroke-width="1"/><rect x="34" y="27" width="26" height="8" fill="${dark}" stroke="${soy}" stroke-width="1"/><path d="M62 31 H74 V26 H82 V35 H62 Z" fill="${C.soft}"/><path d="M0 42 Q10 39 20 42 T40 42 T60 42 T80 42 T100 42 T120 42" stroke="${sea}" fill="none"/>`),
    svg(`<rect x="0" y="34" width="62" height="12" fill="${C.land}"/><rect x="0" y="38" width="120" height="8" fill="${C.ocean}" opacity=".9"/><rect x="0" y="34" width="62" height="5" fill="${C.land}"/>` +
      `<rect x="6" y="12" width="14" height="22" fill="${dark}"/><path d="M6 12 a7 5 0 0 1 14 0" fill="${dark}"/><path d="M20 16 L56 6" stroke="${C.soft}" stroke-width="2"/><path d="M40 34 V4 M40 6 H72 M66 6 V18" stroke="${C.choke}" stroke-width="2" fill="none"/>` +
      `<path d="M58 28 H118 L112 38 H62 Z" fill="${dark}"/><rect x="102" y="18" width="9" height="10" fill="${C.soft}"/>`),
    svg(`<path d="M4 28 H116 L106 40 H14 Z" fill="${dark}"/>${[18, 36, 54, 72].map((x) => `<rect x="${x}" y="22" width="14" height="6" fill="${soy}"/>`).join('')}<rect x="92" y="12" width="12" height="16" fill="${C.soft}"/><rect x="95" y="8" width="5" height="4" fill="${C.soft}"/>` +
      `<path d="M0 44 Q10 40 20 44 T40 44 T60 44 T80 44 T100 44 T120 44" stroke="${sea}" fill="none"/>`),
    svg(`<rect x="0" y="40" width="120" height="6" fill="${C.land}"/><path d="M4 40 V20 L16 12 V20 L28 12 V20 L40 12 V40 Z" fill="${dark}"/><rect x="30" y="2" width="6" height="12" fill="${dark}"/>` +
      `<path d="M58 40 V24 Q58 20 62 20 H78 Q82 20 82 24 V40 Z" fill="${C.soft}" opacity=".85"/><path d="M92 40 V22 Q92 18 95 16 V10 H101 V16 Q104 18 104 22 V40 Z" fill="${C.choke}" opacity=".85"/><text x="70" y="33" text-anchor="middle" font-size="8" fill="${C.bg}">meal</text><text x="98" y="33" text-anchor="middle" font-size="7" fill="${C.bg}">oil</text>`),
  ];
}

// cost lines for the six steps; c = AgriChain.stepCosts(...) or null
function chainCosts(r, c, q) {
  const S = CHAIN.data;
  if (!S) return Array(6).fill('<span class="na">no data: data/agri/soycost.json is missing or unreadable (see data/agri/manifest.json)</span>');
  if (!Object.hasOwn(S.routes, r.id)) return Array(6).fill('<span class="na">no figures: this route is missing from data/agri/soycost.json (see data/agri/manifest.json)</span>');
  if (!c) return Array(6).fill(`<span class="na">${esc(S.routes[r.id].label.split(' → ')[0])}: no USDA figure for this quarter</span>`);
  const fig = (label, v) => `${label} <b>${usd(v)}</b>/t`;
  const unused = (label) => `<span class="na">${label}: not used on this route</span>`;
  const out = [];
  out.push(c.farm != null ? fig('Farm value', c.farm) : '<span class="na">Farm value: no USDA figure for this quarter</span>');
  out.push(c.truck != null ? fig('Truck', c.truck) : unused('Truck'));
  out.push(c.barge != null ? fig('Barge', c.barge) : c.rail != null ? fig('Rail', c.rail) : unused('Barge or rail'));
  const tr = S.routes[r.id].quarters.find((e) => e.q === c.q)?.transport;
  out.push(`<span class="na">No separate figure${tr != null ? `: USDA's transport cost, <b>${usd(tr)}</b>/t, is the sum of the steps` : ''}</span>`);
  out.push((c.ocean != null ? `${fig('Ocean', c.ocean)} (USDA)` : unused('Ocean')) + (r.id === CHAIN_DEFAULT_ROUTE ? '<span class="calc" id="chain-calc"></span>' : ''));
  // last step: landed cost, China's tariff on that day, and the estimate with the tariff
  let last = c.landed != null ? `${fig('Landed in Shanghai', c.landed)} <span class="muted">(${c.landedIsSum ? 'sum of USDA figures: farm value + transport' : 'USDA figure'})</span>` : '<span class="na">Landed cost: no USDA figure for this quarter</span>';
  const series = D.tariffs[r.tariff], qEnd = AgriChain.quarterEnd(q), t = AgriChain.tariffAt(series, qEnd);
  if (!t) {
    last += `<span class="line">tariff not shown for this quarter (the page's tariff series starts ${esc(fmtDayLong(parseDay(d3.min(series, (e) => e.from))))})</span>`;
  } else {
    const entry = series.find((e) => e.from === t.from), url = agriUrls(t.source)[0]?.url;
    last += `<span class="line">China's tariff on ${r.origin} soybeans on ${esc(qEnd)}: <b>${t.ratePct}%</b>${entry?.inferred ? ' (base rate, inferred)' : ` (level from ${esc(t.from)})`}${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">source</a>` : ''}</span>`;
    const incl = AgriChain.withTariff(c.landed, t.ratePct);
    if (incl != null) last += `<span class="line">≈ <b>${usd(incl)}</b>/t incl. tariff <span class="muted">(estimate: landed cost × ${(1 + t.ratePct / 100).toFixed(2)})</span></span>`;
  }
  out.push(last);
  return out;
}

function renderChain() {
  const S = CHAIN.data, r = chainRoute(), q = state.chainQ, P = D.primer.chain, R = S?.routes[r.id];
  d3.select('#chain-route').selectAll('button').data(chainRoutesIn()).join('button').attr('type', 'button').attr('data-r', (d) => d.id).text((d) => d.short)
    .attr('disabled', S ? null : true).on('click', (e, d) => setChain(d.id, state.chainQ));
  pressed('#chain-route button', 'r', state.chainRoute);
  const common = S ? [...AgriChain.commonQuarters(S, chainRoutesIn().map((x) => x.id))].reverse() : [];
  const opts = q && !common.includes(q) ? [q, ...common] : common;
  d3.select('#chain-q').attr('disabled', S ? null : true).on('change', function () { setChain(state.chainRoute, this.value); })
    .selectAll('option').data(opts).join('option').attr('value', (d) => d).text((d) => (common.includes(d) ? qLabel(d) : `${qLabel(d)} (not every route)`)).property('selected', (d) => d === q);
  d3.select('#chain-cap').html(R ? `${esc(R.label)} · ${q ? esc(qLabel(q)) : ''} · US$ per tonne, as published by USDA` : '');
  const c = R && q ? AgriChain.stepCosts(R, q) : null;
  const costs = chainCosts(r, c, q), icons = chainIcons();
  const links = (s) => [s, ...(s.more || [])].map((l) => `<a href="${esc(l.link)}">${esc(l.linkText)}</a>`).join(', ');
  d3.select('#chain-steps').selectAll('div.step').data(P).join('div').attr('class', 'step')
    .html((s, i) => `<div class="num">STEP ${i + 1}</div><h3>${esc(s.step)}</h3>${icons[i]}<div class="body">${esc(s.text)}</div><div class="cost">${costs[i]}</div><div class="ev">See: ${links(s)}</div>`);
  // in-page evidence links scroll to their section without touching the hash (which carries the view state)
  d3.select('#chain-steps').on('click', (e) => {
    const a = e.target.closest('a[href^="#"]'), el = a && document.getElementById(a.getAttribute('href').slice(1));
    if (el) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  d3.select('#chain-foot').html(S ? `<span class="asof">as of ${esc(q ? AgriChain.quarterEnd(q) : S.asOf)}</span> (end of the quarter shown) · ${linkify(chainSource(S))} · ${esc(S.licence)} · tariff levels: cited facts, each linked to its source (official rates as reported there; the full list is in China's tariff view of the origin section)` : 'no data yet');
  chainOceanNote();
  chainCharts();
}

// US ocean step: the voyage calculator's cost model, us-gulf → china-east with its current closed passages, against every passage open.
// The USDA figure itself never changes; Brazil routes get no such line.
function chainOceanNote() {
  const el = d3.select('#chain-calc');
  if (el.empty() || !VOY.inputs.dwt) return; // the calculator is set up after the chain on load; renderVoyage calls back
  const from = 'us-gulf', to = 'china-east', closed = VOY_PASSAGES.filter((k) => !VOY.open[k]);
  const open = routeBetween(from, to, ALL_OPEN), cur = routeBetween(from, to, VOY.open);
  const d = AgriChain.oceanDelta({ allOpenUsdT: open ? modelCost(open).freightUsdT : null, currentUsdT: cur ? modelCost(cur).freightUsdT : null, closed });
  const names = d.closed?.map(chokeName).join(', ');
  const calc = '<a href="#voyage">voyage calculator</a>';
  if (d.kind === 'noroute') el.html(`<b>no open route in the calculator</b> from the US Gulf to East China with ${esc(closed.map(chokeName).join(', '))} closed (${calc})`);
  else if (d.kind === 'extra') el.html(`≈ <b>+${usd(d.usdT)}</b>/t calculator estimate with ${esc(names)} closed (${calc}; the USDA figure is unchanged)`);
  else el.html(`Close the Panama Canal in the ${calc} to see what the detour would add.`);
}

function chainCharts() {
  const wrap = d3.select('#chain-charts');
  if (wrap.select('.card').empty()) {
    const a = wrap.append('div').attr('class', 'card').attr('id', 'card-chain-stack');
    a.append('h3').attr('id', 'chain-stack-h');
    a.append('div').attr('class', 'cap').text('US$ per tonne by step, as published by USDA; the total is USDA\'s transport cost. Select a bar to follow that route.');
    chartBlock(a, 'chain-stack', null);
    const b = wrap.append('div').attr('class', 'card').attr('id', 'card-chain-hist');
    b.append('h3').text('Transport cost per route, by quarter');
    b.append('div').attr('class', 'cap').attr('id', 'cap-chain-hist');
    chartBlock(b, 'chain-hist', null);
  }
  const S = CHAIN.data, q = state.chainQ;
  d3.select('#chain-stack-h').text(`Transport cost per route${q ? `, ${qLabel(q)}` : ''}`);
  if (!S || !q || !chainRoutesIn().length) {
    ['chain-stack', 'chain-hist'].forEach((id) => { noData(id, 'No data: data/agri/soycost.json is missing or unreadable (see data/agri/manifest.json for the last fetch).'); chartFoot(id, null, 'USDA AMS Grain Transportation', ''); });
    return;
  }
  chainStack(S, q);
  chainHist(S, q);
}

function chainStack(S, q) {
  const RS = chainRoutesIn();
  const id = 'chain-stack', box = d3.select(`#bars-${id}`).html('');
  const w = Math.max(280, box.node().clientWidth || 560), narrow = w < 460;
  const lw = narrow ? 112 : 150, vw = 58, rowH = 30, top = 4, h = top + RS.length * rowH + 4;
  const rows = RS.map((r) => ({ r, c: AgriChain.stepCosts(S.routes[r.id], q), tr: S.routes[r.id].quarters.find((e) => e.q === q)?.transport ?? null }));
  const x = d3.scaleLinear().domain([0, d3.max(rows, (d) => d.tr) || 1]).range([lw, w - vw]);
  const s = box.append('svg').attr('width', w).attr('height', h).attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img')
    .attr('aria-label', `Transport cost per tonne by step for each route, ${qLabel(q)}. The same numbers are in the table below.`);
  const tipFor = (d, m) => `<b>${esc(S.routes[d.r.id].label)}</b><br>${qLabel(q)}${m ? `<br>${m.label}: <b>${usd(d.c[m.k])}</b>/t` : ''}<br>Transport, USDA: <b>${d.tr != null ? `${usd(d.tr)}/t` : 'no figure'}</b><br><span class="muted">USDA AMS, public domain</span>`;
  rows.forEach((d, i) => {
    const y = top + i * rowH, on = d.r.id === state.chainRoute;
    const g = s.append('g').attr('class', 'chain-row').attr('data-r', d.r.id).style('cursor', 'pointer').on('click', () => setChain(d.r.id, q));
    g.append('rect').attr('x', 0).attr('y', y).attr('width', w).attr('height', rowH - 2).attr('fill', on ? '#182230' : 'transparent').attr('rx', 4);
    g.append('text').attr('x', lw - 8).attr('y', y + rowH / 2 + 2).attr('text-anchor', 'end').attr('font-size', narrow ? 10.5 : 11.5).attr('font-weight', on ? 700 : 400).attr('fill', on ? C.ink : C.soft).text(narrow ? d.r.tiny : d.r.short);
    if (!d.c) {
      g.append('text').attr('x', lw).attr('y', y + rowH / 2 + 2).attr('font-size', 11).attr('font-style', 'italic').attr('fill', C.soft).text('no USDA figure for this quarter');
      return;
    }
    let x0 = 0;
    CHAIN_MODES.filter((m) => d.c[m.k] != null).forEach((m) => {
      g.append('rect').attr('class', `seg-${m.k}`).attr('x', x(x0)).attr('y', y + 6).attr('width', Math.max(0.5, x(x0 + d.c[m.k]) - x(x0) - 1)).attr('height', rowH - 14).attr('fill', m.color)
        .on('mousemove', (e) => showTip(e, tipFor(d, m))).on('mouseleave', hideTip);
      x0 += d.c[m.k];
    });
    g.append('text').attr('x', x(x0) + 6).attr('y', y + rowH / 2 + 2).attr('font-size', 11).attr('fill', C.ink).text(d.tr != null ? usd(d.tr) : '');
  });
  // keyboard: each row is a button (SVG <g> has no .click(), so Enter/Space call the route switch directly)
  d3.selectAll(`#bars-${id} g.chain-row`).attr('tabindex', 0).attr('role', 'button')
    .on('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setChain(this.dataset.r, q); } })
    .attr('aria-label', function () { return RS.find((r) => r.id === this.dataset.r).short; }).attr('aria-pressed', function () { return this.dataset.r === state.chainRoute; });
  legend(id, CHAIN_MODES.map((m) => ({ label: m.label, color: m.color, box: true })));
  chartFoot(id, AgriChain.quarterEnd(q), chainSource(S), S.licence);
  tableView(`#ch-${id}`, [{ caption: `Transport cost by step, ${qLabel(q)}, US$ per tonne (– = not used on this route or no figure)`, cols: ['Route', ...CHAIN_MODES.map((m) => m.label), 'Transport'],
    rows: rows.map((d) => [d.r.short, ...CHAIN_MODES.map((m) => (d.c?.[m.k] != null ? d.c[m.k].toFixed(2) : null)), d.tr != null ? d.tr.toFixed(2) : null]) }]);
}

function chainHist(S, q) {
  const RS = chainRoutesIn();
  const id = 'chain-hist';
  const qs = [...new Set(RS.flatMap((r) => S.routes[r.id].quarters.map((e) => e.q)))].sort();
  const pts = qs.map((qq) => ({ q: qq, date: parseDay(AgriChain.quarterEnd(qq)) }));
  const val = Object.fromEntries(RS.map((r) => [r.id, new Map(S.routes[r.id].quarters.filter((e) => e.transport != null).map((e) => [e.q, e.transport]))]));
  const yMax = d3.max(RS, (r) => d3.max([...val[r.id].values()]));
  // each series' span, from the data (US and Brazil end in different quarters)
  const span = (label, ids) => { const qq = ids.filter((rid) => RS.some((r) => r.id === rid)).flatMap((rid) => S.routes[rid].quarters.map((e) => e.q)).sort(); return qq.length ? `${label} ${qLabel(qq[0])} to ${qLabel(qq.at(-1))}` : null; };
  const spans = [span('US', ['us-davenport']), span('Brazil', ['br-mt-santos-truck', 'br-mt-santos-rail', 'br-mt-santarem'])].filter(Boolean).join(', ');
  d3.select('#cap-chain-hist').text(`USDA's total transport cost (truck + barge or rail + ocean) to Shanghai, US$ per tonne, each quarter published (${spans}); gaps are quarters without a figure. Dashed vertical line: the quarter shown above.`);
  const { s, x, y, w, h, m } = timeFrame(`#bars-${id}`, [pts[0].date, pts.at(-1).date], [0, yMax * 1.05], 'US$/t', fmtUsd, { top: 40, left: 42 });
  s.attr('role', 'img').attr('aria-label', `Total transport cost per tonne for each route by quarter, ${qs[0]} to ${qs.at(-1)}. The same numbers are in the table below.`);
  addMarks(s, x, m, h, [{ date: parseDay(AgriChain.quarterEnd(q)), label: qLabel(q), row: 0 }]);
  RS.forEach((r) => {
    const mp = val[r.id], on = r.id === state.chainRoute;
    s.append('path').attr('class', `line line-${r.id}`).attr('data-points', mp.size).attr('fill', 'none').attr('stroke', r.color).attr('stroke-width', on ? 2.8 : 1.6).attr('stroke-opacity', on ? 1 : 0.75).attr('stroke-linejoin', 'round').attr('stroke-dasharray', r.dash)
      .attr('d', d3.line().defined((d) => mp.has(d.q)).x((d) => x(d.date)).y((d) => y(mp.get(d.q)))(pts));
  });
  hoverLayer(s, x, m, w, h, pts, (d) => RS.map((r) => `<span style="color:${r.color}">●</span> ${esc(r.short)}: <b>${val[r.id].has(d.q) ? `${usd(val[r.id].get(d.q))}` : 'no figure'}</b>`).concat('<span class="muted">USDA AMS, public domain</span>'), (d) => qLabel(d.q));
  legend(id, RS.map((r) => ({ label: r.short, color: r.color, dash: r.dash })));
  chartFoot(id, S.asOf, chainSource(S), S.licence);
  tableView(`#ch-${id}`, [{ caption: 'Total transport cost to Shanghai, US$ per tonne (latest quarter first)', cols: ['Quarter', ...RS.map((r) => r.short)],
    rows: [...pts].reverse().map((d) => [qLabel(d.q), ...RS.map((r) => (val[r.id].has(d.q) ? val[r.id].get(d.q).toFixed(2) : null))]) }]);
}

// ------------------------------------------------------- section 2: what moves prices (price-drivers diagram)
// Structure from data/agri.json `drivers` (nodes at fixed viewBox coordinates, signed edges, named loops); readings
// from AgriDrivers.reading (agri-drivers.js) over the page's own data files. A reading is a description, never a
// direction: values use the ink/soft text colours only, no arrows, no red/green (spec: Non-goals, Anti-goals).
// On a phone (≤ 600 px) the SVG is hidden and the same content shows as cards grouped by loop.
const DRV = { manifest: null, fx: null };
const DRV_CROPS = [{ c: 'soy', label: 'Soybeans' }, { c: 'corn', label: 'Corn' }, { c: 'wheat', label: 'Wheat' }];
const DRV_SPARK_FROM = '2015-01';
const drvNode = (id) => D.drivers.nodes.find((n) => n.id === id);
// card view up to 860 px (agri.html): below that the diagram's labels would fall under 11 px
const drvPhone = () => window.matchMedia('(max-width: 860px)').matches;
const drvData = () => ({ agri: D, prices: prices.data, psd: who.psd, fx: DRV.fx, freight: freight.data, rivers: rivers.data, vhi: VHI.data, usdm: USDM.data, chokepoints: traffic.data });
const drvSign = (s) => (s === '+' ? '+' : '−');
// a node's group on a phone: the first loop whose path or inputs list it (the validator puts every node on one)
const drvGroupOf = (id) => D.drivers.loops.find((L) => L.path.includes(id) || (L.inputs || []).includes(id))?.id;
// consecutive nodes of a loop's path, closing back to the first
const drvLoopEdge = (L, e) => L.path.some((id, i) => id === e.from && L.path[(i + 1) % L.path.length] === e.to);

function drvReading(n) {
  const c = state.drvCommodity;
  if (!n.reading) return { state: 'none', note: n.readingNote || 'Not measured on this page.' };
  if (n.commodities && !n.commodities.includes(c)) {
    const crops = n.commodities.map((x) => DRV_CROPS.find((k) => k.c === x)?.label.toLowerCase() ?? x).join(' and ');
    return { state: 'none', note: `Not measured on this page for ${DRV_CROPS.find((k) => k.c === c).label.toLowerCase()}: this driver is shown for ${crops} only.` };
  }
  const r = AgriDrivers.reading(n.reading, drvData(), c, DRV.manifest);
  if (r.state === 'none') return { state: 'none', note: 'Not measured on this page: no figure for this reading in the page\'s data files (see Data and method).' };
  return r;
}
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function drvDate(n, d) {
  if (/^\d{4}-\d\d-\d\d$/.test(d)) return `${['vhi', 'usdm', 'chokepoints'].includes(n.reading) ? 'week of ' : ''}${Number(d.slice(8))} ${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}${n.reading === 'tariff' ? ' (latest entry in the series)' : ''}`;
  if (/^\d{4}-\d\d$/.test(d)) return `${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  if (/^\d{4}\/\d\d$/.test(d)) return `marketing year ${d}`;
  return d;
}
// the reading block: value and date always shown; the context goes with the rest of a phone card's body
function drvReadingHtml(n, r) {
  if (r.state === 'ok') {
    return `<div class="reading"><span class="lab">Latest reading</span><span class="val">${esc(r.value)}</span><span class="date">as of ${esc(drvDate(n, r.date))}</span>${r.context ? `<span class="ctx more">${esc(r.context)}</span>` : ''}</div>` +
      `<span class="src more">Source: ${linkify(r.source)} · Licence: ${linkify(r.licence)}</span>`;
  }
  if (r.state === 'flagged') return `<div class="reading"><span class="val">no reading (source flagged, see <a href="#method">method</a>)</span><span class="ctx">${esc(r.note)}</span></div>`;
  return `<div class="reading"><span class="ctx">${esc(r.note)}</span></div>`;
}
const drvSection = (link) => document.querySelector(`${link} h2`)?.textContent.trim() ?? link.slice(1);
function drvInfo(el, n, { heading }) {
  const r = drvReading(n), spark = ['energy', 'fx'].includes(n.id) && r.state === 'ok';
  const out = D.drivers.edges.filter((e) => e.from === n.id), inn = D.drivers.edges.filter((e) => e.to === n.id);
  const li = (e, id) => `<li><span class="g" aria-label="${e.sign === '+' ? 'plus' : 'minus'}">${drvSign(e.sign)}</span><b>${esc(drvNode(id).label)}</b>: ${esc(e.text)}</li>`;
  el.html(`${heading ? `<h3>${esc(n.label)}</h3>` : ''}${drvReadingHtml(n, r)}<div class="more">` +
    `${spark ? '<div class="drv-spark"></div>' : ''}` +
    `<p>${esc(n.text)}</p><h4>How it works on price</h4><p>${esc(n.how)}</p>` +
    `${inn.length ? `<h4>Pushed by</h4><ul class="links">${inn.map((e) => li(e, e.from)).join('')}</ul>` : ''}` +
    `${out.length ? `<h4>Pushes on</h4><ul class="links">${out.map((e) => li(e, e.to)).join('')}</ul>` : ''}` +
    // energy and fx: the card's sparkline is the series itself; the linked section only gives context
    `${spark ? `<a class="go" href="${esc(n.link)}">The sparkline above shows the series; for context see ${esc(drvSection(n.link))} ›</a>` : `<a class="go" href="${esc(n.link)}">See the evidence: ${esc(drvSection(n.link))} ›</a>`}</div>`);
  el.attr('class', 'drv-info');
  if (n.id === 'energy' && r.state === 'ok') drvSpark(el.select('.drv-spark'), prices.data.series.brent, r.date, 'Brent', '$/bbl', 'World Bank Commodity Markets (Pink Sheet), monthly averages', (v) => `$${v.toFixed(1)}`);
  if (n.id === 'fx' && r.state === 'ok') drvSpark(el.select('.drv-spark'), DRV.fx.series.brlPerUsd, r.date, 'BRL per USD', 'monthly mean', 'Board of Governors of the Federal Reserve System, H.10, via FRED (DEXBZUS)', (v) => v.toFixed(2));
}
// the series behind the energy and fx readings, since 2015, up to the month the reading shows; neutral ink only
function drvSpark(box, S, until, name, unit, who, f) {
  const pts = S.points.filter((p) => p[0] >= DRV_SPARK_FROM && p[0] <= until).map(([m, v]) => ({ m, date: parseMonth(m), v }));
  if (pts.length < 2) return;
  const w = 300, h = 64;
  const x = d3.scaleUtc().domain([pts[0].date, pts.at(-1).date]).range([3, w - 3]);
  const [lo, hi] = d3.extent(pts, (d) => d.v);
  const y = d3.scaleLinear().domain([lo - (hi - lo) * 0.08, hi + (hi - lo) * 0.08]).range([h - 3, 4]);
  const s = box.append('svg').attr('class', 'spark').attr('viewBox', `0 0 ${w} ${h}`).attr('role', 'img')
    .attr('aria-label', `${name}, ${unit}, ${fmtMonth(pts[0].date)} to ${fmtMonth(pts.at(-1).date)}: from ${f(pts[0].v)} to ${f(pts.at(-1).v)}, range ${f(lo)} to ${f(hi)}.`);
  s.append('path').attr('data-points', pts.length).attr('fill', 'none').attr('stroke', C.soft).attr('stroke-width', 1.5).attr('stroke-linejoin', 'round')
    .attr('d', d3.line().x((d) => x(d.date)).y((d) => y(d.v))(pts));
  s.append('circle').attr('cx', x(pts.at(-1).date)).attr('cy', y(pts.at(-1).v)).attr('r', 2.6).attr('fill', C.ink);
  s.append('rect').attr('x', 0).attr('y', 0).attr('width', w).attr('height', h).attr('fill', 'transparent')
    .on('mousemove', (e) => { const d = pts[d3.bisector((q) => q.date).center(pts, x.invert(d3.pointer(e)[0]))]; showTip(e, `<b>${fmtMonth(d.date)}</b><br>${name}: ${f(d.v)} (${esc(unit)})`); })
    .on('mouseleave', hideTip);
  box.append('div').attr('class', 'spark-cap').html(`${esc(name)}, ${esc(unit)}, ${fmtMonth(pts[0].date)} to ${fmtMonth(pts.at(-1).date)}: low ${f(lo)}, high ${f(hi)}, latest ${f(pts.at(-1).v)}. ` +
    `Source and licence as for the reading above (${esc(who)}).`);
}

// node box sizes from the label's text width (canvas measure: works while the SVG is hidden on a phone)
const DRV_FONT = 14, DRV_BOX_H = 32;
let drvMeasure = null;
function drvBox(n) {
  if (!drvMeasure) { drvMeasure = document.createElement('canvas').getContext('2d'); drvMeasure.font = `600 ${DRV_FONT}px ${getComputedStyle(document.body).fontFamily}`; }
  return { w: Math.ceil(drvMeasure.measureText(n.label).width) + 26, h: DRV_BOX_H };
}
// where the segment from a box's centre towards p leaves the box (plus a margin)
function drvExit(c, b, p, pad) {
  const dx = p[0] - c[0], dy = p[1] - c[1], hw = b.w / 2 + pad, hh = b.h / 2 + pad;
  const k = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return [c[0] + dx * k, c[1] + dy * k];
}
// edge geometry: a gentle quadratic curve between the two boxes; DRV_BEND flips or scales the bend of one edge
const DRV_BEND = { 'energy>freight': -0.4 };
function drvEdgePath(e) {
  const a = drvNode(e.from), b = drvNode(e.to), ba = drvBox(a), bb = drvBox(b);
  const p0 = [a.x, a.y], p2 = [b.x, b.y], len = Math.hypot(p2[0] - p0[0], p2[1] - p0[1]);
  const bend = (DRV_BEND[`${e.from}>${e.to}`] ?? 0.5) * Math.min(60, len * 0.14);
  const c = [(p0[0] + p2[0]) / 2 - ((p2[1] - p0[1]) / len) * bend, (p0[1] + p2[1]) / 2 + ((p2[0] - p0[0]) / len) * bend];
  const s = drvExit(p0, ba, c, 3), t = drvExit(p2, bb, c, 5);
  const at = (u) => [0, 1].map((k) => (1 - u) * (1 - u) * s[k] + 2 * (1 - u) * u * c[k] + u * u * t[k]);
  return { d: `M${s[0].toFixed(1)},${s[1].toFixed(1)} Q${c[0].toFixed(1)},${c[1].toFixed(1)} ${t[0].toFixed(1)},${t[1].toFixed(1)}`, at };
}
// where each edge's +/− mark sits: as near the middle of its curve as it can without touching a box, another mark
// or another edge (several edges cross in the left half of the diagram)
function drvPlaceSigns(geo) {
  const boxes = D.drivers.nodes.map((n) => ({ n, b: drvBox(n) }));
  const samples = geo.map((g) => d3.range(1, 40).map((i) => g.at(i / 40)));
  const placed = [];
  geo.forEach((g, i) => {
    let best = null;
    for (const u of [0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74, 0.2, 0.8]) {
      const [x, y] = g.at(u);
      let cost = Math.abs(u - 0.5) * 10;
      cost += 1000 * boxes.filter(({ n, b }) => Math.abs(x - n.x) < b.w / 2 + 12 && Math.abs(y - n.y) < b.h / 2 + 12).length;
      cost += 500 * placed.filter((p) => Math.hypot(p[0] - x, p[1] - y) < 24).length;
      cost += 40 * samples.reduce((k, ss, j) => k + (j !== i && ss.some((p) => Math.hypot(p[0] - x, p[1] - y) < 12) ? 1 : 0), 0);
      if (!best || cost < best.cost) best = { cost, p: [x, y] };
    }
    placed.push(best.p);
    g.mid = best.p;
  });
}

function renderDrivers() {
  const G = D.drivers, [vx, vy, vw, vh] = G.viewBox;
  d3.select('#drv-commodity').selectAll('button').data(DRV_CROPS).join('button').attr('type', 'button').attr('data-c', (d) => d.c).text((d) => d.label)
    .on('click', (e, d) => setDrvCommodity(d.c));
  d3.select('#drv-loops').selectAll('button').data(G.loops).join('button').attr('type', 'button').attr('data-loop', (d) => d.id)
    .html((d) => `${esc(d.label)}<span class="k">${d.kind === 'balancing' ? 'B' : 'R'}</span>`).attr('title', (d) => `${d.label}: ${d.kind} loop`)
    .on('click', (e, d) => highlightLoop(state.drvLoop === d.id ? null : d.id));
  d3.select('#drv-key').html('<span><span class="g">+</span>same direction</span><span><span class="g">−</span>opposite direction</span>' +
    '<span><span class="box"></span>not measured on this page</span><span>B balancing loop · R reinforcing loop</span><span>hover an arrow for why</span>');
  d3.selectAll('#drv-note, #drv-note-phone').text('Signs give the usual direction of each effect, other things equal; real markets mix many of them at once and with delays. The readings describe the latest data on this page; none of them, alone or together, says where prices will go.');

  const s = d3.select('#drv-svg').attr('viewBox', `${vx} ${vy} ${vw} ${vh}`);
  s.selectAll('*').remove();
  const defs = s.append('defs');
  [['drv-arrow', C.soft], ['drv-arrow-on', C.ink]].forEach(([id, c]) => defs.append('marker').attr('id', id).attr('viewBox', '0 0 10 10').attr('refX', 9).attr('refY', 5)
    .attr('markerWidth', 8).attr('markerHeight', 8).attr('markerUnits', 'userSpaceOnUse').attr('orient', 'auto').append('path').attr('d', 'M0,0 L10,5 L0,10 z').attr('fill', c));
  const geo = G.edges.map((e) => ({ e, ...drvEdgePath(e) }));
  drvPlaceSigns(geo);
  const gE = s.append('g').attr('class', 'edges');
  gE.selectAll('path.edge').data(geo).join('path').attr('class', 'edge').attr('d', (d) => d.d).attr('fill', 'none').attr('stroke', C.soft).attr('stroke-width', 1.4).attr('marker-end', 'url(#drv-arrow)');
  const tipFor = (d) => `<b>${esc(drvNode(d.e.from).label)} → ${esc(drvNode(d.e.to).label)}</b> (${drvSign(d.e.sign)})<br>${esc(d.e.text)}`;
  gE.selectAll('path.edge-hit').data(geo).join('path').attr('class', 'edge-hit').attr('d', (d) => d.d).attr('fill', 'none').attr('stroke', 'transparent').attr('stroke-width', 14)
    .on('mousemove', (e, d) => showTip(e, tipFor(d))).on('mouseleave', hideTip);
  const gS = s.append('g').attr('class', 'signs').selectAll('g').data(geo).join('g').attr('class', 'sign-g').attr('transform', (d) => `translate(${d.mid[0].toFixed(1)},${d.mid[1].toFixed(1)})`)
    .on('mousemove', (e, d) => showTip(e, tipFor(d))).on('mouseleave', hideTip);
  gS.append('circle').attr('r', 9).attr('fill', '#121a24').attr('stroke', C.soft).attr('stroke-width', 1);
  gS.append('text').attr('class', 'sign').attr('text-anchor', 'middle').attr('dy', '0.36em').attr('fill', C.ink).text((d) => drvSign(d.e.sign));
  const gN = s.append('g').attr('class', 'nodes').selectAll('g.node').data(G.nodes).join('g').attr('class', 'node').attr('data-id', (n) => n.id)
    .attr('transform', (n) => `translate(${n.x},${n.y})`).attr('tabindex', 0).attr('role', 'button').attr('aria-label', (n) => `${n.label}: show details`)
    .on('click', (e, n) => selectDriver(n.id))
    .on('keydown', (e, n) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectDriver(n.id); } });
  gN.append('rect').attr('class', 'box').each(function (n) {
    const b = drvBox(n);
    d3.select(this).attr('x', -b.w / 2).attr('y', -b.h / 2).attr('width', b.w).attr('height', b.h).attr('rx', n.id === 'price' ? 16 : 7)
      .attr('stroke-dasharray', n.reading ? null : '4 3');
  });
  gN.append('text').attr('text-anchor', 'middle').attr('dy', '0.35em').attr('fill', C.ink).text((n) => n.label);

  // phone: cards grouped by loop
  const groups = G.loops.map((L) => ({ L, nodes: G.nodes.filter((n) => drvGroupOf(n.id) === L.id) }));
  const cg = d3.select('#drv-cards').selectAll('div.drv-group').data(groups).join('div').attr('class', 'drv-group').attr('data-loop', (d) => d.L.id);
  cg.html((d) => `<h3>${esc(d.L.label)} <span class="k">(${esc(d.L.kind)} loop)</span></h3><p>${esc(d.L.text)}</p>`);
  cg.selectAll('div.card').data((d) => d.nodes).join('div').attr('class', 'card').attr('data-id', (n) => n.id).each(function (n) {
    const c = d3.select(this);
    c.append('button').attr('type', 'button').attr('class', 'drv-head').attr('aria-controls', `drv-card-${n.id}`).text(n.label)
      .on('click', () => selectDriver(state.driver === n.id ? null : n.id));
    c.append('div').attr('id', `drv-card-${n.id}`);
  });
  // evidence links scroll to their section without touching the hash (which carries the view state)
  d3.select('#drivers').on('click.go', (e) => {
    const a = e.target.closest('a[href^="#"]'), el = a && document.getElementById(a.getAttribute('href').slice(1));
    if (el) { e.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  });
  drvUpdate();
}

// readings, selection and loop highlight (structure unchanged)
function drvUpdate() {
  const L = D.drivers.loops.find((x) => x.id === state.drvLoop) ?? null, sel = state.driver;
  pressed('#drv-commodity button', 'c', state.drvCommodity);
  pressed('#drv-loops button', 'loop', state.drvLoop ?? '');
  d3.select('#drv-loop-text').html(L ? `<b>${esc(L.label)}</b> (${esc(L.kind)} loop): ${esc(L.text)}` : 'Pick a feedback loop above to light up its path; drivers that push into it from outside stay half-lit.');
  d3.selectAll('#drv-svg g.node').classed('on', (n) => !!L && L.path.includes(n.id)).classed('dim', (n) => !!L && !L.path.includes(n.id))
    .classed('in', (n) => !!L && (L.inputs || []).includes(n.id)).classed('sel', (n) => n.id === sel).attr('aria-pressed', (n) => n.id === sel)
    .select('rect.box').attr('fill', (n) => (n.id === sel ? '#22344a' : n.id === 'price' ? '#182230' : '#121a24'))
    .attr('stroke', (n) => (n.id === sel || (L && L.path.includes(n.id)) ? C.ink : C.soft)).attr('stroke-width', (n) => (n.id === sel ? 2.4 : L && L.path.includes(n.id) ? 2 : n.id === 'price' ? 1.8 : 1.1));
  const onE = (e) => (L ? drvLoopEdge(L, e) : !!sel && (e.from === sel || e.to === sel));
  d3.selectAll('#drv-svg path.edge').classed('on', (d) => onE(d.e)).classed('dim', (d) => !!L && !drvLoopEdge(L, d.e))
    .attr('stroke', (d) => (onE(d.e) ? C.ink : C.soft)).attr('stroke-width', (d) => (onE(d.e) ? 2.2 : 1.4)).attr('marker-end', (d) => `url(#${onE(d.e) ? 'drv-arrow-on' : 'drv-arrow'})`);
  d3.selectAll('#drv-svg g.sign-g').classed('dim', (d) => !!L && !drvLoopEdge(L, d.e));
  const det = d3.select('#drv-detail');
  if (sel) drvInfo(det, drvNode(sel), { heading: true });
  else det.attr('class', null).html(`<h3>Select a driver</h3><p class="placeholder">Click a box in the diagram (or tab to it and press Enter) to see what it is, how it works on price, its latest reading with date and source, and where the evidence is on this page.</p><p class="placeholder">Start with <b>Price</b>: the crop, input and demand drivers reach it through stocks, and the real acts on it directly. Freight, rivers, chokepoints and tariffs act on the delivered cost at the buyer’s port and on which origin sells.</p>`);
  d3.selectAll('#drv-cards .card').classed('open', (n) => n.id === sel).each(function (n) {
    d3.select(this).select('button.drv-head').attr('aria-expanded', n.id === sel);
    drvInfo(d3.select(this).select(`#drv-card-${n.id}`), n, { heading: false });
  });
}
function setDrvCommodity(c) { state.drvCommodity = c; drvUpdate(); }
function highlightLoop(id) { state.drvLoop = id; drvUpdate(); }
function selectDriver(id, { scroll = false } = {}) {
  state.driver = id && drvNode(id) ? id : null;
  drvUpdate();
  writeHash();
  if (scroll && state.driver) {
    const el = drvPhone() ? document.querySelector(`#drv-cards .card[data-id="${state.driver}"]`) : document.getElementById('drivers');
    el?.scrollIntoView({ block: 'start' });
  }
}

// ------------------------------------------------- sections 1 and 11: chain, calendar, timeline, glossary, units, method
// Everything here is read from data/agri.json (primer, timeline, sources) and data/agri/manifest.json: nothing is typed in twice.
function renderPrimer() {
  const P = D.primer;
  d3.select('#calendar tbody').selectAll('tr').data(P.calendar).join('tr').html((c) =>
    `<td><span style="color:${COMMODITY[c.commodity].c}">●</span> ${esc(COMMODITY[c.commodity].label)}</td><td>${esc(c.origin)}</td><td>${esc(c.months)}</td><td>${linkify(c.source)}</td>`);
  // timeline: oldest first; each date opens the event with the same date (events carry the sources)
  const rows = D.timeline.map((t, i) => ({ ...t, i })).sort((a, b) => a.date.localeCompare(b.date) || a.i - b.i);
  d3.select('#timeline').selectAll('li').data(rows).join('li')
    .attr('class', (t) => (t.date > D.lastUpdated ? 'future' : 'war'))
    .html((t) => {
      const ev = D.events.find((e) => e.date === t.date);
      return `<b>${ev ? `<a href="#event=${esc(ev.id)}">${esc(t.date)}</a>` : esc(t.date)}</b>${esc(t.text)}`;
    });
  d3.select('#gloss').selectAll('*').remove();
  for (const g of P.glossary) { d3.select('#gloss').append('dt').text(g.term); d3.select('#gloss').append('dd').text(g.text); }
  d3.select('#units tbody').selectAll('tr').data(P.units).join('tr').html((u) =>
    `<td>${esc(u.from)}</td><td>${esc(u.factor.toLocaleString('en-US', { maximumFractionDigits: 7 }))} ${esc(u.to)}</td><td>${linkify(u.source)}</td>`);
  renderChain(); // last, so a problem in the chain data cannot blank the calendar, timeline, glossary or units
}
// Data and method: one row per manifest source id (the fetchers write it), with licence, last fetch and status.
function renderMethod(manifest) {
  const tb = d3.select('#method-sources tbody');
  if (!manifest) { tb.html('<tr><td colspan="4">data/agri/manifest.json is missing or unreadable.</td></tr>'); return; }
  const ids = Object.keys(manifest.sources);
  tb.selectAll('tr').data(ids).join('tr').attr('data-src', (id) => id).html((id) => {
    const m = manifest.sources[id];
    return `<td>${esc(id)}</td><td>${linkify(m.licence)}<br><span class="cap">${linkify(m.url.split(' ; ')[0])}${m.url.includes(' ; ') ? ' (and more)' : ''}</span></td>` +
      `<td>${esc((m.fetchedAt || '').slice(0, 10))}</td><td class="${m.status === 'ok' ? '' : 'flag'}">${esc(m.status)}${m.note ? `: ${esc(m.note)}` : ''}</td>`;
  });
}

// ------------------------------------------------------------------- boot
// The derived files are written by npm run agri:fetch. A missing or unreadable one leaves its charts saying
// so (warn, not error: the page still works without it).
const optionalJson = (file) => d3.json(file).catch((e) => { console.warn(`${file}: file missing or unreadable (${e.message})`); return null; });
Promise.all([
  d3.json('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json'),
  d3.json('data/agri.json'),
  optionalJson('data/agri/psd.json'),
  optionalJson('data/agri/fert.json'),
  optionalJson('data/agri/prices.json'),
  optionalJson('data/agri/freight.json'),
  optionalJson('data/agri/chokepoints.json'),
  optionalJson('data/agri/bsgi.json'),
  optionalJson('data/agri/rivers.json'),
  optionalJson('data/agri/vhi.json'),
  optionalJson('data/agri/usdm.json'),
  optionalJson('data/agri/eo/layers.json'),
  optionalJson('data/agri/anchorage.json'),
  optionalJson('data/agri/manifest.json'),
  optionalJson('data/agri/soycost.json'),
  optionalJson('data/agri/fx.json'),
]).then(([world, data, psd, fert, pinkSheet, ocean, ports, grain, rivs, vhiData, usdmData, eoLayers, anchors, manifest, soy, fxData]) => {
  D = data;
  CHAIN.data = soy;
  DRV.fx = fxData; DRV.manifest = manifest;
  state.chainRoute = chainDefaultRoute(); state.chainQ = chainDefaultQ();
  prices.data = pinkSheet;
  freight.data = ocean;
  traffic.data = ports; traffic.bsgi = grain;
  rivers.data = rivs;
  VHI.data = vhiData; USDM.data = usdmData;
  ANCH.data = anchors;
  // the credit line's year comes from the data (the newest pass), set into the Data and method credit list
  if (anchors?.credit) d3.select('#credit-anchorage').text(anchors.credit);
  who.psd = psd; who.fert = fert; who.year = psd?.years?.at(-1) ?? null;
  HUB = new Map(D.hubs.map((h) => [h.id, h]));
  const titles = D.legs.map(legBaseTitle);
  SAME_TITLE = new Set(titles.filter((t, i) => titles.indexOf(t) !== i));
  D.legs.forEach((l) => { resolve(l.path); if (l.path2026) resolve(l.path2026); }); // validate point names early
  setWorld(world);
  updateScreenScale();
  buildGraph();
  updateScenarioChrome();
  drawLegs();
  drawAssets();
  render();
  renderList();
  renderDetail();
  d3.select('#meta-row').text(`data as of ${D.lastUpdated} · ${D.legs.length} shipping legs · ${D.hubs.length} hubs · ${D.chokepoints.length} chokepoints · ${D.events.length} 2026 events`);
  d3.select('#upd').text(D.lastUpdated);
  d3.select('#sources').selectAll('li').data(D.sources).join('li').text((d) => d);
  renderPrimer();
  renderMethod(manifest);
  renderDrivers(); // after the sections it links to exist (their headings name the evidence links)
  renderWho();
  renderPrices();
  renderFreight();
  renderTraffic();
  renderRivers();
  renderCropHealth();
  renderAnchorages();
  renderVoyageSection();
  renderOrigin();
  initSearch();
  syncTabs();
  initLayers(eoLayers);
  hashLock = false;
  if (location.hash.length > 1) applyHash();
  let lastTS = TS;
  window.addEventListener('resize', () => {
    updateScreenScale();
    if (Math.abs(TS - lastTS) > 0.05) { lastTS = TS; buildTexts(); render(); }
    clearTimeout(priceTimer); priceTimer = setTimeout(() => { renderPrices(); renderFreight(); renderTraffic(); renderRivers(); renderCropHealth(); renderAnchorages(); renderOrigin(); chainCharts(); if (state.selected && ['region', 'anchorage'].includes(state.selected.kind)) renderDetail(); if (state.layer !== 'none') drawRaster(1); }, 150); // line charts are drawn at pixel width
  });
  // detailed coastline for close zooms, loaded in the background
  d3.json('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json')
    .then((fine) => { setWorld(world, fine); render(); }).catch(() => {});
}).catch((err) => {
  d3.select('#meta-row').text('Could not load map/data. Serve the folder over HTTP (python -m http.server) rather than opening the file directly. ' + err.message);
  console.error(err);
});
