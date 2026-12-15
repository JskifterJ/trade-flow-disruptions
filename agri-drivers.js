/* Price-drivers diagram: the latest measured reading for each driver node (data/agri.json `drivers`). A classic
   browser script (loaded before agri.js) that assigns globalThis.AgriDrivers; Node tests load it with
   vm.runInNewContext. No DOM, no d3.

   Readings are descriptive: a value, its date and source, and where the page already computes one, a position
   against history. Never a direction for price, a forecast or a verdict (spec: Non-goals, Anti-goals), so no
   value or context uses the words up, down, rise, fall, bullish or bearish.

   `data` is { agri, prices, psd, fx, freight, rivers, vhi, usdm, chokepoints }: data/agri.json and the derived
   files of the same names under data/agri/. Any of them may be missing (null/undefined): its readings return
   null, which reading() reports as state 'none'. */
(function () {
  // reading id → manifest source ids (data/agri/manifest.json). A flagged source turns its readings into
  // state 'flagged'. The tariff series is hand-curated in agri.json (each row cites its own source).
  const SOURCES = {
    vhi: ['vhi'], usdm: ['usdm'],
    stocksToUse: ['psd'], production: ['psd'], area: ['psd'], chinaUse: ['psd'],
    urea: ['worldbank-pinksheet'], energy: ['worldbank-pinksheet'], price: ['worldbank-pinksheet'],
    freight: ['usda-gtr-ocean'], chokepoints: ['imf-portwatch-chokepoints'], rivers: ['rivers'],
    tariff: [], fx: ['fred-dexbzus'],
  };

  // Headline regions and states per crop (the crop-health section shows all of them).
  const VHI_REGIONS = { soy: ['mato-grosso', 'iowa'], corn: ['iowa', 'illinois'], wheat: ['kansas', 'krasnodar'] };
  const USDM_STATES = { soy: ['19', '17', '31'], corn: ['19', '17', '31'], wheat: ['20'] }; // FIPS: IA, IL, NE; KS
  const USDM_NAMES = { 17: 'Illinois', 18: 'Indiana', 19: 'Iowa', 20: 'Kansas', 27: 'Minnesota', 31: 'Nebraska' };
  const CHOKES = ['panama', 'redsea', 'turkish'];
  const PRICE_SERIES = { soy: ['soybeans'], corn: ['maize'], wheat: ['wheat_hrw', 'wheat_srw'] };
  const FREIGHT_FROM = '2015-01'; // as the freight section (agri.js FREIGHT_FROM)
  const VHI_URL = 'https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/get_TS_admin.php';
  const USE_WHAT = { soy: 'crush, food and other use', corn: 'feed, food, seed and industrial use', wheat: 'food, feed, seed and industrial use' };

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtMonth = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
  const fmtDay = (d) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const fix = (v, dp) => v.toFixed(dp);
  const thousands = (v) => String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const last = (a) => (Array.isArray(a) && a.length ? a[a.length - 1] : null);
  const median = (vs) => {
    const s = vs.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return null;
    const i = s.length >> 1;
    return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2;
  };
  const src = (label, file) => `${label}: ${file.source}`;
  const out = (value, date, file, label, context) => ({ value, date, source: src(label, file), licence: file.licence, ...(context ? { context } : {}) });

  // Ending stocks ÷ domestic consumption for one balance row and marketing year, as a % to 1 dp; null when
  // either figure is missing or use is not positive.
  function stocksToUse(balance, year) {
    const s = balance?.endingStocks?.[year], u = balance?.domesticConsumption?.[year];
    if (!Number.isFinite(s) || !Number.isFinite(u) || u <= 0) return null;
    return Math.round((s / u) * 1000) / 10;
  }

  // Latest and previous marketing year of the PSD file, with the crop's balance sheet.
  function psdCrop(data, c) {
    const P = data?.psd, crop = P?.crops?.[c];
    const years = P?.years ?? [];
    if (!crop?.balance || !years.length) return null;
    return { P, bal: crop.balance, y: years[years.length - 1], prev: years.length > 1 ? years[years.length - 2] : null };
  }
  const PSD_LABEL = 'USDA FAS, PSD Online';
  function psdFigure(data, c, region, attr, unitKey, what) {
    const k = psdCrop(data, c);
    const row = k?.bal?.[region], v = row?.[attr]?.[k?.y];
    if (!Number.isFinite(v)) return null;
    const unit = k.P.balanceUnits?.[unitKey] ?? '';
    const pv = k.prev != null ? row[attr]?.[k.prev] : null;
    return out(`${fix(v, 1)} ${unit} (${k.y})`, k.y, k.P, PSD_LABEL,
      `${what}, USDA estimate for ${k.y}${Number.isFinite(pv) ? `; ${k.prev}: ${fix(pv, 1)} ${unit}` : ''}.`);
  }

  // Monday of ISO week w of year y, as YYYY-MM-DD.
  function isoWeekMonday(y, w) {
    const jan4 = new Date(Date.UTC(y, 0, 4));
    const mon1 = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 864e5);
    return new Date(mon1.getTime() + (w - 1) * 7 * 864e5).toISOString().slice(0, 10);
  }
  // Non-leap day of year, as in scripts/agri/rivers.mjs (29 Feb folds into 28 Feb).
  const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const doyOf = (d) => { const m = Number(d.slice(5, 7)), day = Number(d.slice(8, 10)); return m === 2 && day === 29 ? 59 : CUM[m - 1] + day; };

  const priceMap = (P, id) => new Map(P?.series?.[id]?.points ?? []);

  const READINGS = {
    // NOAA STAR Vegetation Health Index for the crop's headline regions, against the 1982–2025 mean of that week.
    vhi(data, c) {
      const V = data?.vhi, ids = VHI_REGIONS[c];
      if (!V?.regions || !ids) return null;
      const rows = ids.map((id) => V.regions[id]).filter((r) => r && last(r.weeks));
      if (!rows.length) return null;
      const lastWeek = rows.map((r) => last(r.weeks)[0]).sort().pop();
      const m = /^(\d{4})-W(\d{2})$/.exec(lastWeek);
      if (!m) return null;
      const weekOf = (wk) => fmtDay(isoWeekMonday(Number(wk.slice(0, 4)), Number(wk.slice(6))));
      const parts = rows.map((r) => {
        const [wk, v] = last(r.weeks), n = (r.normal || []).find((x) => x[0] === Number(wk.slice(6)));
        // a region whose latest week is older than the newest is dated on its own, as rivers does per gauge
        return `${r.province} ${fix(v, 1)}${n ? ` (normal ${fix(n[1], 1)})` : ''}${wk !== lastWeek ? ` (week of ${weekOf(wk)})` : ''}`;
      });
      // the file's `source` is one province's request URL; cite the service, as the crop-health section does
      return out(parts.join(' · '), isoWeekMonday(Number(m[1]), Number(m[2])), { ...V, source: VHI_URL }, 'NOAA STAR, Vegetation Health Index, cropland mean (Kogan et al.)',
        `Vegetation Health Index on a 0–100 scale, week ${Number(m[2])} of ${m[1]}; normal is the ${V.normalYears ?? '1982–2025'} mean for the same week. All regions are in the crop-health section.`);
    },
    // US Drought Monitor: share of state area in drought D1–D4, latest week.
    usdm(data, c) {
      const U = data?.usdm, fips = USDM_STATES[c];
      if (!U?.states || !fips) return null;
      const rows = fips.map((f) => ({ f, s: U.states[f] })).filter((x) => x.s && last(x.s.weeks));
      if (!rows.length) return null;
      const date = rows.map((x) => last(x.s.weeks)[0]).sort().pop();
      const dated = (d) => (d !== date ? ` (week of ${fmtDay(d)})` : '');
      return out(rows.map((x) => `${USDM_NAMES[x.f] ?? x.s.abbr} ${fix(last(x.s.weeks)[1], 1)}%${dated(last(x.s.weeks)[0])}`).join(' · '), date, U, 'US Drought Monitor (NDMC, USDA, NOAA, NASA)',
        `Share of each state's area in drought (D1 moderate or worse), week of ${fmtDay(date)}.`);
    },
    // World ending stocks ÷ world domestic consumption, latest and previous marketing year.
    stocksToUse(data, c) {
      const k = psdCrop(data, c);
      const w = k?.bal?.world, s = stocksToUse(w, k?.y);
      if (s == null) return null;
      const p = k.prev != null ? stocksToUse(w, k.prev) : null;
      const unit = k.P.balanceUnits?.mt ?? 'million tonnes';
      return out(`${fix(s, 1)}% (world, ${k.y})`, k.y, k.P, PSD_LABEL,
        `World ending stocks ${fix(w.endingStocks[k.y], 1)} ÷ domestic consumption ${fix(w.domesticConsumption[k.y], 1)} ${unit}${p != null ? `; ${k.prev}: ${fix(p, 1)}%` : ''}.`);
    },
    production: (data, c) => psdFigure(data, c, 'world', 'production', 'mt', 'World production'),
    area: (data, c) => psdFigure(data, c, 'world', 'areaHarvested', 'area', 'World area harvested'),
    chinaUse: (data, c) => psdFigure(data, c, 'China', 'domesticConsumption', 'mt', `China's domestic consumption (${USE_WHAT[c] ?? 'all uses'})`),
    // Fertiliser price: urea, latest month; the affordability ratio (urea ÷ maize, median since the first month,
    // as the prices section computes it) goes in the context.
    urea(data) {
      const P = data?.prices, S = P?.series?.urea, u = last(S?.points);
      if (!u) return null;
      const maize = priceMap(P, 'maize');
      const rows = S.points.filter((p) => maize.has(p[0])).map((p) => ({ m: p[0], r: p[1] / maize.get(p[0]) }));
      const l = last(rows), med = median(rows.map((x) => x.r));
      const afford = l && l.m === u[0] && med != null ? ` Affordability: ${fix(l.r, 2)} t maize per t urea vs median ${fix(med, 2)} since ${fmtMonth(rows[0].m)}.` : '';
      return out(`Urea US$${thousands(u[1])}/t (${fmtMonth(u[0])})`, u[0], P, 'World Bank Commodity Markets (Pink Sheet), monthly prices',
        `${S.spec ? `Urea ${S.spec}, ` : ''}monthly average.${afford}${S.break ? ` The urea quote changed basis in ${fmtMonth(S.break.month)}.` : ''}`);
    },
    // Brent and the two natural-gas benchmarks, latest month.
    energy(data) {
      const P = data?.prices, S = P?.series;
      const b = last(S?.brent?.points);
      if (!b) return null;
      const gas = ['ng_europe', 'ng_us'].map((id) => ({ s: S[id], p: last(S[id]?.points) })).filter((x) => x.p && x.p[0] === b[0]);
      return out(`Brent $${fix(b[1], 1)}/bbl (${fmtMonth(b[0])})`, b[0], P, 'World Bank Commodity Markets (Pink Sheet), monthly prices',
        `Monthly averages.${gas.length ? ` Natural gas: ${gas.map((x) => `${x.s.label.replace('Natural gas, ', '')} $${fix(x.p[1], 2)}/mmbtu`).join(', ')}.` : ''}`);
    },
    // Monthly ocean freight to Japan, and the Gulf–PNW spread against its median, as the freight section shows.
    freight(data) {
      const F = data?.freight, pnw = new Map(F?.monthly?.pnw_japan ?? []);
      const rows = (F?.monthly?.gulf_japan ?? []).filter((p) => pnw.has(p[0]) && p[0] >= FREIGHT_FROM).map((p) => ({ m: p[0], g: p[1], n: pnw.get(p[0]) }));
      const l = last(rows);
      if (!l) return null;
      const med = median(rows.map((x) => x.g - x.n));
      return out(`US Gulf–Japan $${fix(l.g, 2)}/t · PNW–Japan $${fix(l.n, 2)}/t (${fmtMonth(l.m)})`, l.m, F, 'USDA AMS Grain Transportation Report, ocean freight rates (O’Neil Commodity Consulting / World Perspectives, Inc.)',
        `Heavy grain, monthly. Gulf minus PNW spread $${fix(l.g - l.n, 2)} vs median $${fix(med, 2)} since ${fmtMonth(rows[0].m)}.`);
    },
    // IMF PortWatch: weekly mean dry-bulk transits per day at three grain passages.
    chokepoints(data) {
      const K = data?.chokepoints?.chokepoints;
      if (!K) return null;
      const rows = CHOKES.map((id) => K[id]).filter((k) => k && last(k.weekly));
      if (!rows.length) return null;
      const date = rows.map((k) => last(k.weekly)[0]).sort().pop();
      const dated = (d) => (d !== date ? ` (week starting ${fmtDay(d)})` : '');
      return out(rows.map((k) => `${k.name} ${fix(last(k.weekly)[1], 1)}${dated(last(k.weekly)[0])}`).join(' · '), date, data.chokepoints, 'IMF PortWatch, daily chokepoint transits',
        `Dry-bulk transits per day, weekly mean, week starting ${fmtDay(date)}.`);
    },
    // Mississippi at the two gauges the rivers section uses, against the same-day median of earlier years.
    rivers(data) {
      const R = data?.rivers, G = R?.gauges;
      const gs = [['memphis_flow', 'Memphis', 'flow', (v) => `${thousands(v)} ft³/s`], ['stlouis_stage', 'St. Louis', 'stage', (v) => `${fix(v, 1)} ft`]]
        .map(([id, at, what, show]) => ({ g: G?.[id], at, what, show })).filter((x) => x.g && last(x.g.series));
      if (!gs.length) return null;
      const date = gs.map((x) => last(x.g.series)[0]).sort().pop();
      const parts = gs.map((x) => {
        const [d, v] = last(x.g.series), band = (x.g.band || []).find((b) => b[0] === doyOf(d));
        return { now: `${x.at} ${x.what} ${x.show(v)}${d !== date ? ` (${fmtDay(d)})` : ''}`, med: band ? `${x.at} ${x.show(band[2])} (${x.g.bandYears} years since ${x.g.bandFrom})` : null };
      });
      const meds = parts.map((p) => p.med).filter(Boolean);
      return out(parts.map((p) => p.now).join(' · '), date, R, 'US Geological Survey, National Water Information System',
        `Mississippi River, daily.${meds.length ? ` Median for the same day in earlier years: ${meds.join('; ')}.` : ''}`);
    },
    // China's total import tariff on soybeans, US and Brazil, from the curated series in agri.json.
    tariff(data, c) {
      const T = data?.agri?.tariffs;
      if (c !== 'soy' || !T) return null;
      const us = last(T.chinaOnUsSoy), br = last(T.chinaOnBrazilSoy);
      if (!us) return null;
      const url = (s) => (/(https?:\/\/[^\s;]+)/.exec(s || '') || [])[1];
      // a later row at the same rate re-confirms it; the level took effect at the first row of the run
      const rows = T.chinaOnUsSoy;
      let i = rows.length - 1;
      while (i > 0 && rows[i - 1].ratePct === us.ratePct) i--;
      const since = rows[i].from;
      return {
        value: `US soybeans ${us.ratePct}%${br ? ` · Brazil ${br.ratePct}%${br.inferred ? ' (base rate, inferred)' : ''}` : ''}`,
        date: us.from,
        source: `Curated series in data/agri.json, each level cited; latest US source: ${url(us.source) ?? us.source}`,
        licence: 'Cited facts (each level has its own source)',
        context: `China's total import tariff on soybeans (base rate plus additional tariffs). US level in force since ${fmtDay(since)}${since !== us.from ? `, last confirmed ${fmtDay(us.from)}` : ''}.`,
      };
    },
    // Brazilian real per US dollar, latest complete month (FRED DEXBZUS monthly mean).
    fx(data) {
      const X = data?.fx, s = X?.series?.brlPerUsd, pts = s?.points ?? [];
      if (!pts.length) return null;
      const lp = last(pts), day = X.latestDay;
      // partial = the latest month was not over when the file was fetched (a month whose last rate falls on a
      // weekend or holiday is still complete once the month has ended)
      const partial = typeof X.fetchedAt === 'string' && X.fetchedAt.slice(0, 7) === lp[0];
      const p = partial ? pts[pts.length - 2] : lp;
      if (!p) return null;
      return out(`${fix(p[1], 2)} BRL per USD (${fmtMonth(p[0])} mean)`, p[0], X, 'Board of Governors of the Federal Reserve System, H.10, via FRED (DEXBZUS)',
        `Monthly mean of daily noon buying rates.${partial ? ` ${fmtMonth(lp[0])} is a partial month${day ? ` (to ${fmtDay(day)})` : ''} and is not shown.` : ''}`);
    },
    // Export price of the crop, latest month (World Bank monthly average).
    price(data, c) {
      const P = data?.prices, ids = PRICE_SERIES[c];
      if (!P?.series || !ids) return null;
      const rows = ids.map((id) => ({ s: P.series[id], p: last(P.series[id]?.points) })).filter((x) => x.p);
      if (!rows.length) return null;
      const m = rows.map((x) => x.p[0]).sort().pop();
      const brk = rows.map((x) => x.s.break).find(Boolean);
      return out(rows.map((x) => `${rows.length > 1 ? `${x.s.label.replace('Wheat, US ', '')} ` : ''}US$${thousands(x.p[1])}/t`).join(' · ') + ` (${fmtMonth(m)})`, m, P, 'World Bank Commodity Markets (Pink Sheet), monthly prices',
        `${rows.map((x) => `${x.s.label}: ${x.s.spec}`).join('; ')}. Monthly average, nominal.${brk ? ` The quote changed basis in ${fmtMonth(brk.month)}.` : ''}`);
    },
  };

  // { state: 'ok', value, date, source, licence, context? } | { state: 'flagged', note } | { state: 'none' }.
  // A flagged source wins over any data still on disk (the fetcher keeps the old file on a FLAG).
  function reading(id, data, commodity, manifest) {
    const fn = READINGS[id];
    if (!fn) return { state: 'none' };
    const flagged = (SOURCES[id] || []).map((s) => manifest?.sources?.[s]).filter((e) => e && e.status === 'flag');
    if (flagged.length) {
      const note = flagged.map((e) => e.note).filter(Boolean).join(' ');
      return { state: 'flagged', note: note || 'source flagged on the last fetch (see Data and method)' };
    }
    const r = fn(data || {}, commodity);
    return r ? { state: 'ok', ...r } : { state: 'none' };
  }

  globalThis.AgriDrivers = { READINGS, SOURCES, reading, stocksToUse };
})();
