"""Ships at anchor (Task 12): Sentinel-1 radar vessel counts over five grain-port anchorages ->
data/agri/anchorage.json and one quicklook per port, data/agri/eo/anchor-<id>.png (latest pass, <= 60 kB).

Source: Copernicus Sentinel-1 GRD (IW mode, VV) from Microsoft Planetary Computer. No account:
1. STAC search (POST .../api/stac/v1/search, collection sentinel-1-grd) over each anchorage ring from data/agri.json
   for the last WINDOW_DAYS; if a port has fewer than MIN_PASSES passes (revisit differs by orbit), the window is
   extended to EXTENDED_DAYS for that port and the file says so.
2. One scene per pass (platform, orbit direction, date) whose footprint holds the whole ring.
3. An anonymous SAS token (.../api/sas/v1/token/sentinel-1-grd) signs the COG URL; only the ring's window is read
   (HTTP range requests on the COG, never the whole scene). Pixel <-> lon/lat from the scene's GCPs.
4. Detection (count_vessels / detect): 5x5 boxcar despeckle of VV intensity, in dB; the sea reference is the median
   of the window's open-water pixels; a pixel is bright if it is threshold_db above it; connected bright blobs of
   min_px..max_px pixels are vessels. Land (Natural Earth 10 m land, clipped per port and committed as
   scripts/eo/anchorage_land.geojson, grown by coast_buffer_m) and GRD no-data are excluded; a vessel counts if its
   centre is inside the anchorage ring.
Counts are large ships of every type (bulkers, tankers, container ships), one snapshot per pass: not a queue length.
Licence: Copernicus Sentinel data are free, full and open (Delegated Regulation (EU) No 1159/2013, legal notice in licence_for()); credit
"Contains modified Copernicus Sentinel data <year of the newest pass>". Natural Earth: public domain.
FLAG rule as in common.py: any source failure (STAC, token, COG read, a port with no passes) leaves the old outputs,
marks the manifest entry "flag", appends a FLAG line to docs/BUILD_LOG.md and exits 1.

Usage: python scripts/eo/anchorage.py            # refresh counts and quicklooks
       python scripts/eo/anchorage.py --land     # rebuild anchorage_land.geojson from Natural Earth (one-off)
"""
import datetime as dt
import hashlib
import io
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import common
from common import Flag

SOURCE_ID = 'sentinel1_anchorage'
STAC = 'https://planetarycomputer.microsoft.com/api/stac/v1/search'
TOKEN = 'https://planetarycomputer.microsoft.com/api/sas/v1/token/sentinel-1-grd'
COLLECTION = 'https://planetarycomputer.microsoft.com/dataset/sentinel-1-grd'
NE_LAND = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson'
LAND_FILE = Path(__file__).with_name('anchorage_land.geojson')
AGRI = common.ROOT / 'data/agri.json'
PATHS = {'eo': common.EO, 'out': common.ROOT / 'data/agri/anchorage.json', 'manifest': common.PATHS['manifest'],
         'log': common.PATHS['log']}
WINDOW_DAYS, EXTENDED_DAYS, MIN_PASSES = 183, 365, 10
QUICKLOOK_MAX = 60_000
QUICKLOOK_WIDTH = 480
MAX_PX = 5000
# Detection parameters, tuned by eye on each port's quicklooks (docs/BUILD_LOG.md, Task 12 entry).
DEFAULT = {'threshold_db': 10.0, 'peak_db': 15.0, 'min_px': 15, 'max_px': MAX_PX, 'coast_buffer_m': 300}
PORT_PARAMS = {'rosario': {'water': 'sar', 'coast_buffer_m': 80}}
# Bump when the detection or masking code changes in a way that alters counts: it invalidates every cached count.
METHOD_VERSION = 1


def credit_for(date):
    """The Copernicus credit line; the year is that of the newest pass ("YYYY-MM-DD" or a year)."""
    return f'Contains modified Copernicus Sentinel data {str(date)[:4]}'


