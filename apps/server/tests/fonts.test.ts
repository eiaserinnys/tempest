import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { agent, call, director, setup, teardown } from './helpers.js';

afterEach(teardown);
const bundledDir = new URL('../../../worker/tempest_worker/fonts/', import.meta.url);
const files = readdirSync(bundledDir).filter((name) => /\.(ttf|otf)$/i.test(name)).sort();

describe('bundled fonts', () => {
  it('lists every bundled font with its names for a reader', async () => {
    const response = await call(setup(), 'GET', '/api/fonts', undefined, director);
    expect(response.statusCode).toBe(200);
    const fonts = response.json() as { file: string; families: string[]; full_name: string | null; postscript_name: string | null; size: number }[];
    expect(fonts.map((font) => font.file)).toEqual(files);
    const mongdol = fonts.find((font) => font.file === 'Mongdol-Black.ttf')!;
    expect(mongdol.postscript_name).toBe('Mongdol-Black');
    expect(mongdol.families.some((family) => family.startsWith('Mongdol'))).toBe(true);
    expect(mongdol.size).toBe(readFileSync(new URL('Mongdol-Black.ttf', bundledDir)).length);
  });

  it('serves the bytes of a listed font and nothing else', async () => {
    const app = setup();
    const served = await call(app, 'GET', '/api/fonts/Gaegu-Bold.ttf', undefined, agent);
    expect(served.statusCode).toBe(200);
    expect(Buffer.compare(served.rawPayload, readFileSync(new URL('Gaegu-Bold.ttf', bundledDir)))).toBe(0);
    expect((await call(app, 'GET', '/api/fonts/OFL.txt', undefined, director)).statusCode).toBe(404);
    expect((await call(app, 'GET', '/api/fonts/..%2Fpyproject.toml', undefined, director)).statusCode).toBe(404);
  });

  it('rejects requests without a login', async () => {
    const app = setup();
    expect((await call(app, 'GET', '/api/fonts', undefined, {})).statusCode).toBe(401);
    expect((await call(app, 'GET', '/api/fonts/Gaegu-Bold.ttf', undefined, {})).statusCode).toBe(401);
  });
});
