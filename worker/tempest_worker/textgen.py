from pathlib import Path
import os
import re
from xml.sax.saxutils import escape

BUNDLED_FONTS = Path(__file__).with_name('fonts')


def font_environment(ctx, ass, warnings):
    directories = [BUNDLED_FONTS, *(Path(folder) for folder in ctx.config.font_dirs)]
    fonts = []
    aliases = []
    for directory in directories:
        if not directory.is_dir():
            continue
        for path in sorted(directory.iterdir()):
            if path.suffix.lower() not in ('.ttf', '.otf'):
                continue
            data = ctx.execute_program('fc-query', ['--format', '%{family}\n%{charset}\n', path]).decode().splitlines()
            if len(data) < 2:
                continue
            families = data[0].split(',')
            ranges = []
            for item in data[1].split():
                parts = item.split('-')
                ranges.append((int(parts[0], 16), int(parts[-1], 16)))
            fonts.append((path.stem, families, ranges))
            aliases.append(f'<alias><family>{escape(path.stem)}</family><prefer><family>{escape(families[-1])}</family></prefer></alias>')
    missing = warn_fonts(ass, fonts, warnings)
    for name in missing:
        aliases.append(f'<alias><family>{escape(name)}</family><prefer><family>Pretendard Black</family></prefer></alias>')
    config = ctx.directory / 'fonts.conf'
    dirs = ''.join(f'<dir>{escape(str(path.resolve()))}</dir>' for path in directories if path.is_dir())
    cache = ctx.directory / 'font-cache'
    config.write_text(f'<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>{dirs}<cachedir>{escape(str(cache))}</cachedir>{"".join(aliases)}<match target="pattern"><edit name="family" mode="append"><string>Pretendard</string></edit></match></fontconfig>', encoding='utf-8')
    return {**os.environ, 'FONTCONFIG_FILE': str(config)}


def warn_fonts(ass, fonts, warnings):
    style_format, event_format, styles = [], [], {}
    missing_fonts = set()
    section = ''
    for line in ass.splitlines():
        line = line.strip()
        if line.startswith('['):
            section = line.lower()
        elif line.lower().startswith('format:'):
            fields = [part.strip().lower() for part in line[7:].split(',')]
            if section == '[v4+ styles]':
                style_format = fields
            elif section == '[events]':
                event_format = fields
        elif section == '[v4+ styles]' and line.startswith('Style:'):
            values = [part.strip() for part in line[6:].split(',')]
            style = dict(zip(style_format, values))
            styles[style.get('name', '')] = style.get('fontname', '')
        elif section == '[events]' and line.startswith('Dialogue:'):
            values = line[9:].lstrip().split(',', max(0, len(event_format) - 1))
            event = dict(zip(event_format, values))
            name = styles.get(event.get('style', ''), '')
            font = next((font for font in fonts if name.casefold() in [font[0].casefold(), *(family.casefold() for family in font[1])]), None)
            if font is None:
                warnings.append(f'font not found: {name} (Pretendard used)')
                missing_fonts.add(name)
                continue
            drawing = False
            for part in re.split(r'(\{[^}]*\})', event.get('text', '')):
                if part.startswith('{'):
                    modes = re.findall(r'\\p(\d+)', part)
                    if modes:
                        drawing = int(modes[-1]) != 0
                    continue
                if drawing:
                    continue
                text = re.sub(r'\\[Nnh]', ' ', part)
                missing = ''.join(dict.fromkeys(char for char in text if not char.isspace() and not any(start <= ord(char) <= end for start, end in font[2])))
                if missing:
                    warnings.append(f'font {name}: fallback glyphs {missing}')
    return missing_fonts
