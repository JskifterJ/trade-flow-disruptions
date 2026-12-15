# Agriculture Chain and Price-Drivers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn section 1 of `agri.html` into an LNG-style, USDA-sourced "trace a tonne" value chain, and add a new section 2, a causal-loop diagram of what moves soy, corn and wheat prices, with each driver's latest reading and a link to its evidence.

**Architecture:** Same static stack as the agri page. New fetched data in `data/agri/soycost.json` and `data/agri/fx.json`, extended `prices.json` and `psd.json`; hand-curated diagram structure in `data/agri.json` `drivers`. Pure logic in two new classic scripts, `agri-chain.js` (`globalThis.AgriChain`) and `agri-drivers.js` (`globalThis.AgriDrivers`), loaded before `agri.js` and unit-tested with `vm.runInNewContext` like `agri-voyage.js`. Rendering stays in `agri.js`.

**Tech Stack:** D3 7.9.0 (CDN), Node 22 (`node --test`), Playwright 1.56.1 smoke tests. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-agri-chain-drivers-design.md`. Earlier plan and its conventions: `docs/superpowers/plans/2026-12-09-agri-page.md`.

## Global Constraints

- Work on branch `agri-next` (stacked on `agri-page`, PR #4). At the start of each task: `git fetch && git merge origin/agri-page` (never rebase, never force-push). Never push to `main` or `agri-page`. Only J. merges.
- Never edit `data/lng.json`, `data/disruptions.json`, `lng.js`, `lng.html`, `index.html`.
- Every number on the page has a source string with a URL, a date and a licence; estimates are marked `≈` and say "estimate".
- No forecast, no price-direction call, no composite score. Driver readings use neutral styling: no up/down arrows on readings, no red/green, no verdict text. (Spec: Non-goals, Anti-goals.)
- Steps a route doesn't use show "not used on this route", never `$0`.
- The USDA figures are shown exactly as published; the only arithmetic on them is: US landed = farm_value + total_transportation (labelled "sum of USDA figures"), and "≈ incl. tariff" = landed × (1 + rate/100) (labelled estimate).
- FLAG rule unchanged: a source that 404s, returns empty, or changes shape → fetcher exits non-zero via `fetchOrFlag`, manifest `status: "flag"`, old derived file kept, FLAG line in `docs/BUILD_LOG.md`. No guessed endpoints, no silent try/except. An unmapped or vanished route is a FLAG.
- Licences: USDA AMS = "Public domain (US government work, USDA AMS Transportation Services Division)"; FRED DEXBZUS = "Public domain (Board of Governors of the Federal Reserve System, H.10, via FRED)"; World Bank and PSD as today.
- Only external requests allowed in the smoke test stay d3, topojson-client, world-atlas. Raw downloads go to `data/agri/raw/` (gitignored).
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Push `agri-next` after each task (plain push).
- Each task appends a dated entry at the bottom of today's section of `docs/BUILD_LOG.md` (the weekly routine writes the top).
- Phone breakpoint: ≤ 600 px. No horizontal overflow at 390 px.

## Review Focus

1. **A route has no figure for the chosen quarter** (`#route=us-davenport&quarter=2026Q2`, US series ends 2025 Q4). Expect: steps show "no USDA figure for this quarter", charts still draw, no `NaN`/`$0`, no console error. Test: `chain.test.mjs › stepCosts returns null steps for a missing quarter` (Task 4) and smoke deep-link case (Task 5).
2. **A quarter before the tariff series starts** (series starts 2025-03-10). Expect: tariff line reads "tariff not shown for this quarter (the page's tariff series starts 10 Mar 2025)" and no "incl. tariff" figure. Test: `chain.test.mjs › tariffAt returns null before the series` (Task 4).
3. **The calculator has every passage closed** (no open us-gulf → china-east route). Expect: the US ocean step says "no open route in the calculator", no `Infinity`. Test: `chain.test.mjs › oceanDelta with no route` (Task 4) and smoke (Task 5).
4. **A driver's source file is missing or flagged** (e.g. `fx.json` absent, manifest `status: "flag"`). Expect: that node shows "no reading (source flagged, see method)", the diagram still renders. Test: `drivers.test.mjs › reading for a flagged source` (Task 6).
5. **Phone width with a deep link** (`#driver=fx` at 390 px). Expect: diagram swaps to cards, the fx card is open and scrolled into view, no horizontal overflow. Test: smoke phone case (Task 7).

