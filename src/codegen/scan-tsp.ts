import path from 'node:path';
import { compileTspDir } from './compile-tsp.js';
import { folderDomainOf } from './domain-path.js';
import { extractModels } from './extract-tsp.js';
import { loadModelDefinition } from './load-tsp.js';
import type { ScannedModel } from './scan.js';

/**
 * The TypeSpec counterpart of `scanModels`: compiles `modelsDir`'s `.tsp` files, extracts each
 * `@table` model, loads its operation implementations, and returns the same `ScannedModel` shape
 * the rest of codegen already consumes (`filePath` is the `.tsp` file; `exportName` the TypeSpec
 * model's name). Like `scanModels` it doesn't check cross-model rules — `generate()` runs
 * `assertNoDuplicateNames`/`assertReferencesResolve` against the merged list.
 */
export async function scanTspModels(modelsDir: string): Promise<ScannedModel[]> {
  const program = await compileTspDir(modelsDir);
  if (!program) return [];

  const scanned: ScannedModel[] = [];
  for (const extracted of extractModels(program)) {
    scanned.push({
      filePath: extracted.sourceFile,
      exportName: extracted.exportName,
      model: await loadModelDefinition(extracted),
      domain: folderDomainOf(modelsDir, path.dirname(extracted.sourceFile)),
      tsp: extracted,
    });
  }
  return scanned;
}
