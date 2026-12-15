# Grain, soy and fertiliser by sea in 10 minutes

*A one-page explainer built from the numbers in this repo's data files (`data/agri.json` and
`data/agri/*.json`), as of 9 Dec 2026. Each figure names its source in brackets. **≈** marks an estimate;
"computed here" marks arithmetic on published figures. Links open the matching view of the tool.*

---

## 1. Three crops, a few exporters

Most of the world's seaborne grain and oilseed trade comes from a handful of origins [USDA FAS PSD Online,
Nov 2026 release, marketing year 2025/26, million tonnes of exports; CC BY 4.0]:

| Crop | Top exporters | Top importers |
|---|---|---|
| Soybeans | Brazil **114.5**, United States **41.2**, Argentina 9.0 | China **113**, EU 14, Argentina 7.5 |
| Corn | United States **87.1**, Argentina **45**, Brazil 38 | Mexico 26.2, EU 20, Japan 15.7 |
| Wheat | Russia **48**, EU **31.7**, Canada 29.7, United States 24.7 | Egypt 15.2, Indonesia 13.0, Algeria 8.7 |

China alone takes about the same soy tonnage that Brazil exports (computed here from the table).
Brazil and the US are in opposite seasons: Brazil plants in September–October and harvests from January
to April, the US plants in spring and harvests in the fall [USDA ERS, EIB-262:
https://www.ers.usda.gov/sites/default/files/_laserfiche/publications/108176/EIB-262.pdf].
→ [Santos, Brazil's biggest soy port](../agri.html#hub=santos) ·
[Mato Grosso, its main soy region](../agri.html#region=mato-grosso)

## 2. The biggest flow: Brazilian soy to China

Brazil shipped **29.5 Mt** of soybeans to China through the port of Santos alone in 2025 [Comex Stat, MDIC
Brazil, CC BY-ND 3.0, figure as returned by the API]. US exports of soybeans to China were **27.1 Mt** in 2024
(all US ports; most load in the Gulf) [FAOSTAT Detailed Trade Matrix 2024, CC BY 4.0; exporter-reported].
No source gives a 2026 annual figure for this leg, so the 2024 one stays on the map.
→ [Brazil to China soy](../agri.html#leg=brazil-china-soy) ·
[US Gulf to China soy](../agri.html#leg=us-china-soy)

## 3. Fertiliser runs the other way, and through Hormuz

The Gulf supplies roughly a third of world urea exports (FAO: 30–35% in recent years) and 20–30% of
ammonia [FAO Information Note, 15 Mar 2026: https://openknowledge.fao.org/server/api/core/bitstreams/1aafb5d8-39d1-481a-b1f8-25facaec3051/content].
FAOSTAT's own 2024 count, which is a floor because it carries little for Iran, is 14.0 of 51.3 Mt, or
27.3% [FAOSTAT Fertilizers by Product, CC BY 4.0].
→ [Fertiliser legs only](../agri.html#commodity=fert) ·
[Strait of Hormuz](../agri.html#choke=hormuz) ·
[The day it closed](../agri.html#event=strait-of-hormuz-closes)

## 4. What 2026 changed

- **Hormuz** has been effectively closed since 28 Feb 2026, reopened briefly in June, and Gulf fertiliser
  shipments were largely halted again by September [FAO note above; IFPRI via CGIAR, 18 Sep 2026].
- **Panama** cut its Neopanamax draft from 3 Jul, and daily transits were down to 32 in late September
  [Panama Canal Authority notice of 20 Aug 2026; USDA AMS Grain Transportation Report, 1 Oct 2026]. On 9 Nov it
  eased to 34 slots and a 50 ft draft [USDA AMS GTR, 19 Nov 2026]. All US Gulf soybeans inspected for China in
  October went round the Cape, and the last US Gulf grain cargo for China to transit Panama left in late July
  [USDA AMS GTR, 19 Nov 2026].
  → [Panama](../agri.html#choke=panama) · [US Gulf soy rerouted](../agri.html#event=us-gulf-soy-for-china-goes-round-the-cape)
- **Black Sea** ship calls were suspended in July and two grain ships were hit near Odesa on 26 Nov
  [Al-Monitor, Jul 2026; Baird Maritime (Reuters), 26 Nov 2026].
  → [Turkish straits](../agri.html#choke=turkish)

## 5. What a tonne of soy costs on the way to Shanghai

USDA AMS publishes quarterly cost breakdowns for soybeans delivered to Shanghai: farm value, truck, barge or rail
to the port, and ocean freight [USDA AMS Transportation Services Division, agtransport.usda.gov datasets
g9w7-d2kh and j7xv-dz9h; public domain]. The page shows each figure as published for four routes. US landed
cost is the sum of the farm value and the total transportation figure (computed here); a step a route does not
use reads "not used on this route". The figure "incl. tariff" is an estimate (≈): landed cost × (1 + China's
tariff rate), on US routes with the rate on US soy and on Brazil routes with the inferred 3% base rate, shown
only for quarters after the page's tariff series starts on 10 Mar 2025.
→ [Mato Grosso to Santos by rail](../agri.html#route=br-mt-santos-rail) · [Mato Grosso to Santarem](../agri.html#route=br-mt-santarem)

## 6. What moves prices

A soy, corn or wheat price settles where many forces meet: weather and crop health, yields and planted area,
stocks, China's feed demand and biofuels, fertiliser and energy costs, freight and chokepoints, tariffs and the
Brazilian real. Some chains close into feedback loops. High prices call for more planting, which raises supply
and pulls prices back (balancing). A dearer fertiliser price means less is applied and yields can suffer, which
tightens stocks and lifts crop prices, and dearer crops raise demand for fertiliser and so its price
(reinforcing); energy is an outside input to that loop, through the cost of making nitrogen fertiliser. The page maps these with + (same direction) and − (opposite direction) arrows and shows
each driver's latest reading from its data (energy: World Bank Pink Sheet; exchange rate: FRED DEXBZUS; stocks
and production: USDA PSD). It teaches the structure only: it does not say which way prices will go, and
there is no score.
→ [The Brazilian real driver](../agri.html#driver=fx) · [Fertiliser price driver](../agri.html#driver=fert)

## 7. Where to look for stress

Rivers (the Mississippi and the Paraná), crop health from satellite (NOAA VHI, labelled experimental),
and ships waiting outside ports, counted from Sentinel-1 radar (all ship types, one pass about every six
days: a snapshot, not a queue).
→ [Ships at anchor near Santos](../agri.html#port=santos)

*Sources and licences for every file are listed in the page's "Data and method" section and in the
[README](../README.md). Built with an AI coding agent (Claude) and checked against the cited sources.*
