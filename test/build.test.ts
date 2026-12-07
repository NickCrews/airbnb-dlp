import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from '../scripts/build.ts';

const root = new URL('..', import.meta.url).pathname;

describe('package build', () => {
  const out = mkdtempSync(join(tmpdir(), 'airbnb-dlp-build-'));
  const files: string[] = [];
  beforeAll(() => {
    build(out);
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push(relative(out, path));
      }
    };
    walk(out);
  }, 60_000);
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it.each(['index.js', 'index.d.ts', 'entry-native.js', 'entry-native.d.ts', 'testing/index.js', 'testing/index.d.ts'])('ships the entry point %s', (file) => {
    expect(files).toContain(file);
  });
  it('ships the transport the live check loads from an installed package', () => {
    expect(files).toContain('implementation/transport/impit.js');
  });
  it('ships no tests', () => {
    expect(files.filter((f) => /(^|\/)test\//.test(f))).toEqual([]);
  });
});

describe('benchmark', () => {
  it('loads the transport from a path that exists', () => {
    expect(existsSync(join(root, 'src/implementation/transport/impit.ts'))).toBe(true);
  });
});