def licence_for(credit):
    return ('Copernicus Sentinel data: free, full and open access (Delegated Regulation (EU) No 1159/2013; legal notice '
            'https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice); '
            f'credit "{credit}"; land mask Natural Earth 10 m land, public domain')


def cache_key(prm, ring, land_bytes):
    """Identity of everything a stored count depends on: parameters, anchorage ring, land-mask file, detection code."""
    h = hashlib.sha256()
    h.update(json.dumps([METHOD_VERSION, prm, ring], sort_keys=True, separators=(',', ':')).encode())
    h.update(hashlib.sha256(land_bytes).digest())
    return h.hexdigest()[:16]


def cached_counts(old_port, key):
    """Stored {scene id: count} of a port, only when it was counted under the same cache key; else nothing is reused."""
    if (old_port or {}).get('cacheKey') != key:
        return {}
    return {p['scene']: p['count'] for p in old_port.get('passes', []) if 'scene' in p}
SOURCE = (f'Copernicus Sentinel-1 GRD (IW, VV) via Microsoft Planetary Computer {COLLECTION} ; '
          'land mask: Natural Earth 10 m land https://www.naturalearthdata.com')
METHOD = ('Bright radar targets on open water inside each anchorage ring: 5x5 boxcar despeckle of VV intensity, '
          'connected areas threshold_db above the median of open water in the scene window, min_px to max_px pixels '
          '(10 m pixels) whose brightest pixel is at least peak_db above it, '
          'land (Natural Earth 10 m, grown by coast_buffer_m) excluded; one count per satellite pass.')


def params_for(port_id):
    return {**DEFAULT, **PORT_PARAMS.get(port_id, {})}


# ------------------------------------------------------------------ detection
def despeckled_db(vv):
    """VV amplitude (GRD DN) -> 5x5 boxcar of intensity, in dB (relative)."""
    i = np.asarray(vv, np.float32) ** 2
    return 10 * np.log10(np.maximum(ndimage.uniform_filter(i, 5), 1))


def detect(vv, land_mask, threshold_db, min_px, max_px=MAX_PX, peak_db=None):
    """Bright blobs on open water -> list of (row, col) centres. GRD no-data (0) counts as excluded, like land.
    A blob is the connected area threshold_db over the open-water median; with peak_db, its brightest pixel must also
    be peak_db over it (ships are 20-40 dB over calm sea; rain cells and surface fronts are diffuse, ~10-14 dB)."""
    vv = np.asarray(vv, np.float32)
    excl = np.asarray(land_mask, bool) | ndimage.binary_dilation(vv <= 0, iterations=3)
    sea = ~excl
    if sea.sum() < 100:
        return []
    db = despeckled_db(vv)
    med = np.median(db[sea])
    bright = (db > med + threshold_db) & sea
    lab, n = ndimage.label(bright)
    if n == 0:
        return []
    idx = range(1, n + 1)
    sizes = ndimage.sum(bright, lab, idx)
    peaks = ndimage.maximum(db, lab, idx) - med
    keep = [i + 1 for i, (s, pk) in enumerate(zip(sizes, peaks)) if min_px <= s <= max_px and (peak_db is None or pk >= peak_db)]
    return [tuple(map(float, c)) for c in ndimage.center_of_mass(bright, lab, keep)] if keep else []


def count_vessels(vv: np.ndarray, land_mask: np.ndarray, threshold_db: float, min_px: int) -> int:
    """Number of vessel-like bright blobs on water (see detect)."""
    return len(detect(vv, land_mask, threshold_db, min_px))


def otsu(values, bins=256):
    """Threshold that best splits values into two classes (Otsu 1979)."""
    hist, edges = np.histogram(values, bins=bins)
    mids = (edges[:-1] + edges[1:]) / 2
    w0 = np.cumsum(hist)
    w1 = w0[-1] - w0
    m0 = np.cumsum(hist * mids) / np.maximum(w0, 1)
    m1 = (np.sum(hist * mids) - np.cumsum(hist * mids)) / np.maximum(w1, 1)
    return float(mids[np.argmax(w0 * w1 * (m0 - m1) ** 2)])


