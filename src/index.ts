/** Browsers, workers and edge runtimes: no default transport. */
import { makeCreateClient } from './implementation/client.ts';
import type { Client, ClientOptions } from './types.ts';

export * from './public.ts';

/** One client holds one request budget. Create one per process. */
export const createClient: (options?: ClientOptions) => Client = makeCreateClient(null);
