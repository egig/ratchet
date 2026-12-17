import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { ModelDefinition } from '../core/model.js';
import type { ExtractedModel } from './extract-tsp.js';

export interface ScannedModel {
  filePath: string;
  exportName: string;
  model: ModelDefinition;
  /** set for the framework's own built-in models (src/codegen/builtins.ts) — e.g. `'@egig/ratchet/auth'`
   * for User/Role/Session, `'@egig/ratchet-automation'` for a plugin's models (`RatchetPlugin.module`). When set,
   * codegen imports the model from this package specifier instead of a relative filesystem path. */
  builtinPackage?: string;
  /** this model's Domain (ADR 0001), inferred from the top-level `modelsDir` subdirectory its file
   * lives in (`folderDomainOf`); undefined for a model declared directly under `modelsDir`. Builtins set this
   * explicitly (see builtins.ts) since they aren't reachable by this scan. */
  domain?: string;
  /** set for a model declared in a `.tsp` file (`scanTspModels`) — every app model: the declaration data,
   * including where each operation's implementation lives — codegen needs those locations to emit
   * imports, which the loaded `model` alone no longer records. */
  tsp?: ExtractedModel;
}

export function assertNoDuplicateNames(scanned: ScannedModel[]): void {
  const seen = new Map<string, string>();
  for (const { model, filePath } of scanned) {
    const existing = seen.get(model.name);
    if (existing) {
      throw new Error(
        `duplicate model name '${model.name}' declared in both '${existing}' and '${filePath}' — model names must be unique (they double as the table name and REST route segment).`,
      );
    }
    seen.set(model.name, filePath);
  }
}

export function assertReferencesResolve(scanned: ScannedModel[]): void {
  const names = new Set(scanned.map((s) => s.model.name));
  for (const { model } of scanned) {
    for (const [key, f] of Object.entries(model.fields)) {
      if ((f.kind === 'reference' || f.kind === 'manyToMany' || f.kind === 'tree' || f.kind === 'referenceToMany') && !names.has(f.targetModel)) {
        throw new Error(
          `model '${model.name}': field '${key}' references unknown model '${f.targetModel}'. ` +
            `Known models: ${[...names].join(', ') || '(none)'}`,
        );
      }
    }
  }
}

/** `*.model.ts` (`defineModel`) files stopped being scanned when models moved to TypeSpec. Leaving
 * them to be ignored silently would drop their tables from the next migration, so name each one. */
export async function assertNoLegacyModelFiles(modelsDir: string): Promise<void> {
  const entries = await readdir(modelsDir, { withFileTypes: true, recursive: true });
  const legacy = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.model.ts'))
    .map((entry) => path.relative(process.cwd(), path.join(entry.parentPath, entry.name)))
    .sort();
  if (legacy.length === 0) return;
  throw new Error(
    `${legacy.length} legacy model file${legacy.length === 1 ? '' : 's'} found — \`*.model.ts\` files are no longer scanned; declare each model in a \`.tsp\` file instead (see docs: Models & Fields):\n` +
      legacy.map((file) => `  ${file}`).join('\n'),
  );
}