def sar_water(vv, erode_px, min_area=5000, max_hole=MAX_PX):
    """Open water seen by the radar itself, for a river anchorage that a land map cannot resolve (Rosario: Natural
    Earth's land covers the Parana). Dark pixels (Otsu split of the despeckled dB), speckle opened away, large bodies
    only, ship-sized holes filled (a ship anchored in the river is a hole in the water; an island is a bigger one and
    stays land), then shrunk by erode_px so the banks and ships moored against them stay out."""
    vv = np.asarray(vv, np.float32)
    db = despeckled_db(vv)
    valid = vv > 0
    water = (db < otsu(db[valid])) & valid
    water = ndimage.binary_opening(water, iterations=2)
    lab, n = ndimage.label(water)
    if n:
        sizes = ndimage.sum(water, lab, range(1, n + 1))
        water = np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s >= min_area])
    holes = ndimage.binary_fill_holes(water) & ~water
    lab, n = ndimage.label(holes)
    if n:
        sizes = ndimage.sum(holes, lab, range(1, n + 1))
        water |= np.isin(lab, [i + 1 for i, s in enumerate(sizes) if s <= max_hole])
    return ndimage.binary_erosion(water, iterations=erode_px) if erode_px else water


# ------------------------------------------------------------------ geometry
def in_ring(x, y, ring):
    """Point in polygon (ray casting); ring is [[x, y], ...]."""
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            inside = not inside
    return inside


def ring_inside(ring, outer):
    """Every vertex of ring inside outer (enough for a small ring in a near-convex scene footprint)."""
    return all(in_ring(x, y, outer) for x, y in ring)


def pick_scenes(features, ring):
    """STAC items -> one IW VV scene per pass (platform, orbit direction, UTC date) whose footprint holds the whole
    ring, oldest first: [{date, id, href, datetime}]."""
    seen, out = set(), []
    for f in sorted(features, key=lambda f: (f['properties']['datetime'], f['id'])):
        p = f['properties']
        if p.get('sar:instrument_mode') != 'IW' or 'VV' not in p.get('sar:polarizations', []) or 'vv' not in f.get('assets', {}):
            continue
        g = f.get('geometry') or {}
        polys = [g['coordinates']] if g.get('type') == 'Polygon' else g.get('coordinates', []) if g.get('type') == 'MultiPolygon' else []
        if not any(ring_inside(ring, poly[0]) for poly in polys):
            continue
        key = (p.get('platform'), p.get('sat:orbit_state'), p['datetime'][:10])
        if key in seen:
            continue
        seen.add(key)
        out.append({'date': p['datetime'][:10], 'datetime': p['datetime'], 'id': f['id'], 'href': f['assets']['vv']['href']})
    return out


def local_affine(xy, row0, col0, h, w):
    """Least-squares affine (pixel col, row -> lon, lat) for a window, fitted to xy(rows, cols) on a 6x6 grid.
    Over a few tens of km the GCP warp is affine to well under a pixel."""
    from affine import Affine
    rr, cc = np.meshgrid(np.linspace(0, h, 6), np.linspace(0, w, 6), indexing='ij')
    lon, lat = xy(rr.ravel() + row0, cc.ravel() + col0)
    A = np.column_stack([cc.ravel(), rr.ravel(), np.ones(rr.size)])
    (a, b, c), *_ = np.linalg.lstsq(A, np.asarray(lon, float), rcond=None)
    (d, e, f), *_ = np.linalg.lstsq(A, np.asarray(lat, float), rcond=None)
    return Affine(a, b, c, d, e, f)


def pixel_metres(t, lat):
    """Mean pixel size in metres of an affine in degrees at latitude lat."""
    kx, ky = 111_320 * math.cos(math.radians(lat)), 110_540
    return math.sqrt(abs((t.a * kx) * (t.e * ky) - (t.b * kx) * (t.d * ky)))