---

## Data shapes (shared)

`data/agri/soycost.json` (Task 1):
```
{ source, licence, asOf "YYYY-MM-DD" (last quarter-end in data), fetchedAt,
  destination: "Shanghai, China",
  routes: { <routeId>: { label, origin, port, mode: "barge"|"truck"|"rail"|"arco-norte", dataset: "g9w7-d2kh"|"j7xv-dz9h",
                         quarters: [ { q: "YYYYQn", truck, barge, rail, ocean, farm, transport, landed, landedIsSum: bool } ] } } }
```
Missing step fields are `null` (never 0). Route ids: `us-davenport`, `br-mt-santos-truck`, `br-mt-santos-rail`, `br-mt-santarem`.

`data/agri/fx.json` (Task 3): `{ source, licence, asOf, fetchedAt, series: { brlPerUsd: { label, unit: "BRL per USD", basis: "monthly mean of daily noon buying rates", points: [["YYYY-MM", n]] } } }`

`data/agri/prices.json` gains series `brent`, `ng_europe`, `ng_us` (Task 2), same shape as existing series.

`data/agri/psd.json` crops gain (Task 2): `balance: { world|<country name>: { production, endingStocks, areaHarvested, domesticConsumption, each {year: n} } }` with units in `balanceUnits` { mt: "million tonnes", area: "million hectares" }. Countries: soy/corn = United States, Brazil, Argentina, China; wheat = European Union, Russia, Ukraine, Canada, Australia, United States, China.

`data/agri.json` `drivers` (Task 6):
```
{ nodes: [ { id, label, x, y, text, how, reading: <readingId>|null, link: "#section-id", commodities?: [..] } ],
  edges: [ { from, to, sign: "+"|"-", text } ],
  loops: [ { id, label, kind: "balancing"|"reinforcing", path: [nodeId...], text } ] }
```

---

### Task 1: USDA AMS soybean cost fetcher

**Files:**
- Create: `scripts/agri/soycost.mjs`, `scripts/agri/soycost.test.mjs`, `scripts/agri/fixtures/soycost-us.json`, `scripts/agri/fixtures/soycost-br.json` (a few real rows each, including a misspelt route name), `data/agri/soycost.json` (from a real run)
- Modify: `scripts/agri/run-all.mjs` (add `soycost`), `scripts/validate.mjs` (export `validateSoyCost`, `run('agri/soycost.json', validateSoyCost)`), `scripts/agri/derived.test.mjs` (good file passes; mutations fail), `data/agri/manifest.json`

**Interfaces:**
- Consumes: `fetchOrFlag`, `DATA` from `lib.mjs`.
- Produces: `export const ROUTES` (id → {label, origin, port, mode, dataset, names: string[] accepted source spellings}); `export function parseSoyCost(usRows, brRows) → soycost object` (throws on an unmapped required route or a route with no quarter in the last four of its dataset); `export function run()`.

- [ ] **Step 1: Write failing tests** in `soycost.test.mjs`:
  - `parseSoyCost maps US Davenport → Shanghai`: from fixture, `routes['us-davenport'].quarters.at(-1)` equals `{ q: '2025Q4', truck: 16.31, barge: 34.13, rail: null, ocean: 55.32, farm: 376.26, transport: 105.76, landed: 482.02, landedIsSum: true }` (landed rounded to 2 dp).
  - `parseSoyCost reads Brazil landed as published`: a `br-mt-santos-truck` row keeps `landed` from `landed_cost`, `landedIsSum: false`, `barge: null`.
  - `accepted misspellings map to one route` (e.g. `"North MT - Santos by truck"` and a spacing variant).
  - `Hamburg rows and unmapped routes are ignored`.
  - `throws when a route is missing` → message contains `br-mt-santarem`.
  - `throws when a route's newest quarter is older than the dataset's last four` → message contains `stale`.
  - `quarters are strictly ascending and unique`.
