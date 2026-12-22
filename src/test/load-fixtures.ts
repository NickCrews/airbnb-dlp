/**
 * Loads the recorded fixtures through Vite, so the same code runs under
 * Node, Bun, Deno and in a browser: each file is inlined as a data URL
 * (vitest.config.ts lists .json.gz as an asset) and decompressed with
 * DecompressionStream.
 */
import type { Fixture } from './fixture-suite.ts';

declare global {
  interface ImportMeta {
    /** Vite's glob import, as this file uses it. */
    glob<T>(pattern: string, options: { query: string; import: string; eager: true }): Record<string, T>;
  }
}

const files = import.meta.glob<string>('../../fixtures/*/*.json.gz', { query: '?inline', import: 'default', eager: true });

async function gunzipDataUrl(url: string): Promise<string> {
  const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

/** Each fixture with its path under fixtures/, such as `listings/austin-tx.json.gz`. */
export async function loadFixtureFiles(): Promise<{ file: string; fixture: Fixture }[]> {
  return Promise.all(
    Object.entries(files)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(async ([path, url]) => ({ file: path.replace(/^.*\/fixtures\//, ''), fixture: JSON.parse(await gunzipDataUrl(url)) as Fixture })),
  );
}

export async function loadFixtures(): Promise<Fixture[]> {
  return (await loadFixtureFiles()).map((f) => f.fixture);
}
