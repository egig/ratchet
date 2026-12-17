import path from 'node:path';
import { compileTspDir } from './compile-tsp.js';
import { folderDomainOf } from './domain-path.js';
import { extractDomains, extractModels } from './extract-tsp.js';
import { loadDomainDefinition, loadModelDefinition } from './load-tsp.js';
import type { ScannedModel } from './scan.js';
import type { ScannedDomain } from './scan-domains.js';

/**
 * Compiles `modelsDir`'s `.tsp` files once and returns what they declare in the shapes the rest of
 * codegen consumes: each `@table` model as a `ScannedModel` (operations loaded), each
 * `@domainSettings` model as a `ScannedDomain`. `filePath` is the `.tsp` file; `exportName` the
 * TypeSpec model's name. Cross-model rules (unique names, resolvable references, a Domain matching
 * its folder) are checked by `generate()` against the merged lists, not here.
 */
export async function scanTsp(modelsDir: string): Promise<{ models: ScannedModel[]; domains: ScannedDomain[] }> {
  const program = await compileTspDir(modelsDir);
  if (!program) return { models: [], domains: [] };

  const models: ScannedModel[] = [];
  for (const extracted of extractModels(program)) {
    models.push({
      filePath: extracted.sourceFile,
      exportName: extracted.exportName,
      model: await loadModelDefinition(extracted),
      domain: folderDomainOf(modelsDir, path.dirname(extracted.sourceFile)),
      tsp: extracted,
    });
  }

  const domains: ScannedDomain[] = [];
  for (const extracted of extractDomains(program)) {
    // a Domain *is* its folder (ADR 0001), so settings at the root of modelsDir belong to nothing
    const name = folderDomainOf(modelsDir, path.dirname(extracted.sourceFile));
    if (name === undefined) {
      throw new Error(
        `Domain Settings '${extracted.exportName}' (${path.relative(process.cwd(), extracted.sourceFile)}) must live in a subfolder of modelsDir — the folder's name is the Domain's name.`,
      );
    }
    domains.push({ filePath: extracted.sourceFile, exportName: extracted.exportName, domain: loadDomainDefinition(name, extracted), tsp: extracted });
  }
  return { models, domains };
}

export async function scanTspModels(modelsDir: string): Promise<ScannedModel[]> {
  return (await scanTsp(modelsDir)).models;
}
