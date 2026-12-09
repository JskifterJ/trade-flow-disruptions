"""Crop health raster (Task 11): NOAA STAR weekly global Vegetation Health Index -> data/agri/eo/vhi.png.

1. The newest VHP.G04.C07.j01.P{YYYY}{WWW}.VH.VHI.tif in STAR's Blended_VH_4km/geo_TIFF folder (no auth, ~32 MB
   Float32, 0.036 deg, lon -180..180, lat 75.024..-55.152, fill -9999). Kept in data/agri/raw/eo/ (gitignored).
2. Block-averaged to the page's 1024x512 equirectangular grid (-180..180 x 90..-90) with rasterio, valid 0..100 only.
3. Masked to cropland: NASA GIBS rendering of SEDAC "Global Agricultural Lands: Croplands, 2000" (Ramankutty et al.),
   decoded with GIBS's own colour map back to the cropland fraction; cells with >= CROP_MIN cropland are kept.
   Without the mask deserts would show as permanent stress (recon-eo.md section 1).
4. Coloured with the page's VHI marker ramp (agri.js vhiScale: clay brown -> warm white -> blue-violet), here over
   VHI 20..80 centred on 50; opacity grows with the distance from 50 so near-normal cropland stays faint.
The layer date is the Monday of the file's week (the same convention as data/agri/vhi.json).
Licence: NOAA STAR work of the US Government, public domain (labelled experimental by STAR).
"""
import datetime as dt
import re
import sys
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject

import common
from common import Flag

DIR = 'https://www.star.nesdis.noaa.gov/pub/corp/scsb/wguo/data/Blended_VH_4km/geo_TIFF/'
FILE_RE = re.compile(r'VHP\.G04\.C07\.j01\.P(\d{4})(\d{3})\.VH\.VHI\.tif')
CROP_WMS = ('https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap'
            '&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=1024&HEIGHT=512&FORMAT=image/png&TRANSPARENT=true'
            '&LAYERS=Agricultural_Lands_Croplands_2000')
CROP_CMAP = 'https://gibs.earthdata.nasa.gov/colormaps/v1.3/Agricultural_Lands_Croplands_2000.xml'
CROP_MIN = 0.11  # share of the cell that is cropland: everything above GIBS's lowest (0.10-0.11) class
# vhiScale in agri.js (smoke test checks layers.json against it): low, neutral, high
RAMP = ['#a0654a', '#ebe6e0', '#7370b8']
VHI_MIN, VHI_MID, VHI_MAX = 20, 50, 80
ALPHA_NEUTRAL, ALPHA_END = 0.3, 1.0
SOURCE = (f'NOAA STAR Blended Vegetation Health Product, weekly 4 km VHI (Kogan et al.; experimental) {DIR} ; '
          'cropland mask: Ramankutty et al. 2010, Global Agricultural Lands: Croplands, 2000, NASA SEDAC '
          'https://doi.org/10.7927/H4C8276G (imagery from NASA GIBS)')
LICENCE = ('public domain (NOAA STAR, US Government work; STAR labels it experimental); cropland mask: free use with '
           'attribution (SEDAC use constraints)')


def hex_rgb(h):
    return [int(h[i:i + 2], 16) for i in (1, 3, 5)]


def colourise(t, valid):
    """t in -1..1 (clamped) -> RGBA uint8 on RAMP with RGB interpolation (as d3.interpolateRgb); alpha from |t|."""
    t = np.clip(np.nan_to_num(t), -1, 1)
    stops = np.array([hex_rgb(c) for c in RAMP], float)
    rgba = np.zeros(t.shape + (4,), np.uint8)
    for ch in range(3):
        rgba[..., ch] = np.round(np.interp(t, [-1, 0, 1], stops[:, ch]))
    alpha = ALPHA_NEUTRAL + (ALPHA_END - ALPHA_NEUTRAL) * np.abs(t)
    rgba[..., 3] = np.where(valid, np.round(255 * alpha), 0)
    rgba[~valid, :3] = 0
    return rgba


def latest_file(listing):
    found = sorted({(int(y), int(w)) for y, w in FILE_RE.findall(listing)})
    if not found:
        raise Flag(f'no VHP...VH.VHI.tif files listed at {DIR} (source shape changed?)')
    y, w = found[-1]
    return f'VHP.G04.C07.j01.P{y}{w:03d}.VH.VHI.tif', y, w


