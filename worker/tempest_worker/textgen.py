"""Caption block rasterisation, ported from the card2095 shorts text generator."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

BUNDLED_FONTS = Path(__file__).with_name('fonts')
FALLBACK_FONT = 'Pretendard-Black'
MARGIN = 48
SMALLEST_SIZE = 20
PILL_PADDING = (28, 12)


def find_font(name, folders):
    for folder in (BUNDLED_FONTS, *map(Path, folders)):
        if folder.is_dir():
            for path in sorted(folder.iterdir()):
                if path.suffix.lower() in ('.ttf', '.otf') and path.stem.lower() == name.lower():
                    return path
    return None


def caption_style(doc, cue, warnings):
    sequence = doc['sequence']
    name = cue.get('slot')
    slot = doc.get('text_slots', {}).get(name)
    if name and slot is None:
        warnings.append(f'text slot not found: {name} (default style used)')
    style = {'font': FALLBACK_FONT, 'size': 80, 'color': '#FFFFFF', 'pos': [sequence['w'] / 2, sequence['h'] / 2],
             'anchor': 'center', 'max_width': sequence['w'] - 80, 'line_gap': 14, 'anim_in': None, 'anim_out': None,
             'outline': {'color': '#000000', 'width': 3}, 'shadow': True, 'glow': None, 'pill': None}
    style.update(slot or {})
    style.update({key: cue[key] for key in ('pos', 'size', 'color') if cue.get(key) is not None})
    return style


def _paint(canvas, mask, color, strength=1.0):
    layer = Image.new('RGBA', canvas.size, color)
    layer.putalpha(mask.point(lambda alpha: int(min(255, alpha * strength))))
    canvas.alpha_composite(layer)


class Typesetter:
    def __init__(self, folders, warnings):
        self.folders, self.warnings = folders, warnings
        self.paths, self.fonts = {}, {}

    def font(self, name, size):
        if name not in self.paths:
            path = find_font(name, self.folders)
            if path is None:
                self.warnings.append(f'font not found: {name} ({FALLBACK_FONT} used)')
                path = find_font(FALLBACK_FONT, ())
            self.paths[name] = path
        key = (self.paths[name], size)
        if key not in self.fonts:
            self.fonts[key] = ImageFont.truetype(str(key[0]), size)
        return self.fonts[key]

    def line(self, text, style):
        size = int(round(style['size']))
        font = self.font(style['font'], size)
        left, _, right, _ = font.getbbox(text)
        while right - left > style['max_width'] and size > SMALLEST_SIZE:
            size -= 2
            font = self.font(style['font'], size)
            left, _, right, _ = font.getbbox(text)
        pill, outline = style['pill'], style['outline']
        pad_x, pad_y = PILL_PADDING if pill else (0, 0)
        margin = MARGIN + (outline['width'] if outline else 0)
        width = int(right - left) + 2 * pad_x
        height = sum(font.getmetrics()) + 2 * pad_y
        size_with_margin = (width + 2 * margin, height + 2 * margin)
        origin = (margin + pad_x - left, margin + pad_y)

        def mask(stroke=0):
            image = Image.new('L', size_with_margin, 0)
            ImageDraw.Draw(image).text(origin, text, font=font, fill=255, stroke_width=stroke, stroke_fill=255)
            return image

        canvas = Image.new('RGBA', size_with_margin, (0, 0, 0, 0))
        glyphs = mask()
        if pill:
            shape = Image.new('L', size_with_margin, 0)
            ImageDraw.Draw(shape).rounded_rectangle(
                [margin, margin, margin + width - 1, margin + height - 1], radius=height // 2, fill=255)
            _paint(canvas, shape.filter(ImageFilter.GaussianBlur(10)), '#000000', 0.55)
            _paint(canvas, shape, pill['bg'])
            _paint(canvas, glyphs, pill['fg'])
        else:
            if style['shadow']:
                _paint(canvas, glyphs.filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(12)), '#050814', 0.85)
            if style['glow']:
                _paint(canvas, glyphs.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(16)), style['glow'], 0.9)
            if outline and outline['width'] > 0:
                _paint(canvas, mask(int(round(outline['width']))), outline['color'])
            _paint(canvas, glyphs, style['color'])
        return canvas, margin, height

    def block(self, text, style):
        lines = [self.line(part, style) for part in text.split('\n')]
        margin = lines[0][1]
        height = sum(line[2] for line in lines) + style['line_gap'] * (len(lines) - 1)
        canvas = Image.new('RGBA', (max(line[0].width for line in lines), int(height) + 2 * margin), (0, 0, 0, 0))
        top = 0
        for image, _, line_height in lines:
            canvas.alpha_composite(image, ((canvas.width - image.width) // 2, int(top)))
            top += line_height + style['line_gap']
        return canvas, margin, height


def place_block(canvas, margin, height, style, scale_x, scale_y):
    """Scale a block to output pixels and align it on even coordinates for 4:2:0 overlay."""
    x, y = style['pos']
    top = y - {'top': 0, 'center': height / 2, 'bottom': height}[style['anchor']]
    left = round((x - canvas.width / 2) * scale_x)
    upper = round((top - margin) * scale_y)
    scaled = canvas.resize((max(1, round(canvas.width * scale_x)), max(1, round(canvas.height * scale_y))), Image.LANCZOS)
    odd_x, odd_y = left % 2, upper % 2
    even = Image.new('RGBA', ((scaled.width + odd_x + 1) // 2 * 2, (scaled.height + odd_y + 1) // 2 * 2), (0, 0, 0, 0))
    even.paste(scaled, (odd_x, odd_y))
    return even, left - odd_x, upper - odd_y
