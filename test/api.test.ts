import { describe, expect, it } from 'vitest';
import { checkApi, checkModule, publicModules } from '../scripts/api-check.ts';

describe('public API', () => {
  it('is declared in the public modules alone', () => {
    expect(checkApi()).toEqual([]);
  });
  it('covers every entry point and the modules they export', () => {
    expect(publicModules()).toEqual(expect.arrayContaining(['index.ts', 'entry-native.ts', 'public.ts', 'types.ts', 'errors.ts', 'testing/index.ts']));
    expect(publicModules().some((m) => m.startsWith('implementation/') || m.startsWith('test/'))).toBe(false);
  });
  it('fails an export whose type is inferred from another file', () => {
    const source = "import { makeCreateClient } from './implementation/client.ts';\nexport const createClient = makeCreateClient(null);\n";
    expect(checkModule('index.ts', source)).toHaveLength(1);
  });
  it('fails a re-export from the implementation', () => {
    expect(checkModule('public.ts', "export type { Call } from './implementation/call.ts';\n")).toHaveLength(1);
  });
});
