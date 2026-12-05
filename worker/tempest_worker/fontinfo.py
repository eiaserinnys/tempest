"""Names and vertical metrics of a TrueType or OpenType font file."""
from pathlib import Path
import struct

LEGACY_FAMILY, FULL_NAME, POSTSCRIPT_NAME, TYPOGRAPHIC_FAMILY = 1, 4, 6, 16
MAC, WINDOWS, WINDOWS_ENGLISH = 1, 3, 0x409


def names(data, table):
    _, count, strings = struct.unpack_from('>3H', data, table)
    found = {}
    for index in range(count):
        platform, encoding, language, identifier, length, offset = struct.unpack_from('>6H', data, table + 6 + 12 * index)
        if platform == MAC and encoding != 0:
            continue
        start = table + strings + offset
        text = data[start:start + length].decode('mac_roman' if platform == MAC else 'utf-16-be', 'replace')
        rank = 0 if platform == WINDOWS and language == WINDOWS_ENGLISH else 1 if platform == WINDOWS else 2
        found.setdefault(identifier, []).append((rank, index, text))
    return {identifier: [text for _, _, text in sorted(entries)] for identifier, entries in found.items()}


def read_font(path):
    data = Path(path).read_bytes()
    count = struct.unpack_from('>H', data, 4)[0]
    tables = {data[12 + 16 * i:16 + 16 * i]: struct.unpack_from('>I', data, 20 + 16 * i)[0] for i in range(count)}
    found = names(data, tables[b'name'])
    ascent, descent = struct.unpack_from('>2H', data, tables[b'OS/2'] + 74)
    return {'families': list(dict.fromkeys(found.get(TYPOGRAPHIC_FAMILY, []) + found.get(LEGACY_FAMILY, []))),
            'full_name': next(iter(found.get(FULL_NAME, [])), None),
            'postscript_name': next(iter(found.get(POSTSCRIPT_NAME, [])), None),
            'units_per_em': struct.unpack_from('>H', data, tables[b'head'] + 18)[0],
            'win_ascent': ascent, 'win_descent': descent}


def probe_job(ctx):
    return read_font(ctx.download(ctx.job['inputs']['source'], ctx.directory / 'font'))
