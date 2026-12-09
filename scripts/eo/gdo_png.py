"""Vegetation and soil-moisture anomaly rasters (Task 11): Copernicus EMS Global Drought Observatory (GDO) WMS ->
data/agri/eo/gdo_fpanv.png and gdo_smang.png.

For each layer:
1. GetCapabilities gives the layer's time extent ("start/end/P10D"); the end is the newest 10-day map.
2. GetMap at 1024x512, EPSG:4326, BBOX -180,-90,180,90, CROP=land (sea transparent), TIME = that date
   (params as documented on https://drought.emergency.copernicus.eu/data/wms-service).
3. The PNG is a 4-bit palette with seven classes of standardised anomaly (GDO's legend, GetLegendGraphic):
   <= -2, -2 to -1.5, -1.5 to -1, -1 to 1, 1 to 1.5, 1.5 to 2, >= 2. Each GDO class colour is mapped back to its class
   and recoloured with the page's anomaly ramp (the same clay brown -> warm white -> blue-violet as the VHI markers:
   brown = less vegetation activity / drier than normal), opacity growing away from the normal class.
   A palette colour not in the class table is a changed source: FLAG.
Licence: CC BY 4.0 (JRC Data Catalogue; EC reuse notice: "reuse is authorised, provided the source is acknowledged").
"""
import io
import re
import sys

import numpy as np
from PIL import Image

import common
from common import Flag
from vhi_png import RAMP, ALPHA_NEUTRAL, ALPHA_END, hex_rgb

WMS = 'https://drought.emergency.copernicus.eu/api/wms'
CAPS = f'{WMS}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetCapabilities'
GETMAP = (f'{WMS}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&SRS=EPSG:4326&BBOX=-180,-90,180,90&WIDTH=1024&HEIGHT=512'
          '&STYLE=&FORMAT=image/png&CROP=land&LAYERS={layer}&TIME={date}')
LICENCE = 'CC BY 4.0 (Copernicus Emergency Management Service, JRC)'
CLASSES = ['≤ −2', '−2 to −1.5', '−1.5 to −1', '−1 to 1', '1 to 1.5', '1.5 to 2', '≥ 2']
# GDO class colours, lowest class first (GetLegendGraphic for each layer, checked 2026-12-09)
LAYERS = {
    'fpanv': {'colors': ['#d73063', '#fc8d95', '#fee0c7', '#ffffff', '#afed51', '#4ba600', '#136f00'],
              'name': 'fAPAR anomaly (VIIRS)',
              'label': 'Vegetation anomaly: fAPAR vs its long-term mean for the same 10 days, in standard deviations'},
    'smang': {'colors': ['#b35806', '#f1a340', '#fee0b6', '#ffffff', '#d1e5f0', '#67a9cf', '#2166ac'],
              'name': 'Soil Moisture Index Anomaly',
              'label': 'Soil moisture anomaly vs the long-term mean for the same 10 days, in standard deviations'},
}


def class_colors():
    """Page colours for the seven classes: the ramp sampled at -1, -2/3 ... 1 (RGB interpolation, as d3)."""
    stops = np.array([hex_rgb(c) for c in RAMP], float)
    ts = np.linspace(-1, 1, 7)
    rgb = np.stack([np.round(np.interp(ts, [-1, 0, 1], stops[:, ch])) for ch in range(3)], 1).astype(int)
    alpha = ALPHA_NEUTRAL + (ALPHA_END - ALPHA_NEUTRAL) * np.abs(ts)
    return ['#%02x%02x%02x' % tuple(c) for c in rgb], rgb, np.round(255 * alpha).astype(np.uint8)


def latest_date(caps, layer):
    m = re.search(rf'<Name>{layer}</Name>.*?<Extent name="time"[^>]*>([^<]+)</Extent>', caps, re.S)
    if not m:
        raise Flag(f'GetCapabilities has no time extent for layer {layer} (source shape changed?)')
    end = m.group(1).split('/')[1] if '/' in m.group(1) else m.group(1).split(',')[-1]
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', end.strip()):
        raise Flag(f'unexpected time extent for {layer}: {m.group(1)}')
    return end.strip()


def recolour(png_bytes, gdo_colors):
    im = Image.open(io.BytesIO(png_bytes))
    if im.size != common.SIZE or im.mode != 'P':
        raise Flag(f'GDO image is {im.mode} {im.size}, expected a paletted 1024x512 PNG')
    idx = np.array(im)
    pal = im.getpalette()
    trns = im.info.get('transparency')
    _, rgb, alpha = class_colors()
    want = {c: i for i, c in enumerate(gdo_colors)}
    out = np.zeros(idx.shape + (4,), np.uint8)
    for v in np.unique(idx):
        hexc = '#%02x%02x%02x' % tuple(pal[3 * v:3 * v + 3])
        hit = idx == v
        if v == trns:
            continue  # sea / outside land
        if hexc not in want:
            raise Flag(f'GDO palette colour {hexc} ({int(hit.sum())} px) is not one of the seven legend classes (legend changed?)')
        k = want[hexc]
        out[hit, :3] = rgb[k]
        out[hit, 3] = alpha[k]
    return out


def build_for(layer):
    def build():
        caps = common.fetch(CAPS).decode('utf8', 'replace')
        date = latest_date(caps, layer)
        url = GETMAP.format(layer=layer, date=date)
        rgba = recolour(common.fetch(url), LAYERS[layer]['colors'])
        cols, _, _ = class_colors()
        return {'rgba': rgba, 'date': date,
                'legend': {'min': -2, 'max': 2, 'colors': cols, 'classes': CLASSES, 'label': LAYERS[layer]['label']},
                'source': f'Copernicus Emergency Management Service, Global Drought Observatory (GDO), {LAYERS[layer]["name"]}, '
                          f'10-day map {date}, https://drought.emergency.copernicus.eu',
                'url': url}
    return build


if __name__ == '__main__':
    codes = [common.run(f'eo_gdo_{layer}', f'gdo_{layer}', LICENCE, build_for(layer)) for layer in LAYERS]
    sys.exit(max(codes))
