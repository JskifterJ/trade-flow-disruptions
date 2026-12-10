"""Tests for scripts/eo/anchorage.py: vessel counting on synthetic SAR windows, scene choice, ring helpers, the
FLAG path and the output file. No network, no live values.
Run locally: scripts/eo/.venv/bin/python -m pytest scripts/eo/tests (not in CI, Ruling 3)."""
import json
import os
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import anchorage  # noqa: E402
import common  # noqa: E402


def scene(h=300, w=400, seed=3):
    """Sea clutter like a GRD VV amplitude window (Rayleigh, mean ~60 DN), land (right third) brighter (~250 DN)."""
    rng = np.random.default_rng(seed)
    vv = rng.rayleigh(50, (h, w))
    land = np.zeros((h, w), bool)
    land[:, 2 * w // 3:] = True
    vv[land] = rng.rayleigh(200, int(land.sum()))
    return vv, land


def blob(vv, r, c, size=6, amp=3000):
    vv[r:r + size, c:c + size] = amp


def test_counts_five_ships_on_water_and_ignores_two_on_land():
    vv, land = scene()
    for r, c in [(20, 20), (60, 150), (120, 60), (200, 200), (250, 30)]:
        blob(vv, r, c)
    for r, c in [(40, 320), (220, 350)]:  # on land
        blob(vv, r, c)
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=15) == 5


def test_blobs_below_min_px_are_not_vessels():
    vv, land = scene()
    blob(vv, 50, 50, size=6)  # the 5x5 boxcar grows a bright square by 2 px a side: 10x10 = 100 px
    blob(vv, 150, 150, size=4)  # 8x8 = 64 px
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=15) == 2
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=80) == 1


def test_single_bright_speckle_is_smoothed_away():
    vv, land = scene()
    vv[100, 100] = 600  # one hot pixel, ~ +17 dB, spread over 25 pixels by the boxcar
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=15) == 0


def test_threshold_decides_what_counts_as_bright():
    vv, land = scene()
    blob(vv, 50, 50, amp=3000)  # ~35 dB over the sea
    blob(vv, 150, 150, size=10, amp=300)  # ~12.5 dB over the sea median
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=15) == 2
    assert anchorage.count_vessels(vv, land, threshold_db=20, min_px=15) == 1


def test_no_data_pixels_and_an_all_land_window():
    vv, land = scene()
    blob(vv, 50, 200)
    vv[:, :160] = 0  # outside the swath: GRD no-data, most of the water. As "sea" it would pull the median to 0 dB
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=15) == 1
    assert anchorage.count_vessels(vv, np.ones_like(land), threshold_db=10, min_px=15) == 0


def test_detect_returns_centroids_in_pixel_space():
    vv, land = scene()
    blob(vv, 100, 40, size=8)
    pts = anchorage.detect(vv, land, threshold_db=10, min_px=15)
    assert len(pts) == 1
    r, c = pts[0]
    assert abs(r - 103.5) < 1.5 and abs(c - 43.5) < 1.5


def test_point_in_ring_and_ring_inside_footprint():
    sq = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
    assert anchorage.in_ring(5, 5, sq) and not anchorage.in_ring(11, 5, sq)
    assert anchorage.ring_inside([[1, 1], [2, 1], [2, 2], [1, 1]], sq)
    assert not anchorage.ring_inside([[1, 1], [12, 1], [2, 2], [1, 1]], sq)


def item(id_, dt, coords, mode='IW', pols=('VV', 'VH'), platform='sentinel-1c', orbit='descending'):
    return {'id': id_, 'geometry': {'type': 'Polygon', 'coordinates': [coords]},
            'properties': {'datetime': dt, 'sar:instrument_mode': mode, 'sar:polarizations': list(pols),
                           'platform': platform, 'sat:orbit_state': orbit},
            'assets': {'vv': {'href': f'https://example.invalid/{id_}/vv.tiff'}}}


BIG = [[-1, -1], [11, -1], [11, 11], [-1, 11], [-1, -1]]
HALF = [[-1, -1], [4, -1], [4, 11], [-1, 11], [-1, -1]]
AOI = [[2, 2], [6, 2], [6, 6], [2, 6], [2, 2]]


