/** Walking parsed JSON from Airbnb's responses, for the checks that read them directly. */

export type Json = Record<string, unknown>;

export const isRecord = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);

export const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** Every object in a parsed JSON tree, depth first, parents before children. */
export function* objects(root: unknown): Generator<Json> {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push(node[i]);
    } else if (isRecord(node)) {
      yield node;
      const values = Object.values(node);
      for (let i = values.length - 1; i >= 0; i--) stack.push(values[i]);
    }
  }
}
