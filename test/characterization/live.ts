/**
 * Runs characterization cases against airbnb.com. Each case provokes a
 * refusal, which leaves this machine's IP address refused for longer than 30
 * minutes, so a case runs only when named in CHARACTERIZE, and each on an IP
 * address of its own (the live check gives each a runner):
 *
 *   CHARACTERIZE=safety-net pnpm exec vitest run test/characterization/
 *
 * CHARACTERIZE_OUT (default .rate-limit/characterization) receives each case's
 * experiment outputs, which research/rate-limit/scripts/record.ts can record.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type ExperimentResult, type Plan, runExperiment } from '../../research/rate-limit/scripts/experiment.ts';

export const selected = (name: string): boolean => (process.env.CHARACTERIZE ?? '').split(',').some((c) => c === name || c === 'all');

export interface Model {
  windows: { seconds: number; limit: number; tolerance: number }[];
  refusal: { status: number; header: string; lastsAtLeastSeconds: number };
}
export const model = JSON.parse(readFileSync(new URL('../../research/rate-limit/model.json', import.meta.url), 'utf8')) as Model;
export const shortWindow = model.windows.reduce((a, b) => (a.seconds < b.seconds ? a : b));
export const longWindow = model.windows.reduce((a, b) => (a.seconds > b.seconds ? a : b));

/** Runs a plan from this machine; fails if the IP address was refused before it started. */
export async function run(plan: Plan): Promise<Extract<ExperimentResult, { unusable: null }>> {
  const out = resolve(process.env.CHARACTERIZE_OUT ?? '.rate-limit/characterization', plan.name);
  const result = await runExperiment(plan, out);
  if (result.unusable) throw new Error(`this IP address was refused before the case started, so it cannot be characterized here: ${JSON.stringify(result.unusable)} (${join(out, 'unusable.json')})`);
  return result;
}
