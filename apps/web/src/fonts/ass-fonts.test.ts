import { describe, expect, it } from 'vitest';
import { assFontNames, fontNameInAss, projectFontSources, resolveFonts, type FontSource } from './ass-fonts';

const source = (origin: FontSource['origin'], ref: string, stem: string, families: string[], full_name: string | null, postscript_name: string | null): FontSource => ({
  origin, ref, stem, info: { families, full_name, postscript_name },
});
const bundled = [
  source('bundled', 'Mongdol-Black.ttf', 'Mongdol-Black', ['Mongdol', 'Mongdol Black'], 'Mongdol Black', 'Mongdol-Black'),
  source('bundled', 'Pretendard-Black.ttf', 'Pretendard-Black', ['Pretendard Black', 'Pretendard'], 'Pretendard Black', 'Pretendard-Black'),
  source('bundled', 'Gaegu-Bold.ttf', 'Gaegu-Bold', ['Gaegu', '개구쟁이'], 'Gaegu Bold', 'Gaegu-Bold'),
];
const project = [source('project', 'media-1', 'Pretendard-Black', ['Pretendard Black', 'Pretendard'], 'Pretendard Black', 'Pretendard-Black')];

describe('projectFontSources', () => {
  const media = (id: string, projectId: string, name: string) => ({ id, project_id: projectId, name, kind: 'font', status: 'ready', probe: JSON.stringify({ families: [name], full_name: name, postscript_name: name }) });
  it('keeps this project fonts and library fonts, and drops other projects fonts outside the library', () => {
    const sources = projectFontSources([media('own', 'p1', 'Own.ttf'), media('other', 'p2', 'Other.ttf'), media('library', 'p2', 'Library.ttf')], 'p1', new Set(['library']));
    expect(sources.map((font) => font.ref)).toEqual(['own', 'library']);
    expect(sources[0]).toMatchObject({ origin: 'project', stem: 'Own', info: { families: ['Own.ttf'] } });
  });
});

describe('resolveFonts', () => {
  it('resolves file name, full name, postscript name and family name to the same font', () => {
    const refs = resolveFonts(['Mongdol-Black', 'mongdol black', 'MONGDOL'], [], bundled);
    expect([...refs.values()].map((font) => font.ref)).toEqual(['Mongdol-Black.ttf', 'Mongdol-Black.ttf', 'Mongdol-Black.ttf']);
    expect(resolveFonts(['개구쟁이', 'Gaegu Bold'], [], bundled).get('개구쟁이')?.ref).toBe('Gaegu-Bold.ttf');
  });

  it('prefers the project font over the bundled font of the same name', () => {
    const refs = resolveFonts(['Pretendard Black', 'Pretendard-Black', 'Mongdol Black'], project, bundled);
    expect([...refs.values()].map((font) => font.ref)).toEqual(['media-1', 'media-1', 'Mongdol-Black.ttf']);
  });

  it('sends unknown names to the bundled Pretendard Black', () => {
    const refs = resolveFonts(['Cafe24 Ssurround'], [], bundled);
    expect(refs.get('Cafe24 Ssurround')?.ref).toBe('Pretendard-Black.ttf');
  });
});

describe('ass font names', () => {
  const ass = ['[V4+ Styles]', 'Format: Name, Fontname, Fontsize', 'Style: A,Mongdol-Black,80', 'Style: B,Unknown Face,40', '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', 'Dialogue: 0,0:00:00.00,0:00:01.00,A,,0,0,0,,{\\fnGaegu Bold\\c&H00FFFF&}hi'].join('\n');

  it('collects style fonts and \\fn overrides', () => {
    expect(assFontNames(ass).sort()).toEqual(['Gaegu Bold', 'Mongdol-Black', 'Unknown Face']);
  });

  it('rewrites each of them to the name libass finds in the resolved font file', () => {
    const resolved = resolveFonts(assFontNames(ass), [], bundled);
    const rewritten = fontNameInAss(ass, resolved);
    expect(rewritten).toContain('Style: A,Mongdol Black,80');
    expect(rewritten).toContain('Style: B,Pretendard Black,40');
    expect(rewritten).toContain('{\\fnGaegu Bold\\c&H00FFFF&}hi');
  });
});