- [ ] **Step 2: Run** `node --test scripts/agri/soycost.test.mjs` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `soycost.mjs`. Fetch both datasets via the Socrata JSON API with `$limit=5000` (`https://agtransport.usda.gov/resource/g9w7-d2kh.json`, `https://agtransport.usda.gov/resource/j7xv-dz9h.json`), filter destination Shanghai, map names with `ROUTES[*].names` (exact match after collapsing whitespace), quarter from `year`+`quarter`. Use `fetchOrFlag` with `url: [us, br]` so a failure keeps the old file.
- [ ] **Step 4: Run** `node --test scripts/agri/soycost.test.mjs` — Expected: PASS.
- [ ] **Step 5: Add `validateSoyCost(D)`** in `validate.mjs`: the four route ids present; each quarter `q` matches `/^\d{4}Q[1-4]$/`, ascending; numbers ≥ 0 or null; `landed ≈ farm + transport` within 0.05 when `landedIsSum`; `source`, `licence`, `asOf` present. Add good-file and three mutation cases (`missing route`, `quarter out of order`, `landed mismatch`) to `derived.test.mjs`.
- [ ] **Step 6: Run** `node scripts/agri/soycost.mjs && npm run validate && npm run test:unit` — Expected: `data/agri/soycost.json` written with four routes, US last quarter 2025Q4, Brazil last quarter ≥ 2026Q2; all checks pass.
- [ ] **Step 7: Commit** `feat(agri): USDA AMS soybean transport cost fetcher` and push.

### Task 2: Energy prices and PSD balance sheets

**Files:**
- Modify: `scripts/agri/prices.mjs` (`SERIES` gains `brent` {header 'Crude oil, Brent', group 'energy'}, `ng_europe` {header 'Natural gas, Europe'}, `ng_us` {header 'Natural gas, US'}; units as the sheet gives: $/bbl, $/mmbtu), `scripts/agri/prices.test.mjs`, `scripts/agri/psd.mjs`, `scripts/agri/psd.test.mjs`, `scripts/agri/fixtures/` (extend PSD fixture with the new attributes), `scripts/validate.mjs` (`validatePinkSheet` accepts per-series `unit`; `validatePsd` checks `balance`), `data/agri/prices.json`, `data/agri/psd.json`, `data/agri/manifest.json`
- Test: the two test files, `derived.test.mjs`

**Interfaces:**
- Produces: `prices.json` series `brent`, `ng_europe`, `ng_us` each with its own `unit`; `psd.json` `crops.<crop>.balance` and top-level `balanceUnits` (shape above). Existing keys unchanged (the page must render exactly as before).

- [ ] **Step 1: Write failing tests:** `prices.test.mjs › energy series parsed with their own units` (fixture row → `brent.unit === '$/bbl'`, `ng_us.unit === '$/mmbtu'`); `psd.test.mjs › balance sheet for world and listed countries` (world soy `endingStocks['2025/26']` equals the fixture value; China present for all three crops; `areaHarvested` unit million ha), and `psd.test.mjs › missing Ending Stocks attribute throws` (message contains `Ending Stocks`).
- [ ] **Step 2: Run** `npm run test:unit` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** PSD attributes: `Production`, `Ending Stocks`, `Area Harvested`, `Domestic Consumption`; PSD units are 1000 MT and 1000 HA → divide by 1000. Pink Sheet: the parser already reads headers; add the series and pass `unit` through.
- [ ] **Step 4: Run** `npm run test:unit` — Expected: PASS.
- [ ] **Step 5: Run** `node scripts/agri/prices.mjs && node scripts/agri/psd.mjs && npm test` — Expected: data refreshed, validate and the whole smoke suite pass unchanged (1508+ checks, 0 failures).
- [ ] **Step 6: Commit** `feat(agri): energy prices and PSD balance sheets` and push.