def clip_ring(ring, box):
    """Sutherland-Hodgman clip of a ring to box (xmin, ymin, xmax, ymax); [] if nothing is left."""
    xmin, ymin, xmax, ymax = box
    edges = [(lambda p: p[0] >= xmin, lambda p, q: (xmin, p[1] + (q[1] - p[1]) * (xmin - p[0]) / (q[0] - p[0]))),
             (lambda p: p[0] <= xmax, lambda p, q: (xmax, p[1] + (q[1] - p[1]) * (xmax - p[0]) / (q[0] - p[0]))),
             (lambda p: p[1] >= ymin, lambda p, q: (p[0] + (q[0] - p[0]) * (ymin - p[1]) / (q[1] - p[1]), ymin)),
             (lambda p: p[1] <= ymax, lambda p, q: (p[0] + (q[0] - p[0]) * (ymax - p[1]) / (q[1] - p[1]), ymax))]
    pts = [tuple(p) for p in ring[:-1]] if ring and list(ring[0]) == list(ring[-1]) else [tuple(p) for p in ring]
    for inside, cross in edges:
        if not pts:
            return []
        out = []
        for i, q in enumerate(pts):
            p = pts[i - 1]
            if inside(q):
                if not inside(p):
                    out.append(cross(p, q))
                out.append(q)
            elif inside(p):
                out.append(cross(p, q))
        pts = out
    return [list(map(lambda v: round(v, 6), p)) for p in pts] + [list(map(lambda v: round(v, 6), pts[0]))] if len(pts) >= 3 else []


def ring_box(ring, pad):
    xs, ys = [p[0] for p in ring], [p[1] for p in ring]
    return (min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad)


# ------------------------------------------------------------------ quicklook
def quicklook(vv, land_mask, pts, ring, t, max_bytes=QUICKLOOK_MAX, width=QUICKLOOK_WIDTH, margin=0.08):
    """Greyscale radar window (despeckled dB, 2-99.5 % stretch, land darkened) resampled north-up over the ring's
    lon/lat box (+margin), equal metres per pixel both ways; the ring in amber, counted vessels circled in cyan.
    pts are window pixels (row, col); ring is [[lon, lat], ...]; t maps window (col, row) -> (lon, lat).
    Palette PNG, fewer grey levels / smaller until it fits max_bytes."""
    db = despeckled_db(vv)
    valid = np.asarray(vv) > 0
    lo, hi = np.percentile(db[valid], [2, 99.5]) if valid.any() else (0, 1)
    g = np.clip((db - lo) / max(hi - lo, 1e-6), 0, 1)
    g = np.where(land_mask, g * 0.45, g) * valid
    x0, y0, x1, y1 = ring_box(ring, 0)
    mx, my = (x1 - x0) * margin, (y1 - y0) * margin
    x0, x1, y0, y1 = x0 - mx, x1 + mx, y0 - my, y1 + my
    lat = (y0 + y1) / 2
    aspect = ((y1 - y0) * 110_540) / ((x1 - x0) * 111_320 * math.cos(math.radians(lat)))
    inv = ~t
    size = None
    for wd in (width, int(width * 0.8), int(width * 0.65), int(width * 0.5)):
        ow, oh = wd, max(1, round(wd * aspect))
        # output pixel -> lon/lat -> window pixel; box-average the window to about the output resolution first
        f = max(1, int(math.hypot(inv.a, inv.d) * (x1 - x0) / ow))  # window pixels per output pixel
        small = g if f == 1 else ndimage.uniform_filter(g, f)
        xs = x0 + (np.arange(ow) + 0.5) / ow * (x1 - x0)
        ys = y1 - (np.arange(oh) + 0.5) / oh * (y1 - y0)
        lon, la = np.meshgrid(xs, ys)
        cols = inv.a * lon + inv.b * la + inv.c - 0.5
        rows = inv.d * lon + inv.e * la + inv.f - 0.5
        img = ndimage.map_coordinates(small, [rows, cols], order=1, cval=0.0)

        def out_xy(lo_, la_):
            return ((lo_ - x0) / (x1 - x0) * ow, (y1 - la_) / (y1 - y0) * oh)
        for levels in (32, 16, 8):
            q = np.round(img * (levels - 1)) * (255 / (levels - 1))
            rgb = Image.fromarray(q.astype(np.uint8)).convert('RGB')
            dr = ImageDraw.Draw(rgb)
            dr.line([out_xy(*p) for p in ring], fill=(224, 164, 88), width=2)
            for r, c in pts:
                x, y = out_xy(*(t @ (c + 0.5, r + 0.5)))
                rad = max(5, ow / 60)
                dr.ellipse([x - rad, y - rad, x + rad, y + rad], outline=(90, 220, 255), width=2)
            buf = io.BytesIO()
            rgb.quantize(colors=levels + 2, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).save(buf, format='PNG', optimize=True)
            size = buf.tell()
            if size <= max_bytes:
                return buf.getvalue()
    raise ValueError(f'quicklook is {size} bytes at the smallest setting, over the {max_bytes}-byte cap')


