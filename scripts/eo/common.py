"""Shared helpers for the EO raster scripts (Task 11): the Python side of scripts/agri/lib.mjs.

Every layer script calls run(source_id, layer_id, licence, build). build() fetches and processes its source and
returns {rgba, date, legend, source, url}; run() then
  - writes data/agri/eo/<layer_id>.png (palette PNG, re-quantised to fewer colours until it is <= 200 kB),
  - updates the layer's entry in data/agri/eo/layers.json: {file, date, legend, source, licence, fetchedAt},
  - updates data/agri/manifest.json with the same entry shape the Node lib writes:
    {url, fetchedAt, rows, licence, status, note?}.
FLAG rule: any failure in build() or in writing (HTTP error, empty body, changed shape, oversized PNG) leaves the
old PNG and layers.json alone, sets the manifest entry to status "flag" with the reason (fetchedAt stays the last
good fetch, lastAttempt is now), appends a FLAG line to the agri section of docs/BUILD_LOG.md and returns exit code 1.
"""
import datetime as dt
import io
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
EO = ROOT / 'data/agri/eo'
RAW = ROOT / 'data/agri/raw'
PATHS = {'eo': EO, 'layers': EO / 'layers.json', 'manifest': ROOT / 'data/agri/manifest.json',
         'log': ROOT / 'docs/BUILD_LOG.md'}
MAX_BYTES = 200_000
SIZE = (1024, 512)  # equirectangular, lon -180..180 x lat 90..-90
USER_AGENT = 'trade-flow-disruptions EO fetcher (https://github.com/JskifterJ/trade-flow-disruptions)'


class Flag(Exception):
    """A source problem: 404, empty response, changed shape. Turned into a FLAG by run()."""


def now_iso():
    return dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'


