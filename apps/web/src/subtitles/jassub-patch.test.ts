import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const jassubDir = dirname(createRequire(import.meta.url).resolve('jassub/package.json'));

describe('jassub 렌더러 패치', () => {
  it.each(['webgl2-renderer.js', 'webgl1-renderer.js', '2d-renderer.js'])(
    '%s 가 GPU 저지연 모드(desynchronized)를 켜지 않는다',
    (file) => {
      const src = readFileSync(join(jassubDir, 'dist', 'worker', 'renderers', file), 'utf8');
      expect(src).not.toMatch(/desynchronized:\s*true/);
      expect(src).toMatch(/desynchronized:\s*false/);
    },
  );
});