# ------------------------------------------------------------------ source access
def stac_search(ring, start, end, max_pages=20):
    body = {'collections': ['sentinel-1-grd'], 'intersects': {'type': 'Polygon', 'coordinates': [ring]},
            'datetime': f'{start}T00:00:00Z/{end}T23:59:59Z', 'limit': 250}
    url, feats = STAC, []
    for _ in range(max_pages):
        d = json.loads(common.fetch(url, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'}))
        if not isinstance(d.get('features'), list):
            raise Flag(f'STAC search answer has no features list (keys {sorted(d)[:6]})')
        feats += d['features']
        nxt = [link for link in d.get('links', []) if link.get('rel') == 'next']
        if not nxt or not d['features']:
            return feats
        if nxt[0].get('method', 'GET') != 'POST' or 'body' not in nxt[0]:
            raise Flag(f'STAC next link is not a POST with a body: {nxt[0]}')
        url, body = nxt[0]['href'], nxt[0]['body']
    raise Flag(f'STAC search still paging after {max_pages} pages')


def token():
    d = json.loads(common.fetch(TOKEN))
    if not isinstance(d.get('token'), str) or not d['token']:
        raise Flag(f'SAS token answer has no token (keys {sorted(d)})')
    return d['token']


def read_window(href, ring, pad_m):
    """Read the window around ring from a signed GRD COG -> (vv window, affine col,row -> lon,lat)."""
    import rasterio
    from rasterio.transform import GCPTransformer
    from rasterio.windows import Window
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MAX_RETRY='3', GDAL_HTTP_RETRY_DELAY='2'):
        with rasterio.open(href) as ds:
            gcps, _ = ds.gcps
            if len(gcps) < 4:
                raise Flag(f'{href.split("?")[0]}: no GCPs (changed product?)')
            tr = GCPTransformer(gcps)
            rows, cols = tr.rowcol([p[0] for p in ring], [p[1] for p in ring], op=float)
            pad = pad_m / 10 + 20  # GRD IW pixels are 10 m
            r0, r1 = int(max(0, min(rows) - pad)), int(min(ds.height, max(rows) + pad))
            c0, c1 = int(max(0, min(cols) - pad)), int(min(ds.width, max(cols) + pad))
            if r1 - r0 < 50 or c1 - c0 < 50:
                raise Flag(f'{href.split("?")[0]}: window {c1 - c0}x{r1 - r0} px is too small (ring off the scene?)')
            vv = ds.read(1, window=Window(c0, r0, c1 - c0, r1 - r0))
            t = local_affine(lambda r, c: tr.xy(r, c, offset='ul'), r0, c0, r1 - r0, c1 - c0)
    return vv, t


def masks(vv, t, ring, land_shapes, prm):
    """(excluded = land grown by coast_buffer_m, or not-water for a river port; inside-ring) boolean masks for a
    window with affine t."""
    from rasterio.features import rasterize
    shape, buffer_m = vv.shape, prm['coast_buffer_m']
    inside = rasterize([{'type': 'Polygon', 'coordinates': [ring]}], out_shape=shape, transform=t, fill=0, default_value=1).astype(bool)
    if prm.get('water') == 'sar':
        return ~sar_water(vv, round(buffer_m / pixel_metres(t, ring[0][1]))), inside
    land = rasterize(land_shapes, out_shape=shape, transform=t, fill=0, default_value=1).astype(bool) if land_shapes else np.zeros(shape, bool)
    if land.any() and buffer_m > 0:
        px = pixel_metres(t, ring[0][1])
        land = ndimage.distance_transform_edt(~land) * px <= buffer_m
    return land, inside


def load_land():
    if not LAND_FILE.exists():
        raise Flag(f'{LAND_FILE.name} missing: run anchorage.py --land')
    d = json.loads(LAND_FILE.read_text())
    out = {}
    for f in d['features']:
        out.setdefault(f['properties']['anchorage'], []).append(f['geometry'])
    return out


def build_land(anchorages, pad=0.25):
    """Clip Natural Earth 10 m land to each anchorage ring's box (+pad degrees) -> anchorage_land.geojson."""
    raw = common.RAW / 'ne_10m_land.geojson'
    if not raw.exists():
        common._atomic_write(raw, common.fetch(NE_LAND, timeout=300))
    ne = json.loads(raw.read_text())
    feats = []
    for a in anchorages:
        box = ring_box(a['aoi'], pad)
        for f in ne['features']:
            g = f['geometry']
            for poly in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']):
                xs = [p[0] for p in poly[0]]
                ys = [p[1] for p in poly[0]]
                if max(xs) < box[0] or min(xs) > box[2] or max(ys) < box[1] or min(ys) > box[3]:
                    continue
                rings = [clip_ring(r, box) for r in poly]
                if rings[0]:
                    feats.append({'type': 'Feature', 'properties': {'anchorage': a['id']},
                                  'geometry': {'type': 'Polygon', 'coordinates': [r for r in rings if r]}})
    fc = {'type': 'FeatureCollection', 'name': 'anchorage_land',
          'source': f'Natural Earth 10 m land (public domain), {NE_LAND}, clipped to each anchorage box +{pad} deg',
          'features': feats}
    LAND_FILE.write_text(json.dumps(fc, separators=(',', ':')) + '\n')
    print(f'{LAND_FILE.name}: {len(feats)} land polygons for {len(anchorages)} anchorages')


# ------------------------------------------------------------------ build + run
def anchorages():
    return json.loads(AGRI.read_text())['anchorages']


def build(prev, today=None, log=print):
    today = today or dt.date.today()
    land = load_land()
    land_bytes = LAND_FILE.read_bytes()
    tok = token()
    prev_ports = (prev or {}).get('ports', {})
    out, quicklooks, urls = {}, {}, [STAC, TOKEN]
    for a in anchorages():
        pid, ring, prm = a['id'], a['aoi'], params_for(a['id'])
        days = WINDOW_DAYS
        scenes = pick_scenes(stac_search(ring, (today - dt.timedelta(days=days)).isoformat(), today.isoformat()), ring)
        if len(scenes) < MIN_PASSES:
            days = EXTENDED_DAYS
            scenes = pick_scenes(stac_search(ring, (today - dt.timedelta(days=days)).isoformat(), today.isoformat()), ring)
        if not scenes:
            raise Flag(f'{pid}: no Sentinel-1 IW scene covers the whole anchorage ring in {days} days')
        # reuse counts of scenes already counted under the same cache key (params, ring, land mask, code); else recount all
        key = cache_key(prm, ring, land_bytes)
        cache = cached_counts(prev_ports.get(pid), key)
        passes = []
        for i, sc in enumerate(scenes):
            latest = i == len(scenes) - 1
            if sc['id'] in cache and not latest:
                passes.append({'date': sc['date'], 'count': cache[sc['id']], 'scene': sc['id']})
                continue
            vv, t = read_window(f"{sc['href']}?{tok}", ring, prm['coast_buffer_m'])
            land_m, inside = masks(vv, t, ring, land.get(pid, []), prm)
            pts = [p for p in detect(vv, land_m, prm['threshold_db'], prm['min_px'], prm['max_px'], prm['peak_db']) if inside[int(round(p[0])), int(round(p[1]))]]
            entry = {'date': sc['date'], 'count': len(pts), 'scene': sc['id']}
            if latest:
                quicklooks[f'anchor-{pid}.png'] = quicklook(vv, land_m, pts, ring, t)
                entry['quicklook'] = f'anchor-{pid}.png'
            passes.append(entry)
            log(f"  {pid} {sc['date']} {sc['id']}: {len(pts)} vessels (window {vv.shape[1]}x{vv.shape[0]})")
        out[pid] = {'name': a['name'], 'windowDays': days, 'params': prm, 'cacheKey': key, 'passes': passes}
        log(f'{pid}: {len(passes)} passes in {days} days, latest {passes[-1]["date"]} = {passes[-1]["count"]}')
    return {'ports': out, 'quicklooks': quicklooks, 'url': f'{STAC} ; {TOKEN}'}


def run(build_fn=build, paths=None, date=None):
    """Build the counts and write anchorage.json + quicklooks, or FLAG. Returns the exit code (0 ok, 1 flag)."""
    paths = {**PATHS, **(paths or {})}
    fetched_at = common.now_iso()
    url = '(not reached)'
    out_path = Path(paths['out'])
    try:
        prev = json.loads(out_path.read_text()) if out_path.exists() else None
        res = build_fn(prev)
        url = res['url']
        rows, newest = 0, ''
        for pid, p in res['ports'].items():
            if not p['passes']:
                raise Flag(f'{pid}: no passes')
            for x in p['passes']:
                if not (isinstance(x.get('count'), int) and x['count'] >= 0 and dt.date.fromisoformat(x['date'])):
                    raise Flag(f'{pid}: bad pass {x}')
            rows += len(p['passes'])
            newest = max(newest, p['passes'][-1]['date'])
        for name, data in res['quicklooks'].items():
            if len(data) > QUICKLOOK_MAX:
                raise Flag(f'{name} is {len(data)} bytes, over {QUICKLOOK_MAX}')
        for name, data in res['quicklooks'].items():
            common._atomic_write(Path(paths['eo']) / name, data)
        credit = credit_for(newest)
        licence = licence_for(credit)
        doc = {'source': SOURCE, 'licence': licence, 'credit': credit, 'asOf': newest, 'fetchedAt': fetched_at,
               'method': {'text': METHOD, 'params': {pid: p.get('params', DEFAULT) for pid, p in res['ports'].items()},
                          'windowDays': WINDOW_DAYS, 'minPasses': MIN_PASSES},
               'ports': res['ports']}
        common._write_json(out_path, doc)
        common.update_manifest(SOURCE_ID, {'url': url, 'fetchedAt': fetched_at, 'rows': rows, 'licence': licence, 'status': 'ok'},
                               paths['manifest'])
    except Exception as e:  # every failure is a FLAG (logged, manifest, exit 1), never swallowed
        note = str(e) if isinstance(e, Flag) else f'{type(e).__name__}: {e}'
        prev_m = common.read_manifest(paths['manifest'])['sources'].get(SOURCE_ID, {})
        if url == '(not reached)':
            url = prev_m.get('url', url)
        common.update_manifest(SOURCE_ID, {'url': url, 'fetchedAt': prev_m.get('fetchedAt', fetched_at), 'lastAttempt': fetched_at,
                                           'rows': prev_m.get('rows', 0), 'licence': prev_m.get('licence') or licence_for(credit_for(fetched_at)), 'status': 'flag', 'note': note},
                               paths['manifest'])
        common.append_flag(SOURCE_ID, note, paths['log'], date)
        print(f'FLAG {SOURCE_ID}: {note} (kept {out_path.name})', file=sys.stderr)
        return 1
    print(f'ok {SOURCE_ID}: {rows} passes over {len(res["ports"])} ports, as of {newest}')
    return 0


if __name__ == '__main__':
    if '--land' in sys.argv:
        build_land(anchorages())
        sys.exit(0)
    sys.exit(run())