def test_pick_scenes_one_per_pass_covering_the_whole_aoi():
    feats = [
        item('a1', '2026-11-01T08:30:00Z', BIG),
        item('a2', '2026-11-01T08:30:20Z', BIG),  # next frame of the same pass: duplicate
        item('b', '2026-11-07T08:30:00Z', HALF),  # covers only part of the AOI
        item('c', '2026-11-13T08:30:00Z', BIG, mode='SM'),
        item('d', '2026-11-19T08:30:00Z', BIG, pols=('HH', 'HV')),
        item('e', '2026-11-25T21:10:00Z', BIG, orbit='ascending'),
    ]
    got = anchorage.pick_scenes(feats, AOI)
    assert [(p['date'], p['id']) for p in got] == [('2026-11-01', 'a1'), ('2026-11-25', 'e')]
    assert got[0]['href'].endswith('a1/vv.tiff')


def test_local_affine_matches_the_mapping_it_was_fitted_to():
    def xy(rows, cols):  # a slightly rotated, sheared grid
        rows, cols = np.asarray(rows, float), np.asarray(cols, float)
        return -46.3 + 1e-4 * cols + 2e-6 * rows, -24.0 - 9e-5 * rows + 1e-6 * cols
    t = anchorage.local_affine(xy, 0, 0, 500, 400)
    lon, lat = t @ (250, 120)
    elon, elat = xy(120, 250)
    assert abs(lon - elon) < 1e-9 and abs(lat - elat) < 1e-9


def test_quicklook_is_north_up_and_fits_the_size_cap():
    """A descending-pass window is mirrored east-west (column number grows westward). The quicklook is resampled
    north-up: a ship in the window's west half lands in the image's west (left) half."""
    from affine import Affine
    from PIL import Image
    import io
    vv, land = scene(400, 600)
    land[:] = False
    blob(vv, 100, 450, size=10)  # high column = west on this mirrored grid, low row = north
    t = Affine(-1e-4, 0, -46.0, 0, -1e-4, -24.0)  # col -> lon decreasing (mirrored), row -> lat decreasing
    pts = anchorage.detect(vv, land, threshold_db=10, min_px=15)
    ring = [[-46.055, -24.035], [-46.005, -24.035], [-46.005, -24.002], [-46.055, -24.002], [-46.055, -24.035]]
    data = anchorage.quicklook(vv, land, pts, ring, t)
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    assert len(data) <= anchorage.QUICKLOOK_MAX
    im = np.asarray(Image.open(io.BytesIO(data)).convert('L'), float)
    h, w = im.shape
    assert 0.6 < h / w < 0.75  # 0.033 deg of latitude by 0.05 deg of longitude at 24 S, plus the margin
    from scipy import ndimage
    y, x = np.unravel_index(np.argmax(ndimage.uniform_filter((im == 255).astype(float), 7)), im.shape)
    assert x < w / 3 and y < h / 2  # the densest white spot, the ship, is in the north-west


@pytest.fixture
def paths(tmp_path):
    log = tmp_path / 'BUILD_LOG.md'
    log.write_text('# Build log\n\n## 2026-12-10 · agri page\n\n- an entry\n')
    out = tmp_path / 'anchorage.json'
    out.write_text('{"keep": true}\n')
    return {'eo': tmp_path / 'eo', 'out': out, 'manifest': tmp_path / 'manifest.json', 'log': log}


def test_a_failing_source_flags_and_keeps_the_old_file(paths):
    def build(prev):
        raise common.Flag('HTTP 503 for https://planetarycomputer.microsoft.com/api/stac/v1/search')
    assert anchorage.run(build, paths=paths, date='2026-12-10') == 1
    assert json.loads(paths['out'].read_text()) == {'keep': True}
    m = json.loads(paths['manifest'].read_text())['sources'][anchorage.SOURCE_ID]
    assert m['status'] == 'flag' and 'HTTP 503' in m['note']
    assert f'- **FLAG** `{anchorage.SOURCE_ID}`: HTTP 503' in paths['log'].read_text()


def test_a_good_run_writes_the_file_quicklooks_and_manifest(paths):
    png = b'\x89PNG\r\n\x1a\n' + b'0' * 100

    def build(prev):
        return {'ports': {'santos': {'passes': [{'date': '2026-11-30', 'count': 20, 'scene': 's1'},
                                                {'date': '2026-12-06', 'count': 25, 'scene': 's2', 'quicklook': 'anchor-santos.png'}]}},
                'quicklooks': {'anchor-santos.png': png}, 'url': 'https://example.invalid/search'}
    assert anchorage.run(build, paths=paths, date='2026-12-10') == 0
    out = json.loads(paths['out'].read_text())
    assert out['asOf'] == '2026-12-06' and out['ports']['santos']['passes'][-1]['count'] == 25
    assert 'Copernicus Sentinel data' in out['credit'] and out['method']['params']
    assert (paths['eo'] / 'anchor-santos.png').read_bytes() == png
    m = json.loads(paths['manifest'].read_text())['sources'][anchorage.SOURCE_ID]
    assert m['status'] == 'ok' and m['rows'] == 2


