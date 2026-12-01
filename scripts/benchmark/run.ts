/**
 * Benchmarks one machine: runs the live check (src/test/live/) on the candidate
 * implementation and, if given, on a base, and measures each from the
 * client's trace. The same command runs locally and on each runner of
 * the Benchmark workflow.
 *
 *   pnpm benchmark [--candidate <dir|git ref>] [--base <dir|git ref>] [--label <name>]
 *                  [--order candidate-first|base-first] [--sustained] [--out <dir>]
 *
 * --candidate  default: this working tree, uncommitted changes included.
 * --base       optional; a git ref is checked out into a temporary worktree.
 *              Without it the result has no speed ratio.
 * --order      which runs first; the workflow alternates it across runners so
 *              neither side always gets the fresher IP address.
 * --sustained  run the live check's slow tests, its sustained load, on each side too.
 * --out        default .benchmark. Writes benchmark.json, summary.md, and for
 *              each side a <side>/ directory: the live check's output
 *              (results.json, log.txt, fill rates) and trace.ndjson.
 *
 * The workload, the checks and the measurement come from this checkout; only
 * the library under test comes from --candidate and --base. Exit code 1 when
 * the candidate's live check fails.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TraceEvent } from '../../src/types.ts';
import { readResults } from '../live-check/results.ts';
import { type ArmResult, type MachineResult, armMetrics, machineSummary } from './lib.ts';

const root = resolve(new URL('../../', import.meta.url).pathname);
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const outDir = resolve(flag('--out') ?? '.benchmark');
const label = flag('--label') ?? 'local';
const order = flag('--order') ?? 'candidate-first';
if (order !== 'candidate-first' && order !== 'base-first') throw new Error('--order must be candidate-first or base-first');
/** Time between the two sides, so the second does not start in the first one's wake. */
const PAUSE_MS = 20_000;

const cleanups: (() => void)[] = [];

/** A directory holding the implementation: as given, or a git ref checked out into a temporary worktree. */
function checkout(source: string): { dir: string; commit: string | null } {
  const asDir = resolve(source);
  if (existsSync(join(asDir, 'src', 'entry-native.ts'))) {
    let commit: string | null = null;
    try {
      commit = execFileSync('git', ['-C', asDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      const dirty = execFileSync('git', ['-C', asDir, 'status', '--porcelain', '--', 'src'], { encoding: 'utf8' }).trim();
      if (dirty) commit += '+uncommitted';
    } catch {
      // Not a git checkout: the directory alone names it.
    }
    return { dir: asDir, commit };
  }
  const dir = mkdtempSync(join(tmpdir(), 'airbnb-dlp-bench-'));
  execFileSync('git', ['-C', root, 'worktree', 'add', '--detach', dir, source], { stdio: 'ignore' });
  cleanups.push(() => {
    execFileSync('git', ['-C', root, 'worktree', 'remove', '--force', dir], { stdio: 'ignore' });
  });
  // The same dependencies as this checkout; a change that needs new ones is not benchmarkable here.
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
  const commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return { dir, commit };
}

/** Runs this checkout's live check on the library in `dir`, printing its output with the side's name. */
function liveCheck(side: string, dir: string, sideOut: string): Promise<void> {
  const tags = args.includes('--sustained') ? 'network' : 'network and not slow';
  const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs');
  const child = spawn(
    process.execPath,
    [vitest, 'run', 'src/test/live/live-check.test.ts', `--tags-filter=${tags}`, '--reporter=default', '--reporter=json', `--outputFile.json=${join(sideOut, 'results.json')}`],
    { cwd: root, env: { ...process.env, LIVE_LIB: dir, LIVE_OUT: sideOut, LIVE_TRACE: join(sideOut, 'trace.ndjson') }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const prefix = (chunk: Buffer) => chunk.toString().split('\n').filter(Boolean).map((line) => `[${side}] ${line}`).join('\n');
  child.stdout.on('data', (chunk: Buffer) => {
    const lines = prefix(chunk);
    if (lines) console.log(lines);
  });
  child.stderr.on('data', (chunk: Buffer) => {
    const lines = prefix(chunk);
    if (lines) console.error(lines);
  });
  // A failing live check exits non-zero; its results say what failed.
  return new Promise((done, fail) => {
    child.on('error', fail);
    child.on('close', () => done());
  });
}

async function measure(side: 'candidate' | 'base', source: string): Promise<ArmResult> {
  const { dir, commit } = checkout(source);
  const sideOut = join(outDir, side);
  rmSync(sideOut, { recursive: true, force: true });
  mkdirSync(sideOut, { recursive: true });
  writeFileSync(join(sideOut, 'trace.ndjson'), '');
  console.log(`\n== ${side}: ${source}${commit ? ` (${commit.slice(0, 12)})` : ''}`);
  await liveCheck(side, dir, sideOut);
  const events = readFileSync(join(sideOut, 'trace.ndjson'), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as TraceEvent);
  const resultsPath = join(sideOut, 'results.json');
  const results = existsSync(resultsPath)
    ? readResults(resultsPath)
    : { passed: false, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), tests: 0, failures: [{ test: 'live check', message: 'vitest wrote no results' }] };
  // The benchmark keeps no recorded exchanges: a live check run of its own records them.
  rmSync(join(sideOut, 'recordings.json.gz'), { force: true });
  return armMetrics(events, results, { source, commit });
}

try {
  mkdirSync(outDir, { recursive: true });
  const candidateSource = flag('--candidate') ?? '.';
  const baseSource = flag('--base');
  const sides: ('candidate' | 'base')[] = baseSource ? (order === 'base-first' ? ['base', 'candidate'] : ['candidate', 'base']) : ['candidate'];
  const results: Partial<Record<'candidate' | 'base', ArmResult>> = {};
  for (const [i, side] of sides.entries()) {
    if (i > 0) await new Promise((r) => setTimeout(r, PAUSE_MS));
    results[side] = await measure(side, side === 'candidate' ? candidateSource : baseSource!);
  }
  const candidate = results.candidate!;
  const base = results.base ?? null;
  const machine: MachineResult = {
    version: 1,
    label,
    candidate,
    base,
    speedRatio: base && base.completed && candidate.completed ? base.wallMs / candidate.wallMs : null,
  };
  writeFileSync(join(outDir, 'benchmark.json'), `${JSON.stringify(machine, null, 2)}\n`);
  const summary = machineSummary(machine);
  writeFileSync(join(outDir, 'summary.md'), summary);
  console.log(`\n${summary}`);
  console.log(`Wrote ${join(outDir, 'benchmark.json')} and ${join(outDir, 'summary.md')}.`);
  process.exitCode = candidate.completed ? 0 : 1;
} finally {
  for (const cleanup of cleanups) cleanup();
}
