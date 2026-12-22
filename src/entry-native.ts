/** Node, Bun and Deno: impit is the default transport. */
import { makeCreateClient } from './implementation/client.ts';
import { impitTransport } from './implementation/transport/impit.ts';
import type { Client, ClientOptions } from './types.ts';

export * from './public.ts';

/** One client holds one request budget. Create one per process. */
export const createClient: (options?: ClientOptions) => Client = makeCreateClient(impitTransport);
