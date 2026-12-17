import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineDomain, defineModel, type FieldDefinition, type CustomOperationDefinition, type DefineModelConfig, type ModelDefinition, type OperationEntry, type PipelineFn } from '../core/index.js';
import { BUILTIN_OPERATIONS } from '../typespec/index.js';
import type { DomainDefinition } from '../core/domain.js';
import type { ExtractedDomain, ExtractedModel, ExtractedOperation } from './extract-tsp.js';

async function loadImplementation(model: ExtractedModel, op: ExtractedOperation): Promise<PipelineFn> {
  const { file, exportName } = op.implementation;
  const where = `model '${model.name}' operation '${op.name}' (${path.relative(process.cwd(), file)}#${exportName})`;

  let mod: Record<string, unknown>;
  try {
    mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${where}: ${message}`, { cause: err });
  }

  const impl = mod[exportName];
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
    if (!op.implemented) continue; // a builtin with no override → the default pipeline
    const pipeline = await loadImplementation(model, op);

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

  const fields = { ...model.fields };
  for (const [name, binding] of Object.entries(model.jsonSchemas)) {
    const mod = (await import(pathToFileURL(binding.file).href)) as Record<string, unknown>;
    const schema = mod[binding.exportName];
    if (schema === undefined) throw new Error(`model '${model.name}' field '${name}': ${path.relative(process.cwd(), binding.file)} has no export '${binding.exportName}'`);
    fields[name] = { ...fields[name], schema } as FieldDefinition;
  }
  const config: DefineModelConfig = { fields };
  if (model.description !== undefined) config.description = model.description;
  if (Object.keys(operations).length > 0) config.operations = operations;
  if (model.console !== undefined) config.console = model.console;
  if (model.api !== undefined) config.api = model.api;
  return defineModel(model.name, config);
}

/** The `DomainDefinition` of an extracted `@domainSettings` model, named after the folder it lives in. */
export function loadDomainDefinition(name: string, domain: ExtractedDomain): DomainDefinition {
  return defineDomain(name, { label: domain.label, settings: domain.settings, consoleMenu: domain.consoleMenu });
}