def test_a_port_with_no_passes_is_a_flag(paths):
    def build(prev):
        return {'ports': {'santos': {'passes': []}}, 'quicklooks': {}, 'url': 'x'}
    assert anchorage.run(build, paths=paths, date='2026-12-10') == 1
    assert json.loads(paths['out'].read_text()) == {'keep': True}


def test_sar_water_mask_keeps_ships_inside_the_river_and_drops_ships_at_the_bank():
    """Rosario: a dark river between bright banks. A ship mid-river is a hole in the water and is filled in;
    a ship moored against the bank touches land and is not open water."""
    rng = np.random.default_rng(7)
    vv = rng.rayleigh(200, (300, 400))  # bright banks, fields, town
    vv[:, 150:250] = rng.rayleigh(15, (300, 100))  # river ~ -22 dB under the land
    blob(vv, 100, 195, size=8)  # anchored mid-river
    blob(vv, 200, 150, size=8)  # moored at the west bank
    vv[210:290, 170:240] = rng.rayleigh(200, (80, 70))  # a vegetated island (5600 px, over max_hole) in the river: land, not a ship
    land = ~anchorage.sar_water(vv, erode_px=3, min_area=2000)
    assert land[:, :140].all() and land[:, 260:].all() and land[240:280, 190:210].all()
    assert not land[150, 200] and not land[103, 198]
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=15) == 1


def test_peak_contrast_drops_a_diffuse_bright_patch_but_keeps_ships():
    """A rain cell or surface front: a large patch only ~12 dB over the sea, unlike a ship (20-40 dB)."""
    vv, land = scene()
    blob(vv, 40, 40)
    vv[150:190, 100:160] *= 4  # +12 dB, diffuse
    assert anchorage.count_vessels(vv, land, threshold_db=10, min_px=15) >= 2
    assert len(anchorage.detect(vv, land, threshold_db=10, min_px=15, peak_db=15)) == 1


# ------------------------------------------------------------------ cache key
RING = [[0.0, 0.0], [0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]]


def old_port(key):
    return {'cacheKey': key, 'passes': [{'date': '2026-01-01', 'count': 7, 'scene': 'S1A'}, {'date': '2026-01-07', 'count': 9, 'scene': 'S1B'}]}


def test_same_cache_key_reuses_the_stored_counts():
    prm = anchorage.params_for('santos')
    key = anchorage.cache_key(prm, RING, b'land')
    assert anchorage.cache_key(prm, [list(p) for p in RING], b'land') == key
    assert anchorage.cached_counts(old_port(key), key) == {'S1A': 7, 'S1B': 9}


def test_a_changed_ring_land_mask_params_or_method_version_recomputes(monkeypatch):
    prm = anchorage.params_for('santos')
    key = anchorage.cache_key(prm, RING, b'land')
    moved = [[x + 0.001, y] for x, y in RING]
    assert anchorage.cached_counts(old_port(key), anchorage.cache_key(prm, moved, b'land')) == {}
    assert anchorage.cached_counts(old_port(key), anchorage.cache_key(prm, RING, b'land2')) == {}
    assert anchorage.cached_counts(old_port(key), anchorage.cache_key({**prm, 'min_px': 20}, RING, b'land')) == {}
    monkeypatch.setattr(anchorage, 'METHOD_VERSION', anchorage.METHOD_VERSION + 1)
    assert anchorage.cached_counts(old_port(key), anchorage.cache_key(prm, RING, b'land')) == {}


def test_an_entry_without_a_cache_key_is_not_reused():
    assert anchorage.cached_counts({'passes': [{'date': 'd', 'count': 1, 'scene': 'S'}]}, 'k') == {}
    assert anchorage.cached_counts(None, 'k') == {}


def test_credit_year_follows_the_newest_pass():
    assert anchorage.credit_for('2026-12-01') == 'Contains modified Copernicus Sentinel data 2026'
    assert anchorage.credit_for('2027-01-03') == 'Contains modified Copernicus Sentinel data 2027'
    assert 'Sentinel data 2027"' in anchorage.licence_for(anchorage.credit_for('2027-01-03'))