### Task 3: BRL per USD fetcher

**Files:**
- Create: `scripts/agri/fx.mjs`, `scripts/agri/fx.test.mjs`, `scripts/agri/fixtures/dexbzus.csv`, `data/agri/fx.json`
- Modify: `scripts/agri/run-all.mjs`, `scripts/validate.mjs` (`validateFx`), `scripts/agri/derived.test.mjs`, `data/agri/manifest.json`

**Interfaces:**
- Produces: `export function parseFredCsv(text, { from = '2015-01' }) → fx object` (shape above); `export function run()`.

- [ ] **Step 1: Write failing tests:** `monthly mean of daily values` (fixture: Dec 2026 values 5.6163 and 5.6746 → `["2026-12", 5.6455]`, 4 dp); `"." rows (holidays) skipped`; `wrong header throws` (message contains `DEXBZUS`); `a month with no valid day is omitted`.
- [ ] **Step 2: Run** `node --test scripts/agri/fx.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** with `fetchOrFlag` on `https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXBZUS`. If FRED refuses the request, that is a FLAG: record it and stop (no other endpoint).
- [ ] **Step 4: Run** `node --test scripts/agri/fx.test.mjs` — Expected: PASS.
- [ ] **Step 5: Run** `node scripts/agri/fx.mjs && npm run validate && npm run test:unit` — Expected: `fx.json` written, monthly points from 2015-01 to the current month; all pass.
- [ ] **Step 6: Commit** `feat(agri): BRL per USD from FRED` and push.

### Task 4: Chain logic (`agri-chain.js`)

**Files:**
- Create: `agri-chain.js`, `scripts/agri/chain.test.mjs`
- Modify: `agri.html` (load `agri-chain.js` before `agri.js`)

**Interfaces:**
- Consumes: `soycost.json` shape; `data/agri.json` `tariffs` shape.
- Produces `globalThis.AgriChain`:
  - `commonQuarters(soycost, routeIds) → string[]` ascending quarters where every listed route has a quarter entry.
  - `stepCosts(route, q) → { q, farm, truck, barge, rail, ocean, landed, landedIsSum } | null` (null when the route has no entry for q).
  - `quarterEnd(q) → "YYYY-MM-DD"`.
  - `tariffAt(series, dateIso) → { ratePct, from, source } | null` (null before the first entry).
  - `withTariff(landed, ratePct) → number` (2 dp).
  - `oceanDelta({ allOpenUsdT, currentUsdT, closed }) → { kind: 'none' } | { kind: 'noroute' } | { kind: 'extra', usdT, closed: string[] }` (`none` when the difference ≤ 0.005).

- [ ] **Step 1: Write failing tests** in `chain.test.mjs` (load with `vm.runInNewContext`, as `voyage.test.mjs` does):
  - `commonQuarters` on the real `data/agri/soycost.json`: last element `'2025Q4'`.
  - `stepCosts returns null steps for a missing quarter`: `stepCosts(us, '2026Q2') === null`.
  - `stepCosts us 2025Q4` equals the Task 1 values.
  - `quarterEnd('2025Q4') === '2025-12-31'`, `quarterEnd('2026Q1') === '2026-03-31'`.
  - `tariffAt returns null before the series`: `tariffAt(chinaOnUsSoy, '2024-12-31') === null`.
  - `tariffAt` on the day a rate starts returns that rate (use the `2025-11-10` entry), and the day before returns the previous one.
  - `withTariff(482.02, 13) === 544.68`.
  - `oceanDelta with no route`: `{allOpenUsdT: 40, currentUsdT: null, closed: ['panama','cape']}` → `{kind:'noroute'}`; `{40, 40, []}` → `{kind:'none'}`; `{40, 52.5, ['panama']}` → `{kind:'extra', usdT: 12.5, closed:['panama']}`.
- [ ] **Step 2: Run** `node --test scripts/agri/chain.test.mjs` — Expected: FAIL.
- [ ] **Step 3: Implement** `agri-chain.js` as a classic script assigning `globalThis.AgriChain` (no DOM, no d3).
- [ ] **Step 4: Run** `npm run test:unit` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(agri): chain logic` and push.

