"""Parser tests for vhi_png.py (MODIS land-cover cropland mask, GIBS time extent) and gdo_png.py (time extent).
Fixtures are synthetic: no network, no live values."""
import io
import os
import sys

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import common  # noqa: E402
import gdo_png  # noqa: E402
import vhi_png  # noqa: E402

CMAP = '''<ColorMaps><ColorMap title="IGBP"><Entries>
<ColorMapEntry rgb="33,138,33" transparent="false" sourceValue="1" ref="0"/>
<ColorMapEntry rgb="250,239,115" transparent="false" sourceValue="12" ref="11"/>
<ColorMapEntry rgb="153,147,86" transparent="false" sourceValue="14" ref="13"/>
<ColorMapEntry rgb="134,202,227" transparent="false" sourceValue="0,17" ref="16"/>
<ColorMapEntry rgb="0,0,0" transparent="true" nodata="true" ref="18"/>
</Entries></ColorMap></ColorMaps>'''
FOREST, CROP, MOSAIC = (33, 138, 33), (250, 239, 115), (153, 147, 86)


def png(a):
    buf = io.BytesIO()
    Image.fromarray(a, 'RGBA').save(buf, format='PNG')
    return buf.getvalue()


def landcover(scale=2):
    """1024*scale x 512*scale RGBA land cover; cell (0,0) all cropland, cell (0,1) half cropland half forest,
    cell (0,2) all mosaic, cell (0,3) forest, the rest transparent."""
    a = np.zeros((512 * scale, 1024 * scale, 4), np.uint8)
    a[:scale, :scale] = CROP + (255,)
    a[:scale, scale:2 * scale] = FOREST + (255,)
    a[:scale // 2, scale:2 * scale] = CROP + (255,)
    a[:scale, 2 * scale:3 * scale] = MOSAIC + (255,)
    a[:scale, 3 * scale:4 * scale] = FOREST + (255,)
    return a


def test_cropland_fraction_block_averages_croplands_and_half_the_mosaic():
    f = vhi_png.modis_fraction(png(landcover(2)), CMAP)
    assert f.shape == (512, 1024)
    assert f[0, 0] == 1 and f[0, 1] == 0.5 and f[0, 2] == 0.5 and f[0, 3] == 0 and f[1, 0] == 0


def test_cropland_fraction_flags_unknown_colours_and_missing_classes():
    a = landcover(2)
    a[10:40, 10:40] = (1, 2, 3, 255)  # a colour the colour map does not have
    with pytest.raises(common.Flag, match='not in the GIBS colour map'):
        vhi_png.modis_fraction(png(a), CMAP)
    with pytest.raises(common.Flag, match='class 12'):
        vhi_png.modis_fraction(png(landcover(2)), CMAP.replace('sourceValue="12"', 'sourceValue="13"'))
    with pytest.raises(common.Flag, match='multiple of 1024x512'):
        vhi_png.modis_fraction(png(np.zeros((500, 1000, 4), np.uint8)), CMAP)


def test_gibs_time_extent_end():
    caps = ('<Layer><Name>Other</Name><Dimension name="time">2000-01-01/2000-01-01/P1Y</Dimension></Layer>'
            '<Layer><Name>MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual</Name><Title>x</Title>'
            '<Dimension name="time" units="ISO8601" default="2024-01-01">2001-01-01/2024-01-01/P1Y</Dimension></Layer>')
    assert vhi_png.landcover_year(caps) == '2024-01-01'
    with pytest.raises(common.Flag, match='time'):
        vhi_png.landcover_year('<Layer><Name>MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual</Name></Layer>')


def test_gdo_latest_date_takes_the_last_interval_end():
    caps = ('<Layer><Name>fpanv</Name><Extent name="time" nearestValue="0">'
            '2012-01-01/2020-12-21/P10D,2021-01-01/2026-11-21/P10D</Extent></Layer>')
    assert gdo_png.latest_date(caps, 'fpanv') == '2026-11-21'
    single = '<Layer><Name>smang</Name><Extent name="time">1995-01-01/2026-11-11/P10D</Extent></Layer>'
    assert gdo_png.latest_date(single, 'smang') == '2026-11-11'
    listed = '<Layer><Name>smang</Name><Extent name="time">2026-10-21,2026-11-01,2026-11-11</Extent></Layer>'
    assert gdo_png.latest_date(listed, 'smang') == '2026-11-11'


SEDAC_CMAP = '''<ColorMap><Entries>
<ColorMapEntry rgb="255,255,255" transparent="true" sourceValue="[-0.01,0.00)" value="[-0.01,0.00)" nodata="true" ref="0"/>
''' + "\n".join(f'<ColorMapEntry rgb="{200 - i},{100 + i},{i}" transparent="false" sourceValue="[{i / 100:.2f},{(i + 1) / 100:.2f})" value="[{i / 100:.2f},{(i + 1) / 100:.2f})" ref="{i + 1}"/>' for i in range(100)) + '''
</Entries></ColorMap>'''


def test_sedac_fraction_decodes_the_colour_map_value():
    a = np.zeros((512, 1024, 4), np.uint8)
    a[0, 0] = (200 - 40, 100 + 40, 40, 255)  # class [0.40, 0.41)
    a[0, 1] = (200 - 5, 100 + 5, 5, 255)
    f = vhi_png.sedac_fraction(png(a), SEDAC_CMAP)
    assert f[0, 0] == pytest.approx(0.40) and f[0, 1] == pytest.approx(0.05) and f[0, 2] == 0
    a[5:200, 5:200] = (1, 2, 3, 255)
    with pytest.raises(common.Flag, match='not in the GIBS colour map'):
        vhi_png.sedac_fraction(png(a), SEDAC_CMAP)
