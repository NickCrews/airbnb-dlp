/**
 * The public API check. The exported API is the source of every module in
 * src/ outside src/implementation/ and src/test/. This check makes sure those files alone
 * determine it:
 *
 * - each public module's declarations compile from its own source, without
 *   type inference across files (TypeScript's isolated declarations), so an
 *   export's type is written out where it is exported;
 * - no public module's declarations refer to src/implementation/.
 *
 * So the implementation can change only how the API behaves, never its shape,
 * and changing the shape means editing a maintainer-only file.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const root = new URL('..', import.meta.url).pathname;
const src = join(root, 'src');

/** Every module in src/ outside src/implementation/ and src/test/, relative to src/. */
export function publicModules(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (!['implementation', 'test'].some((d) => path === join(src, d))) walk(path);
      } else if (name.endsWith('.ts')) out.push(relative(src, path));
    }
  };
  walk(src);
  return out.sort();
}

/** Problems with one public module's declarations, or none. */
export function checkModule(module: string, source: string): string[] {
  const options: ts.CompilerOptions = {
    ...ts.getDefaultCompilerOptions(),
    declaration: true,
    isolatedDeclarations: true,
    allowImportingTsExtensions: true,
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.NodeNext,
  };
  const result = ts.transpileDeclaration(source, { fileName: module, compilerOptions: options, reportDiagnostics: true });
  const problems = (result.diagnostics ?? []).map((d) => {
    const at = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
    return `${module}:${at}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`;
  });
  if (/["'][./]*implementation\//.test(result.outputText)) {
    problems.push(`${module}: its declarations refer to src/implementation/; declare the type in a public module instead`);
  }
  return problems;
}

export function checkApi(): string[] {
  return publicModules().flatMap((m) => checkModule(m, readFileSync(join(src, m), 'utf8')));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = checkApi();
  if (problems.length > 0) {
    console.error('The public API must be declared in the public modules alone:');
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`the public API is declared in ${publicModules().length} public modules`);
}