### Task 5: The visual chain (section 1)

**Files:**
- Modify: `agri.html` (section `#chain`: route switch `#chain-route` segmented control, quarter `<select id="chain-q">`, `<div class="chain" id="chain-steps">` replacing the `<ol>`, `<div class="charts" id="chain-charts">`; CSS for steps, icons and arrows, phone stacking), `agri.js` (`renderChain()`, `chainCharts()`, `chainOceanNote()`, hooks from `renderVoyage()`, hash keys `route` and `quarter`), `data/agri.json` (`primer.chain` texts edited per step; each step gains `link` and `linkText`), `scripts/validate.mjs` (each chain step has `link` that is an `id` in `agri.html`), `tests/smoke.mjs` (`testAgriChain(vp)`, add to the run list and to `SMOKE_ONLY` names)

**Interfaces:**
- Consumes: `AgriChain` (Task 4); `routeBetween`, `modelCost`, `VOY`, `ALL_OPEN` in `agri.js`; `D.tariffs`; `soycost.json`.
- Produces: `state.chainRoute` (route id, default `us-davenport`), `state.chainQ` (quarter, default last common quarter); `chainOceanNote()` called at the end of `renderVoyage()`.

Step layout (six steps, icon + text + cost line + evidence link), in this order and with these links: Field → `#crophealth`; Truck/elevator → `#origin` (Brazil truck costs) ; River or rail → `#rivers`; Port → `#anchorage`; Ship → `#freight` (plus `#traffic`, `#voyage` in the same line); Crusher/mill and China → `#prices` and `#origin`. The last step shows landed cost, the tariff line from `tariffAt(series for the route's country, quarterEnd(q))`, and the "≈ incl. tariff" estimate. The US ocean step's calculator note: `oceanDelta` from `modelCost(routeBetween('us-gulf','china-east', ALL_OPEN)).freightUsdT` vs the same with `VOY.open`; text "+$X/t calculator estimate with <passage names> closed".

- [ ] **Step 1: Write the failing smoke test** `testAgriChain(vp)`:
  - default view: `#chain-steps .step` count 6, each with an `svg.ico`; route `us-davenport`, quarter `2025Q4`; farm step text contains `$376.26`; last step contains `$482.02`, `sum of USDA figures`, `13%`, `≈ $544.68`.
  - switch to `br-mt-santos-truck`: barge step text contains `not used on this route`; no step text matches `/\$0\.00|NaN|undefined|Infinity/`.
  - every `#chain-steps a[href^="#"]` target exists in the DOM.
  - calculator: click `#voy-2026` (halted passages closed) or uncheck Panama; US ocean step shows `calculator estimate` and `Panama`; uncheck every passage → ocean step shows `no open route in the calculator`.
  - deep links: `#route=br-mt-santarem` selects that route; `#route=us-davenport&quarter=2026Q2` shows `no USDA figure for this quarter` and the charts still have their `svg`; `#route=nope` falls back to the default without console errors.
  - `#chain-charts .chart` count 2, each with `.asof` containing an ISO date.
  - phone: steps stack vertically, no horizontal overflow (`noOverflow`).
