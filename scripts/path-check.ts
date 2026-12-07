/**
 * The path-allowlist check: fails when a change touches a path the repair
 * agent may not edit. `node scripts/path-check.ts <base-ref> [head-ref]`. On a
 * public repository this required check is the real enforcement, since push
 * rulesets that restrict file paths need a private repository on a paid plan.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;

export interface AgentPaths {
  allowed: string[];
  except: string[];
}

export function parseAgentPaths(json: string): AgentPaths {
  const { allowed, except } = JSON.parse(json) as AgentPaths;
  return { allowed, except };
}

export function agentPaths(): AgentPaths {
  return parseAgentPaths(readFileSync(`${root}contract/agent-paths.json`, 'utf8'));
}

function matches(path: string, pattern: string): boolean {
  return pattern.endsWith('/') ? path.startsWith(pattern) : path === pattern;
}

/** Whether the repair agent may edit a path: it is under an allowed pattern and not an exception. */
export function isAgentEditable(path: string, paths: AgentPaths): boolean {
  return paths.allowed.some((p) => matches(path, p)) && !paths.except.some((p) => matches(path, p));
}

/** Paths a diff touches, renames counted at both ends. */
export function changedPaths(base: string, head: string): string[] {
  const out = execFileSync('git', ['diff', '--name-status', '-M', `${base}...${head}`], { cwd: root, encoding: 'utf8' });
  return out
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => line.split('\t').slice(1));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [base, head = 'HEAD'] = process.argv.slice(2);
  if (!base) throw new Error('usage: path-check.ts <base-ref> [head-ref]');
  // The list comes from the base, so a change cannot loosen its own check.
  const paths = parseAgentPaths(execFileSync('git', ['show', `${base}:contract/agent-paths.json`], { cwd: root, encoding: 'utf8' }));
  const touched = changedPaths(base, head).filter((p) => !isAgentEditable(p, paths));
  if (touched.length > 0) {
    console.error('This change touches paths only the maintainer may change:');
    for (const p of touched) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log('every path touched is one the agent may edit');
}
