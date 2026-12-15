"""Tests for scripts/eo/common.py: PNG size cap, layers.json and manifest entries, FLAG rule.
Run locally: scripts/eo/.venv/bin/python -m pytest scripts/eo/tests (not in CI, Ruling 3)."""
import json
import os
import sys

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import common  # noqa: E402

LEGEND = {'min': -2, 'max': 2, 'colors': ['#a0654a', '#ebe6e0', '#7370b8'], 'label': 'test anomaly'}


def noise(seed=1):
    """1024x512 RGBA of random colours: far over 200 kB as a 256-colour PNG."""
    rng = np.random.default_rng(seed)
    a = rng.integers(0, 256, (512, 1024, 4), dtype=np.uint8)
    a[..., 3] = np.where(rng.random((512, 1024)) < 0.5, 0, 220)
    return a


@pytest.fixture
def paths(tmp_path):
    log = tmp_path / 'BUILD_LOG.md'
    log.write_text('# Build log\n\n## 2026-12-09 · Weekly refresh\n\n- routine entry\n\n## 2026-12-01 · older\n\n- old\n')
    return {'eo': tmp_path / 'eo', 'layers': tmp_path / 'eo' / 'layers.json',
            'manifest': tmp_path / 'manifest.json', 'log': log}


def test_write_png_requantises_until_under_cap(tmp_path):
    out = tmp_path / 'x.png'
    size, colours = common.write_png(noise(), out)
    assert size == out.stat().st_size <= common.MAX_BYTES
    assert colours < 256  # 256 colours of noise does not fit, so it had to re-quantise
    im = Image.open(out)
    assert im.size == (1024, 512)
    rgba = np.array(im.convert('RGBA'))
    assert (rgba[..., 3] == 0).mean() > 0.4  # transparent pixels stay transparent


def test_write_png_keeps_old_file_when_cap_cannot_be_met(tmp_path):
    out = tmp_path / 'x.png'
    out.write_bytes(b'old')
    with pytest.raises(ValueError, match='bytes'):
        common.write_png(noise(), out, max_bytes=500)
    assert out.read_bytes() == b'old'
    assert list(tmp_path.iterdir()) == [out]  # no temp file left behind


def test_write_png_rejects_wrong_shape(tmp_path):
    with pytest.raises(ValueError, match='1024x512'):
        common.write_png(np.zeros((256, 512, 4), np.uint8), tmp_path / 'x.png')


def test_run_ok_writes_png_layer_entry_and_manifest(paths):
    img = np.zeros((512, 1024, 4), np.uint8)
    img[100:200, 300:400] = [160, 101, 74, 230]

    def build():
        return {'rgba': img, 'date': '2026-11-21', 'legend': LEGEND, 'source': 'Test source https://example.org/x',
                'url': 'https://example.org/x?LAYERS=a'}
    code = common.run('eo_test', 'test', 'CC BY 4.0', build, paths=paths)
    assert code == 0
    layers = json.loads(paths['layers'].read_text())
    e = layers['test']
    assert e['file'] == 'test.png' and e['date'] == '2026-11-21' and e['legend'] == LEGEND
    assert e['source'].startswith('Test source') and e['licence'] == 'CC BY 4.0' and e['fetchedAt']
    assert (paths['eo'] / 'test.png').stat().st_size <= common.MAX_BYTES
    m = json.loads(paths['manifest'].read_text())['sources']['eo_test']
    assert m['status'] == 'ok' and m['rows'] == 100 * 100 and m['url'] == 'https://example.org/x?LAYERS=a'
    assert m['licence'] == 'CC BY 4.0' and m['fetchedAt'] == e['fetchedAt']


def test_run_keeps_other_layers(paths):
    paths['eo'].mkdir()
    paths['layers'].write_text(json.dumps({'other': {'file': 'other.png'}}))
    img = np.zeros((512, 1024, 4), np.uint8)
    img[0, 0] = [1, 2, 3, 255]
    assert common.run('eo_test', 'test', 'PD', lambda: {'rgba': img, 'date': '2026-11-23', 'legend': LEGEND, 'source': 's', 'url': 'u'}, paths=paths) == 0
    assert set(json.loads(paths['layers'].read_text())) == {'other', 'test'}


