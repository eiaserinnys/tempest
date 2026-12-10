"""Decode the source text of an Essential Graphics text component."""
import base64
import json
import struct

MAGIC = bytes.fromhex('44332211')
HEADER = 12
JSON_START = '{"'.encode('utf-16-le')


class Table:
    def __init__(self, data, position):
        self.data, self.position = data, position

    def field(self, number):
        vtable = self.position - struct.unpack_from('<i', self.data, self.position)[0]
        if 4 + 2 * number >= struct.unpack_from('<H', self.data, vtable)[0]:
            return None
        offset = struct.unpack_from('<H', self.data, vtable + 4 + 2 * number)[0]
        return self.position + offset if offset else None

    def follow(self, position):
        return position + struct.unpack_from('<I', self.data, position)[0]

    def table(self, number):
        return Table(self.data, self.follow(self.field(number)))

    def vector(self, number):
        position = self.field(number)
        if position is None:
            return []
        start = self.follow(position)
        return [start + 4 + 4 * i for i in range(struct.unpack_from('<I', self.data, start)[0])]

    def string_at(self, position):
        start = self.follow(position)
        length = struct.unpack_from('<I', self.data, start)[0]
        return self.data[start + 4:start + 4 + length].decode()

    def number(self, number, layout, default):
        position = self.field(number)
        return default if position is None else struct.unpack_from(layout, self.data, position)[0]


def read_json(data):
    param = json.loads(data.decode('utf-16-le'))['mTextParam']
    sheet = param['mStyleSheet']
    if not sheet['mText']:
        return None

    def first(key):
        return sheet[key]['mParamValues'][0][1]

    align = param.get('mAlignment', 0)
    if align not in (0, 1, 2):
        raise ValueError('unknown alignment')
    return {'text': sheet['mText'].replace('\r\n', '\n').replace('\r', '\n'), 'font': first('mFontName'),
            'size': round(float(first('mFontSize')), 4), 'align': align, 'leading': round(float(param.get('mLeading', 0.0)), 4)}


def read_text(encoded):
    blob = base64.b64decode(encoded)
    if blob[8:HEADER] == JSON_START:
        return read_json(blob[8:8 + struct.unpack_from('<Q', blob)[0]])
    if blob[8:HEADER] != MAGIC:
        raise ValueError('unknown source text format')
    data = blob[HEADER:]
    document = Table(data, struct.unpack_from('<I', data, 0)[0]).table(0)
    runs = [Table(data, document.follow(position)) for position in document.vector(0)]
    text = ''.join(run.string_at(run.field(0)) for run in runs if run.field(0) is not None)
    if not text:
        return None
    font = document.string_at(document.vector(1)[0])
    return {'text': text.replace('\r\n', '\n').replace('\r', '\n'), 'font': font,
            'size': round(runs[0].table(1).number(1, '<f', 100.0), 4),
            'align': document.number(4, '<B', 0), 'leading': round(document.number(6, '<f', 0.0), 4)}