- [ ] **Step 2: Run** `SMOKE_ONLY=agri-chain npm run smoke` — Expected: FAIL.
- [ ] **Step 3: Implement** `renderChain()` and `chainCharts()` in `agri.js`. Icons are inline SVG in the `lng.js` `renderChain` style (viewBox `0 0 120 46`, class `ico`), drawn with the agri palette. Charts: stacked bars per route for `state.chainQ` (segments truck/barge/rail/ocean, legend), and a line per route of `transport` over all quarters; both use the page's existing chart helpers, tooltips with source.
- [ ] **Step 4: Run** `SMOKE_ONLY=agri-chain npm run smoke` — Expected: PASS at both viewports.
- [ ] **Step 5: Run** `npm test` — Expected: all suites pass.
- [ ] **Step 6: Look at** `tests/screenshots/*chain*` (desktop and phone); fix overlap or cramped text.
- [ ] **Step 7: Commit** `feat(agri): visual trace-a-tonne value chain` and push.

### Task 6: Driver structure and readings (`agri-drivers.js`)

**Files:**
- Create: `agri-drivers.js`, `scripts/agri/drivers.test.mjs`
- Modify: `data/agri.json` (`drivers`), `scripts/validate.mjs` (`validateDrivers` inside `validateAgri`), `scripts/agri/validate-cases.test.mjs` (mutation cases), `agri.html` (load `agri-drivers.js` before `agri.js`)

**Interfaces:**
- Consumes: `prices.json`, `psd.json` (`balance`), `fx.json`, `freight.json`, `rivers.json`, `vhi.json`, `usdm.json`, `chokepoints.json`, `manifest.json`, `D.tariffs`.
- Produces `globalThis.AgriDrivers`:
  - `READINGS`: map readingId → `(data, commodity) → { value: string, date: "YYYY-MM-DD"|"YYYY-MM"|"YYYY/YY", source, context?: string } | null`. Reading ids: `vhi`, `usdm`, `stocksToUse`, `production`, `area`, `chinaUse`, `urea`, `energy`, `freight`, `chokepoints`, `rivers`, `tariff`, `fx`, `price`.
  - `reading(id, data, commodity, manifest) → { state: 'ok', ...} | { state: 'flagged', note } | { state: 'none' }`.
  - `stocksToUse(balance, year) → number` (ending stocks ÷ domestic consumption, as a %, 1 dp).

Node set (the builder may merge or split, and records why in the BUILD_LOG): `price` (centre), `stocks`, `production`, `yields`, `weather`, `area`, `demand` (China feed, biofuels), `fert`, `energy`, `freight` (freight and chokepoints), `rivers`, `tariffs`, `fx`, `biofuel` (`reading: null`, "not measured on this page"). Loops at least: `supply-response` (balancing: price → area → production → stocks → price), `input-costs` (energy → fert → yields → production), `logistics` (rivers → freight → delivered cost → price at destination → origin switch). Every edge has `sign` and a one-line `text`; every factual sentence in `text`/`how` that states a number carries a source in the node.

- [ ] **Step 1: Write failing tests** in `drivers.test.mjs`:
  - `stocksToUse` on a fixture balance (endingStocks 120, consumption 400 → `30.0`).
  - `every node with a reading id has a READINGS function`, and `reading` returns `state: 'ok'` for each against the committed data (all crops where `commodities` allows).
  - `reading for a flagged source`: manifest with `fx.status = 'flag'` → `{ state: 'flagged' }` with the manifest note; `fx` data `undefined` → `flagged` or `none`, never throws.
  - `readings carry no direction words`: no returned `value`/`context` matches `/\b(bullish|bearish|up|down|rise|fall)\b/i`.
  - Validator mutation cases (in `validate-cases.test.mjs`): edge to an unknown node → `unknown node`; edge sign `"x"` → `sign`; loop path through two nodes without an edge between them → `loop`; node `link` not an id in `agri.html` → `link`.