def week_monday(year, week):
    jan4 = dt.date(year, 1, 4)
    return jan4 - dt.timedelta(days=jan4.weekday()) + dt.timedelta(weeks=week - 1)


def to_grid(tif):
    """VHI GeoTIFF -> (512, 1024) float array on the page grid, NaN where no valid data."""
    with rasterio.open(tif) as src:
        if src.crs is None or src.crs.to_epsg() != 4326 or src.count != 1:
            raise Flag(f'{tif.name}: expected one band in EPSG:4326, got {src.count} band(s) in {src.crs}')
        b = src.bounds
        if abs(b.left + 180) > 0.1 or abs(b.right - 180) > 0.1 or b.top > 90 or b.bottom < -90:
            raise Flag(f'{tif.name}: unexpected bounds {tuple(round(v, 3) for v in b)}')
        a = src.read(1).astype('float32')
        a[(a < 0) | (a > 100)] = np.nan  # fill -9999 and anything off the 0..100 scale
        out = np.full((512, 1024), np.nan, 'float32')
        reproject(a, out, src_transform=src.transform, src_crs=src.crs, src_nodata=np.nan,
                  dst_transform=from_bounds(-180, -90, 180, 90, 1024, 512), dst_crs='EPSG:4326', dst_nodata=np.nan,
                  resampling=Resampling.average)
    return out


def cropland_fraction(png_bytes, cmap_xml):
    """GIBS cropland PNG + its colour map XML -> (512, 1024) cropland fraction (0 where transparent)."""
    cmap = {}
    for m in re.finditer(r'<ColorMapEntry ([^>]*)/>', cmap_xml):
        at = dict(re.findall(r'(\w+)="([^"]*)"', m.group(1)))
        if at.get('transparent') == 'false' and 'value' in at:
            r, g, b = map(int, at['rgb'].split(','))
            cmap[(r << 16) | (g << 8) | b] = float(re.match(r'\[([-\d.]+)', at['value']).group(1))
    if len(cmap) < 50:
        raise Flag(f'cropland colour map has {len(cmap)} classes, expected ~90 (source shape changed?)')
    import io
    im = Image.open(io.BytesIO(png_bytes)).convert('RGBA')
    if im.size != common.SIZE:
        raise Flag(f'cropland image is {im.size}, expected {common.SIZE}')
    a = np.array(im)
    key = (a[..., 0].astype(np.int64) << 16) | (a[..., 1].astype(np.int64) << 8) | a[..., 2]
    opaque = a[..., 3] > 0
    frac = np.zeros(key.shape, 'float32')
    known = np.zeros(key.shape, bool)
    for k, v in cmap.items():
        hit = opaque & (key == k)
        frac[hit] = v
        known |= hit
    unknown = (opaque & ~known).sum()
    if unknown > 0.005 * max(opaque.sum(), 1):
        raise Flag(f'cropland image has {unknown} pixels in colours not in the GIBS colour map (source changed?)')
    return frac


def build():
    listing = common.fetch(DIR).decode('latin-1')
    name, year, week = latest_file(listing)
    url = DIR + name
    raw = common.RAW / 'eo'
    raw.mkdir(parents=True, exist_ok=True)
    tif = raw / name
    if not tif.exists():
        data = common.fetch(url, timeout=300)
        tmp = tif.with_suffix('.part')
        tmp.write_bytes(data)
        tmp.replace(tif)
    vhi = to_grid(tif)
    crop = cropland_fraction(common.fetch(CROP_WMS), common.fetch(CROP_CMAP).decode('utf8'))
    valid = np.isfinite(vhi) & (crop >= CROP_MIN)
    if valid.sum() < 5000:
        raise Flag(f'only {valid.sum()} cropland cells with VHI (expected tens of thousands)')
    t = (vhi - VHI_MID) / (VHI_MAX - VHI_MID)
    print(f'{name}: {int(np.isfinite(vhi).sum())} cells with VHI, {int(valid.sum())} on cropland >= {CROP_MIN:.0%}')
    return {
        'rgba': colourise(t, valid),
        'date': week_monday(year, week).isoformat(),
        'legend': {'min': VHI_MIN, 'max': VHI_MAX, 'colors': RAMP,
                   'label': f'Vegetation Health Index on cropland (0-100; 50 about normal, under 40 stress), week {year}-W{week:02d}'},
        'source': SOURCE,
        'url': f'{url} ; {CROP_WMS} ; {CROP_CMAP}',
    }


if __name__ == '__main__':
    sys.exit(common.run('eo_vhi', 'vhi', LICENCE, build))
