/**
 * The path-allowlist check: fails when a repair agent's change touches a path
 * it may not edit. `node scripts/path-check.ts <base-ref> [head-ref]`. On a
 * public repository this required check is the real enforcement, since push
 * rulesets that restrict file paths need a private repository on a paid plan.
 *
 * .github/CODEOWNERS is the only list. A path whose last matching rule names
 * no owner needs no maintainer review, and that is exactly what the agent may
 * change: its pull requests merge without one.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;

export interface OwnerRule {
  pattern: string;
  owners: string[];
}

/**
 * Parses the part of CODEOWNERS syntax this repository uses: `*`, and paths
 * from the repository root, `/dir/` for a directory and `/file` for a file.
 * Any other pattern throws, so a pattern the check would read differently from
 * GitHub cannot loosen it.
 */
export function parseCodeowners(text: string): OwnerRule[] {
  const rules: OwnerRule[] = [];
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const [pattern, ...owners] = line.split(/\s+/);
    if (pattern !== '*' && !/^\/[^\s*?[\]!\\#]+$/.test(pattern!)) {
      throw new Error(`CODEOWNERS line ${i + 1}: unsupported pattern ${pattern}; use *, /dir/ or /file`);
    }
    rules.push({ pattern: pattern!, owners });
  }
  return rules;
}

function matches(path: string, pattern: string): boolean {
  if (pattern === '*') return true;
  const p = pattern.slice(1);
  return p.endsWith('/') ? path.startsWith(p) : path === p;
}

/**
 * Whether the repair agent may edit a path: its last matching rule names no
 * owner. A path no rule matches is maintainer-only.
 */
export function isAgentEditable(path: string, rules: OwnerRule[]): boolean {
  const rule = rules.findLast((r) => matches(path, r.pattern));
  return rule !== undefined && rule.owners.length === 0;
}

export function codeownersRules(): OwnerRule[] {
  return parseCodeowners(readFileSync(`${root}.github/CODEOWNERS`, 'utf8'));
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
  // The rules come from the base, so a change cannot loosen its own check.
  const rules = parseCodeowners(execFileSync('git', ['show', `${base}:.github/CODEOWNERS`], { cwd: root, encoding: 'utf8' }));
  const touched = changedPaths(base, head).filter((p) => !isAgentEditable(p, rules));
  if (touched.length > 0) {
    console.error('This change touches paths only the maintainer may change:');
    for (const p of touched) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log('every path touched is one the agent may edit');
}
