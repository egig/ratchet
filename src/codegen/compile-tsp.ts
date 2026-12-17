import { compile, getSourceLocation, NodeHost, type Diagnostic, type Program } from '@typespec/compiler';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

/** Every `*.tsp` file under `modelsDir`, sorted so compilation (and every diagnostic list) is
 * deterministic. `node_modules` and dot-directories are skipped — a vendored package's own `.tsp`
 * files are libraries to import, not models to scan. */
export async function findTspFiles(modelsDir: string): Promise<string[]> {
  const entries = await readdir(modelsDir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.tsp'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !path.relative(modelsDir, file).split(path.sep).some((part) => part === 'node_modules' || part.startsWith('.')))
    .sort();
}

/** `models/shop/order.tsp:12:3 - error @egig/ratchet/reserved-field: ...` — a clickable location in
 * most terminals, which a bare compiler message ("field 'createdAt' ...") isn't. */
export function formatDiagnostic(diagnostic: Diagnostic, cwd: string = process.cwd()): string {
  // a diagnostic with no source target (e.g. a failed import) is reported without a location
  const location = getSourceLocation(diagnostic.target);
  let where = '';
  if (location) {
    const { line, character } = location.file.getLineAndCharacterOfPosition(location.pos);
    where = `${path.relative(cwd, location.file.path)}:${line + 1}:${character + 1} - `;
  }
  return `${where}${diagnostic.severity} ${diagnostic.code}: ${diagnostic.message}`;
}

export class TspCompileError extends Error {
  constructor(readonly diagnostics: readonly Diagnostic[], cwd: string) {
    const errors = diagnostics.filter((d) => d.severity === 'error');
    super(`${errors.length} error${errors.length === 1 ? '' : 's'} in the model declarations:\n${errors.map((d) => `  ${formatDiagnostic(d, cwd)}`).join('\n')}`);
    this.name = 'TspCompileError';
  }
}

/**
 * Compiles every `.tsp` file under `modelsDir` as one TypeSpec program, so models can reference
 * each other across files. Returns `undefined` when there are none. Throws `TspCompileError` on any
 * error (warnings are not fatal).
 *
 * The first file is the compilation's entry point and the rest are `additionalImports`; the
 * Ratchet library itself arrives only through the files' own `import "@egig/ratchet"`, so there is
 * exactly one copy of it in the program whichever install (workspace link or `node_modules`) that
 * resolves to.
 */
export async function compileTspDir(modelsDir: string): Promise<Program | undefined> {
  const [entry, ...rest] = await findTspFiles(modelsDir);
  if (entry === undefined) return undefined;
  const program = await compile(NodeHost, entry, { noEmit: true, additionalImports: rest });
  if (program.diagnostics.some((d) => d.severity === 'error')) throw new TspCompileError(program.diagnostics, process.cwd());
  return program;
}