def test_run_flag_keeps_old_outputs_and_logs(paths, capsys):
    paths['eo'].mkdir()
    (paths['eo'] / 'test.png').write_bytes(b'old png')
    old_layers = json.dumps({'test': {'file': 'test.png', 'date': '2026-11-11'}})
    paths['layers'].write_text(old_layers)
    paths['manifest'].write_text(json.dumps({'sources': {'eo_test': {'url': 'u', 'fetchedAt': '2026-11-12T00:00:00Z', 'rows': 7, 'licence': 'PD', 'status': 'ok'}}}))

    def build():
        raise common.Flag('HTTP 404 for https://example.org/x')
    code = common.run('eo_test', 'test', 'PD', build, paths=paths, date='2026-12-09')
    assert code == 1
    assert (paths['eo'] / 'test.png').read_bytes() == b'old png'
    assert paths['layers'].read_text() == old_layers
    m = json.loads(paths['manifest'].read_text())['sources']['eo_test']
    assert m['status'] == 'flag' and '404' in m['note'] and m['fetchedAt'] == '2026-11-12T00:00:00Z' and m['rows'] == 7
    assert m['lastAttempt']
    log = paths['log'].read_text()
    assert '- **FLAG** `eo_test`: HTTP 404 for https://example.org/x' in log
    # in the agri section, which goes below the newest (routine) entry
    assert log.index('## 2026-12-09 · Weekly refresh') < log.index('## 2026-12-09 · agri page') < log.index('**FLAG**') < log.index('## 2026-12-01')
    assert 'FLAG eo_test' in capsys.readouterr().err


def test_run_flag_on_unexpected_error_and_on_oversized_png(paths):
    def boom():
        raise KeyError('missing column')
    assert common.run('eo_a', 'a', 'PD', boom, paths=paths, date='2026-12-09') == 1
    assert not paths['layers'].exists()
    assert json.loads(paths['manifest'].read_text())['sources']['eo_a']['status'] == 'flag'
    big = lambda: {'rgba': noise(), 'date': '2026-11-21', 'legend': LEGEND, 'source': 's', 'url': 'u'}  # noqa: E731
    assert common.run('eo_b', 'b', 'PD', big, paths=paths, date='2026-12-09', max_bytes=500) == 1
    assert not (paths['eo'] / 'b.png').exists()


def test_append_flag_once_and_at_section_end(paths):
    common.append_flag('x', 'first problem', paths['log'], date='2026-12-09')
    common.append_flag('x', 'first problem', paths['log'], date='2026-12-09')
    common.append_flag('y', 'second\nproblem', paths['log'], date='2026-12-09')
    log = paths['log'].read_text()
    assert log.count('first problem') == 1
    assert log.index('`x`') < log.index('- **FLAG** `y`: second problem') < log.index('## 2026-12-01')


def test_fetch_flags_http_errors_and_empty_bodies(monkeypatch):
    class Resp:
        def __init__(self, body): self.body = body
        def read(self): return self.body
        def __enter__(self): return self
        def __exit__(self, *a): return False
    monkeypatch.setattr(common.urllib.request, 'urlopen', lambda req, timeout: Resp(b''))
    with pytest.raises(common.Flag, match='empty response'):
        common.fetch('https://example.org/empty')


def test_run_flag_before_any_fetch_keeps_previous_url(paths):
    paths['manifest'].write_text(json.dumps({'sources': {'eo_test': {'url': 'https://example.org/old', 'fetchedAt': '2026-11-12T00:00:00Z', 'rows': 7, 'licence': 'PD', 'status': 'ok'}}}))

    def build():
        raise common.Flag('HTTP 503 for the directory listing')
    assert common.run('eo_test', 'test', 'PD', build, paths=paths, date='2026-12-09') == 1
    assert json.loads(paths['manifest'].read_text())['sources']['eo_test']['url'] == 'https://example.org/old'
