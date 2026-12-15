# Agriculture page (`agri.html`): design

Date: 2026-12-09. Status: draft, written by Claude from J.'s direction. J. reviews the PR.

## 1. Intent

J. wants the most comprehensive and impressive commodity software he can build from open data,
including creative use of open Earth-observation (EO) data. This repo already has two globe pages
(oil in `index.html`, LNG in `lng.html`). This design adds a third: **seaborne agricultural trade**,
built like the LNG page and tied to the same 2026 disruptions.

The page answers, for a reader who knows little about the agricultural trade: where grain,
oilseeds and fertiliser come from and go to, what 2026 broke (Hormuz, Panama, the Black Sea,
the Red Sea, trade policy), and what you can see of it right now from open data and satellites.

Decided with J. (2026-12-09):
- A new page in this repo, not a separate globe in `agri-trade-flows` (which stays private).
- J. handed every other choice to Claude ("go ahead with what you think is best").

Claude's calls, which J. can overturn in review:
- **Scope:** soybeans, corn (maize), wheat, plus fertiliser (urea/ammonia, potash, phosphate) as a
  second layer. Softs (coffee, cocoa, sugar) and rice are out (container-heavy or thinly traded;
  a later page).
- **The site is renamed "Commodity Trade Flows"** in the shared top nav and README title. The repo
  name stays.

## 2. Goals, non-goals, anti-goals

Goals:
1. A globe with export hubs, import hubs, chokepoints and 30–40 sourced trade legs across the four
   commodity groups, with a commodity filter and a **2025 baseline / 2026** scenario toggle.
2. Charts at the LNG page's standard: exporters/importers, prices (incl. fertiliser), freight,
   chokepoint traffic, river levels.
3. Three EO features: crop health vs normal, a drought/vegetation anomaly map on the globe, and
   ships waiting at anchor counted from Sentinel-1 radar.
4. A voyage calculator for bulk grain (Panama vs Cape, Red Sea, Bosporus, Hormuz) on sourced
   route rates and tolls.
5. Every number cited, licences respected, estimates marked ≈.
6. Repeatable fetch scripts so the data can be refreshed by hand or by a later routine.

Non-goals:
- No server, database or login. The site stays static on GitHub Pages.
- No UN Comtrade, IGC, Baltic Exchange or IFA figures on the page (licences; see §5).
- No refactor of `lng.js`/`app.js` into a shared module in this change (see §4).
- No soy nowcast numbers from `agri-trade-flows` (private repo, Comex CC BY-ND, PortWatch terms).
  A link can come later if J. publishes it.
- No scheduled refresh routine in this change; J. decides on one after review.

Anti-goals (failure even if it "works"):
- An uncited number, or a figure published against its licence.
- A globe so crowded it is unreadable at the default view.
- Any regression on `index.html` or `lng.html`, or failing CI.
- Anything reaching the live site before J. merges.

## 3. Constraints

- Static site, D3 7.9.0, no build step. The smoke test only allows external requests to d3,
  topojson-client and world-atlas (served from `node_modules` in tests). **All EO images must be
  committed files under `data/`**, never hot-linked.
- A weekly refresh routine commits to `main`, touching `data/lng.json`, `data/disruptions.json` and
  the top of `docs/BUILD_LOG.md`. This work must not edit `data/lng.json` or `data/disruptions.json`;
  new data goes in new files.
- `scripts/validate.mjs` reads enum consts from `lng.js` as text. Don't rename them.
- Work on branch `agri-page`; PR to `main`; **only J. merges** (merging publishes).
- Never commit raw downloads or keys. Commit fetch scripts and their small derived outputs.
- PortWatch: non-commercial use with attribution, no bulk automated download: small aggregated
  queries only (chokepoint daily series). Panama Canal Authority: cite on a non-commercial page,
  no data re-hosting beyond quoted figures.

## 4. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| A. New `agri.html` + `agri.js` copied from `lng.html`/`lng.js`, LNG-specific parts replaced | Fast, zero risk to existing pages; duplicates ~700 lines of globe code (already duplicated between app.js and lng.js) | **Chosen** |
| B. First extract `globe-core.js`, then build agri on it and move lng onto it | Cleaner; touches the most-tested file and validate.mjs's text parsing; delays the page | Later, separate PR |
| C. Globe inside the private `agri-trade-flows` dashboard | Private, can use nowcast; no disruption context, duplicated globe | Rejected by J. (option 1 chosen) |

## 5. Data sources and licence rules

Spike-checked 2026-12-09 with real fetches. Full notes (URLs, sample values, FLAGs) are in J.'s
private repo: `~/code/agri-trade-flows/docs/recon/2026-12-09/` (four `recon-*.md` files plus EO spike
scripts). They contain Comtrade figures and must **not** be copied into this public repo.