- [ ] **Step 2: Run** `npm run test:unit` — Expected: FAIL.
- [ ] **Step 3: Implement** `agri-drivers.js` and the `drivers` data; extend the validator.
- [ ] **Step 4: Run** `npm run test:unit && npm run validate` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(agri): price-driver structure and readings` and push.

### Task 7: The drivers diagram (new section 2)

**Files:**
- Modify: `agri.html` (new `<section id="drivers">` "What moves prices" after `#chain`: commodity segment `#drv-commodity`, loop buttons `#drv-loops`, `<svg id="drv-svg">`, `<div id="drv-cards">` for phones, `<div id="drv-detail" aria-live="polite">`; CSS), `agri.js` (`renderDrivers()`, `selectDriver(id)`, `highlightLoop(id)`, hash key `driver`, search index gains drivers), `tests/smoke.mjs` (`testAgriDrivers(vp)`)

**Interfaces:**
- Consumes: `AgriDrivers` and `D.drivers` (Task 6).
- Produces: `state.driver` (node id | null), `state.drvCommodity` (`soy`|`corn`|`wheat`, default `soy`).

- [ ] **Step 1: Write the failing smoke test** `testAgriDrivers(vp)`:
  - desktop: `#drv-svg g.node` count equals `D.drivers.nodes.length`; `#drv-svg path.edge` count equals edges; each edge has a visible `+` or `−` mark.
  - clicking each node fills `#drv-detail` with a reading (date matches `/\d{4}/`) or the text `not measured on this page`, plus a link whose target exists.
  - clicking loop `supply-response` gives exactly its path's nodes class `on`; others dimmed.
  - switching commodity to `wheat` changes the `stocks` reading text; structure (node count) unchanged.
  - no element inside `#drivers` has computed colour red-ish or green-ish on reading text, and no reading text matches `/bullish|bearish|↑|↓/` (anti-goal check).
  - `#driver=fx` opens the fx card; `#driver=nope` is ignored without console errors.
  - phone (390 px): `#drv-svg` hidden, `#drv-cards .card` count equals nodes, grouped under loop headings; `#driver=fx` opens and scrolls to the fx card; `noOverflow` passes.
- [ ] **Step 2: Run** `SMOKE_ONLY=agri-drivers npm run smoke` — Expected: FAIL.
- [ ] **Step 3: Implement.** Fixed coordinates from `D.drivers.nodes[*].x,y` in a scaled `viewBox`; curved edges with arrowheads and a sign glyph at the midpoint; hover shows the edge `text`; node colours from the site palette only (neutral for readings).
- [ ] **Step 4: Run** `SMOKE_ONLY=agri-drivers npm run smoke` — Expected: PASS at both viewports.
- [ ] **Step 5: Run** `npm test` — Expected: all suites pass.
- [ ] **Step 6: Look at** `tests/screenshots/*drivers*`; fix label overlaps (`labelOverlaps` ≤ 0 inside the diagram).
- [ ] **Step 7: Commit** `feat(agri): price-drivers diagram` and push.

### Task 8: Docs, method section and screenshots

**Files:**
- Modify: `agri.html` method section (sources and licences for USDA AMS, FRED, the new Pink Sheet and PSD series), `README.md` (agri part: chain and drivers in a few lines, new sources), `docs/AGRI_BRIEFING.md` (two short sections), `docs/AGRI_NEXT.md` (status: built, pending J.'s review), `tests/smoke.mjs` (`testAgriDocs` README shots for chain and drivers: `docs/img/agri-chain.jpg`, `docs/img/agri-drivers.jpg`), `docs/BUILD_LOG.md`

- [ ] **Step 1: Write the failing check** in `testAgriDocs`: method section lists `agtransport.usda.gov`, `DEXBZUS`; README references `docs/img/agri-chain.jpg` and `docs/img/agri-drivers.jpg` and both files exist.
- [ ] **Step 2: Run** `SMOKE_ONLY=agri-docs npm run smoke` — Expected: FAIL.
- [ ] **Step 3: Write** the docs and generate shots with `npm run shots`.
- [ ] **Step 4: Run** `npm test` — Expected: all pass.
- [ ] **Step 5: Commit** `docs(agri): chain and drivers in README, briefing and method` and push.
