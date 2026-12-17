import { compile, NodeHost, type Diagnostic, type Program } from '@typespec/compiler';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LIBRARY_MAIN = path.resolve(import.meta.dirname, '../../src/typespec/main.tsp');

export interface TspResult {
  program: Program;
  /** the temp project directory — `files` were written beneath it */
  dir: string;
  diagnostics: readonly Diagnostic[];
  /** `code` of every error, e.g. `@egig/ratchet/duplicate-table` */
  errors: string[];
}

/**
 * Compiles a throwaway TypeSpec project against the library *source* (`src/typespec/main.tsp`).
 * `files` maps relative paths to contents; `models.tsp` is the entry point and has the library
 * import and `using Ratchet;` prepended, so a test body starts at the first declaration. Other
 * files are written verbatim (`.ts` implementations, extra `.tsp`).
 */
export async function compileTsp(files: Record<string, string>): Promise<TspResult & { cleanup: () => void }> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ratchet-tsp-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    const body = rel === 'models.tsp' ? `import "${LIBRARY_MAIN}";\nusing Ratchet;\n${content}` : content;
    writeFileSync(full, body);
  }
  const program = await compile(NodeHost, path.join(dir, 'models.tsp'), { noEmit: true });
  return {
    program,
    dir,
    diagnostics: program.diagnostics,
    errors: program.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** Convenience for the common case: one `.tsp` source, optionally with a sibling `models.ts`. */
export async function compileModels(source: string, implementation?: string) {
  return compileTsp({ 'models.tsp': source, ...(implementation === undefined ? {} : { 'models.ts': implementation }) });
}