| Use | Source | Licence | Rule |
|---|---|---|---|
| Country exports/imports/production by crop, MY 2024/25–2026/27 | USDA FAS PSD bulk CSV | CC BY 4.0 / US public domain | Primary for exporter/importer tables |
| Brazil flows by destination | Comex Stat API | CC BY-ND 3.0 | Show figures **exactly as returned** (one partner, one product, one year); no own sums or regroupings |
| EU import flows by partner | Eurostat Comext | reuse with acknowledgement | Find the live licence URL before citing |
| US exports by destination | USDA GATS API | public domain | Needs a free api.data.gov key (J. to obtain); fallback FAOSTAT 2024 |
| Other bilateral flows (Argentina, Australia, Canada, Russia, Ukraine) | FAOSTAT detailed trade matrix (2024) | CC BY 4.0 | Label the year; importer-reported for Russia |
| Fertiliser trade by country | FAOSTAT Fertilizers by Product (to 2024); USGS MCS 2026 | CC BY 4.0; public domain | Gulf urea share: "about a third (FAO: 30–35%)"; Russia+Belarus ≈ 33% of potash exports |
| Monthly prices | World Bank Pink Sheet (to 2026M11) | CC BY 4.0 | Fetcher scrapes the current file link; footnote basis changes (soy complex Jan 2025, urea Mar 2022, KCl Jan 2020) |
| Ocean freight, export inspections, barge rates, bunker | USDA AMS agtransport (Socrata, no key) + weekly GTR PDF | public domain; rates are third-party (O'Neil etc.) republished by USDA | Attribute USDA and the underlying provider |
| Chokepoint traffic incl. dry bulk | IMF PortWatch chokepoints | non-commercial, attribution | Small aggregated queries; daily → weekly/monthly |
| Panama draft/slots/tolls | Panama Canal Authority notices and tariff | cite only | Quoted figures with dates |
| River levels | NOAA/NWS (Memphis stage), USGS (discharge, St. Louis), INA Argentina (Rosario, 1884–) | public domain; INA no licence statement | INA: show with attribution and flag the missing licence in the sources list |
| Black Sea Grain Initiative 2022–23 | UN JCC data via HDX CSV | CC BY | Historical layer/chart |
| 2026 events | Agencies (FAO, USDA, IFPRI, ITC/WTO/UNCTAD, ACP) and Reuters/AP as reported | cite per event | ~35 events found; each needs a URL |
| Crop health | NOAA STAR VHI per province (weekly, 1982–) + global 4 km GeoTIFF | public domain ("experimental") | Mask to cropland |
| Anomaly maps | Copernicus Global Drought Observatory WMS (`fpanv`, `smang`, `rdria`) | CC BY 4.0 | Precomputed PNGs committed |
| US drought | US Drought Monitor API (numeric FIPS) | free with credit line | Side chart for Corn Belt states |
| Ships at anchor | Sentinel-1 GRD via Microsoft Planetary Computer (anonymous token) | Copernicus free/open | Credit "Contains modified Copernicus Sentinel data 2026"; counts are all ship types |

Excluded: UN Comtrade (redistribution restricted; cross-checking only), IGC (permission needed),
AMIS (no terms), Baltic Exchange (licensed), IFASTAT (members only), GEOGLAM Crop Monitor images
(no licence: link only), Global Fishing Watch (CC BY-NC + token).

FLAG rule (this repo's and J.'s convention): a source that 404s, comes back empty or changes shape
is logged in the build log and the dependent element is hidden or marked stale; no guessed
endpoints, no silent fallbacks.

## 6. The page

Layout follows `lng.html`: header with KPIs, globe left with side panel right, numbered sections
below, shared top nav (Oil · LNG · **Agriculture**).

### 6.1 Globe
- **Commodity filter:** All · Soy · Corn · Wheat · Fertiliser. Legs and hubs coloured by commodity
  (four distinct hues, colour-blind-safe, consistent with the existing palette rules).
- **Export hubs:** Brazil (Santos, Paranaguá, Rio Grande, Itaqui, Arc Norte/Barcarena), US Gulf,
  US PNW, Argentina Up-River (Rosario), Black Sea (Novorossiysk, Odesa/Chornomorsk/Pivdennyi,
  Constanța), Rouen, Vancouver, Western Australia; fertiliser: Gulf urea/ammonia (Mesaieed/QAFCO,
  Jubail, Sur, Ruwais), Baltic potash (St Petersburg, Ust-Luga, Klaipėda), Vancouver potash,
  Morocco phosphate (Jorf Lasfar), Saudi phosphate (Ras Al-Khair).
- **Import hubs:** China (Dalian/Qingdao/Shanghai area), Japan, South Korea, Southeast Asia, Egypt,
  Turkey, Mexico (Veracruz), EU (Rotterdam/Spain), Saudi Arabia, Iran, India, Brazil (fertiliser
  imports at Paranaguá), US (fertiliser imports at NOLA).
- **Legs:** 30–40, each with commodity, tonnes, year, source, via-chokepoints, ≈ where estimated.
  **Fertiliser legs (Claude's call):** there is no publishable bilateral fertiliser matrix (FAOSTAT
  has none; Comtrade is excluded). So a fertiliser leg carries tonnes only when an importer-side
  publishable source gives it (Brazil imports via Comex, shown as returned; EU imports via Eurostat;
  US imports via USDA/Census-derived public data if found). Otherwise it is a `kind: "direction"`
  leg: drawn thinner and dashed, labelled "main trade direction", no tonnes, sourced to the
  exporter's FAOSTAT total and the share statements. Fertiliser hubs show FAOSTAT 2024 export
  totals. The schema allows missing tonnes only on `direction` legs.
  Overland flows (US→Mexico corn by rail, intra-EU) are excluded or shown as a note. Each leg says
  whether its figure is exporter- or importer-reported.
- **Scenario toggle 2025 / 2026:** 2026 reroutes US Gulf→China soy via the Cape (Panama, from late
  July), marks Gulf fertiliser legs halted (Hormuz), Black Sea legs disrupted, Red Sea legs via Cape.
  2026 volumes only where sourced; otherwise status change without a number.
- **Chokepoints:** reuse the LNG set plus the Bosporus and Kerch Strait; each with dry-bulk transits
  from PortWatch (sparkline 2023–2026) and its 2026 status.
- **EO layer switcher:** None · Crop health (VHI) · Vegetation anomaly (GDO) · Soil-moisture
  anomaly (GDO). Rasters drawn on a canvas under the SVG via `projection.invert`, at reduced
  resolution while dragging.
- **Region markers:** ~15 crop regions (Mato Grosso, Paraná, Goiás, Rio Grande do Sul, Iowa,
  Illinois, Nebraska, Kansas, Buenos Aires, Córdoba, Santa Fe, Ukraine south/centre, Russia
  Krasnodar/Rostov, Western Australia, Saskatchewan) coloured by VHI vs the 1982–2025 same-week mean.
- **Anchorage markers:** 5 ports (Santos, Paranaguá, Rosario/Up-River, Novorossiysk, Chornomorsk)
  with the latest Sentinel-1 ship count and its trend.

### 6.2 Side panel
Tabs: Legs · Hubs · Chokepoints · Regions · Events. Same list/detail/search/keyboard behaviour as
LNG. Region detail shows the VHI time series for this season vs normal. Anchorage detail shows the
count series and a small quicklook image.

### 6.3 Sections below the globe
1. **The chain:** field → elevator → river/rail → port → ship → crusher/feed mill/flour mill, with
   where each commodity is grown, when it ships (Brazil Feb–Jul soy, US Sep–Jan, etc.).
2. **Who exports, who imports:** PSD tables per crop (bars, table view), MY 2024/25 and 2025/26.
3. **Prices:** Pink Sheet monthly since 2020 for soy, maize, wheat, urea, DAP, KCl, with 2026 events
   annotated. Plus a **fertiliser affordability ratio** (urea $/t ÷ maize $/t) since 2000.
4. **Freight:** USDA US Gulf vs PNW → Japan rates since 2015 (monthly), the latest weekly fixtures
   table (US Gulf/Brazil/River Plate → China/Indonesia), and the Gulf–PNW spread.
5. **Chokepoints:** PortWatch weekly dry-bulk transits for Panama, Suez/Bab el-Mandeb, Bosporus,
   Hormuz, 2023–2026, against 2023 baseline; Black Sea Grain Initiative 2022–23 volumes.
6. **Rivers:** Mississippi (St. Louis stage history + Memphis discharge; NWS keeps only ~30 days
   of Memphis stage) and Paraná at Rosario against their
   historical ranges by day of year.
7. **Crop health from space:** VHI this season vs normal for the region list; US Drought Monitor
   share of Corn Belt states in drought.
8. **Ships waiting at anchor (radar):** Sentinel-1 counts per port, last ~6 months, with method and
   caveats (all ship types; one pass every ~6 days; false positives near coast).
9. **Voyage calculator:** pick an origin hub and a destination; toggle Panama, Suez/Red Sea,
   Bosporus, Hormuz; shows distance, days, $/t freight (from sourced route rates where they exist,
   else distance-scaled from the nearest sourced rate, marked ≈), canal tolls (ACP tariff for
   Panama). Ship size, speed and daily hire are labelled user inputs with sourced defaults where
   available, otherwise clearly marked as assumptions.
10. **Origin switch: US vs Brazil soy to China (Claude's call, narrowed):** no open, licensed
    Brazil FOB price exists, so the card compares only what separates the two origins on the way to
    China: freight ($/t, USDA fixtures: US Gulf, PNW, Brazil → China), the Panama toll or the extra
    Cape days, and China's tariff on US soy. It is a snapshot (latest week) plus the freight series,
    not a delivered-price series. The tariff history 2025–26 is a sourced step series the builder
    researches (each level with a URL); the card says plainly that FOB prices are not compared.
11. **2026 timeline**, primer, glossary and units (bushels ↔ tonnes, MY definitions).

### 6.4 Shared behaviour
Deep links (`#leg=`, `#hub=`, `#choke=`, `#region=`, `#port=`, `#event=`, `#commodity=`,
`#layer=`, `#scenario=`, voyage `#from=&to=&open=`), search, table view under every chart, print
briefing, phone layout at 390 px, dark theme with the existing CSS variables.

### 6.5 Events and chokepoint status (Claude's call)
The agri page keeps its **own** 2026 events and chokepoint statuses in `data/agri.json`. It does
not read `data/disruptions.json` or `data/lng.json`, which the weekly routine rewrites on `main`;
a routine commit must never be able to break agri CI. Agri events cite their own sources; where an
event is shared (Hormuz closure, Red Sea, Panama), its date and wording match the energy pages at
the time of writing. The drift risk is accepted and goes to the follow-up refresh routine (§11).

## 7. Data pipeline

- `scripts/agri/` holds fetchers, one per source, each writing a small derived JSON into
  `data/agri/` and appending to a manifest (`data/agri/manifest.json`: source, URL, fetched_at,
  rows, licence). Node `.mjs` for HTTP/JSON/CSV sources (same toolchain as the site).
- EO processing (GeoTIFF → PNG, Sentinel-1 detection) needs Python: `scripts/eo/` with its own
  `requirements.txt` (numpy, rasterio, pystac-client, planetary-computer, Pillow). Outputs:
  `data/agri/eo/*.png` (≤ 200 kB each) and `data/agri/eo/*.json`.
- Hand-curated content (hubs, legs, events, primer text) lives in `data/agri.json`, with `source`
  on every item, as `lng.json` does.
- `npm run agri:fetch` runs the Node fetchers; `npm run agri:eo` the Python ones. Neither runs in CI
  (network). CI runs validation and smoke tests on the committed outputs.
- Raw downloads go to a gitignored `data/agri/raw/`.

## 8. Tests

- `validate.mjs`: `validateAgri` with the same rules as LNG (required keys, ISO dates, lat/lon,
  unique ids/slugs, every leg's path points exist, via ∈ chokepoints, every event/leg/table has a
  source, exporter tables match PSD totals, router reaches every export→import hub pair, US Gulf →
  China has no route with Panama and the Cape both closed, etc.) plus schema checks for each
  `data/agri/*.json` and image size limits.
- `smoke.mjs`: `testAgri` and `testAgriUx` at both viewports, mirroring `testLng`/`testLngUx`
  (no console errors, no non-allowed external requests, label overlap ≤ 3, no horizontal overflow,
  each tab, filter, scenario, layer switcher, voyage, deep links, search, table views, print).
- Fetcher unit tests run on small committed fixtures where the licence allows (PSD, Pink Sheet,
  USDA, PortWatch aggregates); no Comex/Comtrade fixtures beyond what's published on the page.
- `topNav()` checks all three pages are linked.

## 9. Delivery

**One PR (Claude's call).** All phases land on branch `agri-page`, which merges `origin/main`
regularly (the weekly routine commits there). A draft PR opens after phase 1 so J. can look early;
J. merges once at the end, which ships the page, the nav link and the site rename together.
Phases are internal checkpoints: each leaves the branch working and tests green:
1. Page skeleton, globe, hubs, legs, chokepoints, filter, scenario, side panel, nav, validator, smoke.
2. Fetchers + charts: PSD tables, prices + affordability, freight, events/timeline.
3. Chokepoint traffic (PortWatch) and rivers.
4. EO: VHI regions + raster, GDO layers, Drought Monitor chart.
5. EO: Sentinel-1 anchorage counts.
6. Voyage calculator and origin-switch card.
7. Polish: deep links, search, print, table views, phone pass, README section + screenshots,
   `docs/AGRI_BRIEFING.md` (one-page sourced explainer, like `BRIEFING.md`).

## 10. Left to the builder

Exact visual design within the existing style; label-placement rules; which 30–40 legs (largest
seaborne flows that a publishable source supports); chart styling; the Sentinel-1 detection
threshold and land masks (validated against quicklooks); how stale data is shown.

## 11. Open items for J.

1. **api.data.gov key** (free, sign-up with an email) for USDA GATS US-export flows. Without it,
   US legs use FAOSTAT 2024 and say so.
2. **Merge** of the `agri-page` PR (publishes to the live site).
3. Whether to add the agri data to a weekly refresh routine after review.