def fetch(url, timeout=120, data=None, headers=None):
    """GET url (POST when data is given) and return the body as bytes; HTTP errors, network errors and empty bodies
    raise Flag."""
    req = urllib.request.Request(url, data=data, headers={'User-Agent': USER_AGENT, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
    except urllib.error.HTTPError as e:
        raise Flag(f'HTTP {e.code} for {url}') from e
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise Flag(f'{url}: {e}') from e
    if not body:
        raise Flag(f'empty response from {url}')
    return body


def _atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f'{path.name}.{os.getpid()}.tmp')
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _write_json(path, obj):
    _atomic_write(path, (json.dumps(obj, indent=2, ensure_ascii=False) + '\n').encode('utf8'))


def encode_png(rgba, max_bytes=MAX_BYTES):
    """RGBA uint8 array (512, 1024, 4) -> (png bytes, colours). Palette PNG with per-entry alpha; tries 256 colours,
    then fewer, until the file fits max_bytes. Raises ValueError if even 8 colours do not fit."""
    rgba = np.asarray(rgba)
    if rgba.shape != (SIZE[1], SIZE[0], 4) or rgba.dtype != np.uint8:
        raise ValueError(f'expected a 1024x512 RGBA uint8 image, got {rgba.shape} {rgba.dtype}')
    im = Image.fromarray(rgba, 'RGBA')
    size = None
    for n in (256, 128, 64, 32, 16, 8):
        q = im.quantize(colors=n, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
        buf = io.BytesIO()
        q.save(buf, format='PNG', optimize=True)
        size = buf.tell()
        if size <= max_bytes:
            return buf.getvalue(), n
    raise ValueError(f'PNG is {size} bytes at 8 colours, over the {max_bytes}-byte cap')


def write_png(rgba, path, max_bytes=MAX_BYTES):
    """Encode (see encode_png) and write atomically; the old file is untouched if encoding fails.
    Returns (bytes written, colours)."""
    data, n = encode_png(rgba, max_bytes)
    _atomic_write(path, data)
    return len(data), n


def read_manifest(path):
    m = json.loads(Path(path).read_text()) if Path(path).exists() else {}
    m.setdefault('sources', {})
    return m


def update_manifest(source_id, entry, path):
    m = read_manifest(path)
    m['sources'][source_id] = entry
    _write_json(path, m)


def append_flag(source_id, reason, path, date=None):
    """Same format and placement as appendFlag in scripts/agri/lib.mjs: "- **FLAG** `id`: reason" at the bottom of
    the "## <date> · agri page" section, created below the newest entry if missing; never written twice."""
    date = date or dt.date.today().isoformat()
    reason = re.sub(r'\s+', ' ', reason)
    line = f'- **FLAG** `{source_id}`: {reason}'
    text = Path(path).read_text()
    head = f'## {date} · agri page'
    start = text.find(f'\n{head}')
    if start < 0:
        heads = [m.start() for m in re.finditer(r'^## ', text, re.M)]
        at = heads[1] if len(heads) > 1 else len(text)
        text = re.sub(r'\n{3,}', '\n\n', f'{text[:at]}{head}\n\n{text[at:]}')
        start = text.find(f'\n{head}')
    body_start = start + 1 + len(head)
    nxt = text.find('\n## ', body_start)
    end = len(text) if nxt < 0 else nxt
    section = text[body_start:end]
    if line in section:
        return
    tail = section.rstrip()
    rest = text[end:].lstrip('\n')
    text = f'{text[:body_start]}{tail}\n{line}\n{"" if nxt < 0 else chr(10)}{rest}'
    Path(path).write_text(text)


def run(source_id, layer_id, licence, build, paths=None, date=None, max_bytes=MAX_BYTES):
    """Build one layer and write its outputs, or FLAG. Returns the process exit code (0 ok, 1 flag)."""
    paths = {**PATHS, **(paths or {})}
    fetched_at = now_iso()
    url = '(not reached)'
    try:
        out = build()
        url = out['url']
        rgba = np.asarray(out['rgba'])
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', out['date']):
            raise Flag(f'bad layer date {out["date"]!r}')
        rows = int((rgba[..., 3] > 0).sum())
        if rows == 0:
            raise Flag('image has no data pixels (source shape changed?)')
        data, colours = encode_png(rgba, max_bytes)
        png = Path(paths['eo']) / f'{layer_id}.png'
        _atomic_write(png, data)
        layers = json.loads(Path(paths['layers']).read_text()) if Path(paths['layers']).exists() else {}
        layers[layer_id] = {'file': png.name, 'date': out['date'], 'legend': out['legend'], 'source': out['source'],
                            'licence': licence, 'fetchedAt': fetched_at}
        _write_json(paths['layers'], dict(sorted(layers.items())))
        update_manifest(source_id, {'url': url, 'fetchedAt': fetched_at, 'rows': rows, 'licence': licence, 'status': 'ok'},
                        paths['manifest'])
    except Exception as e:  # every failure is a FLAG (logged, manifest, exit 1), never swallowed
        note = str(e) if isinstance(e, Flag) else f'{type(e).__name__}: {e}'
        prev = read_manifest(paths['manifest'])['sources'].get(source_id, {})
        if url == '(not reached)':
            url = prev.get('url', url)  # failed before build() named its URLs: keep the last known source
        update_manifest(source_id, {'url': url, 'fetchedAt': prev.get('fetchedAt', fetched_at), 'lastAttempt': fetched_at,
                                    'rows': prev.get('rows', 0), 'licence': licence, 'status': 'flag', 'note': note},
                        paths['manifest'])
        append_flag(source_id, note, paths['log'], date)
        kept = Path(paths['eo']) / f'{layer_id}.png'
        print(f'FLAG {source_id}: {note}' + (f' (kept {kept.name})' if kept.exists() else ''), file=sys.stderr)
        return 1
    print(f'ok {source_id}: {rows} data pixels, {colours} colours, {len(data)} bytes -> {png.name} (as of {out["date"]})')
    return 0
