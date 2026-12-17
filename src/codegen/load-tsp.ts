import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineModel, type CustomOperationDefinition, type DefineModelConfig, type ModelDefinition, type OperationEntry, type PipelineFn } from '../core/index.js';
import { BUILTIN_OPERATIONS } from '../typespec/index.js';
import type { ExtractedModel, ExtractedOperation } from './extract-tsp.js';

async function loadImplementation(model: ExtractedModel, op: ExtractedOperation): Promise<PipelineFn | undefined> {
  const { file, exportName, explicit } = op.implementation;
  const where = `model '${model.name}' operation '${op.name}' (${path.relative(process.cwd(), file)}#${exportName})`;

  let mod: Record<string, unknown>;
  try {
    mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  } catch (err) {
    // A missing conventional file is only legal for create/update/remove (the default pipeline
    // applies) — and `validate.ts` already reported every other case at compile time.
    if (!explicit && BUILTIN_OPERATIONS.has(op.name) && (err as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND') return undefined;
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${where}: ${message}`, { cause: err });
  }

  const impl = mod[exportName];
  if (impl === undefined && !explicit && BUILTIN_OPERATIONS.has(op.name)) return undefined;
  if (typeof impl !== 'function') {
    throw new Error(`${where}: expected a pipeline function (e.g. pipe(...)), found ${impl === undefined ? 'no export' : typeof impl}`);
  }
  return impl as PipelineFn;
}

/**
 * Turns an `ExtractedModel` into the `ModelDefinition` the rest of the framework consumes, by
 * importing each operation's implementation and running the result through `defineModel` — the
 * single place that applies default pipelines and re-checks the structural rules, so a model
 * declared in TypeSpec and one declared in code can't diverge.
 */
export async function loadModelDefinition(model: ExtractedModel): Promise<ModelDefinition> {
  const operations: Record<string, OperationEntry> = {};
  for (const op of model.operations) {
    const pipeline = await loadImplementation(model, op);
    if (pipeline === undefined) continue; // builtin with no implementation → default pipeline

    if (BUILTIN_OPERATIONS.has(op.name)) {
      operations[op.name] = pipeline;
      continue;
    }
    const definition: CustomOperationDefinition = { pipeline };
    if (op.description !== undefined) definition.description = op.description;
    if (Object.keys(op.params).length > 0) definition.params = op.params;
    if (op.console !== undefined) definition.console = op.console;
    operations[op.name] = definition;
  }

  const config: DefineModelConfig = { fields: model.fields };
  if (model.description !== undefined) config.description = model.description;
  if (Object.keys(operations).length > 0) config.operations = operations;
  if (model.console !== undefined) config.console = model.console;
  if (model.api !== undefined) config.api = model.api;
  return defineModel(model.name, config);
}
