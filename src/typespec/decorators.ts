import type { DecoratorContext, Interface, Model, ModelProperty, Operation, Type } from '@typespec/compiler';
import { stateKeys } from './lib.js';
import type { DomainOptions, ApiOptions, ConsoleOptions, FileOptions, OperationConsole } from './accessors.js';

type StateKey = (typeof stateKeys)[keyof typeof stateKeys];

function store<T>(ctx: DecoratorContext, key: StateKey, target: Type, value: T): void {
  ctx.program.stateMap(key).set(target, value);
}

/**
 * The decorator implementations behind `main.tsp`'s `extern dec` declarations. They only *record*
 * what was written — every rule (right target type, no duplicates, files exist, ...) lives in
 * `validate.ts`, which runs once the whole program is resolved. A decorator runs while its own
 * declaration is still being checked, when sibling types may not exist yet.
 */
export const decorators = {
  table: (ctx: DecoratorContext, target: Model, name: string) => store(ctx, stateKeys.table, target, name),
  external: (ctx: DecoratorContext, target: Model) => store(ctx, stateKeys.external, target, true),
  console: (ctx: DecoratorContext, target: Model, options: ConsoleOptions) => store(ctx, stateKeys.console, target, options),
  domainSettings: (ctx: DecoratorContext, target: Model, options?: DomainOptions) =>
    store(ctx, stateKeys.domainSettings, target, options ?? {}),
  api: (ctx: DecoratorContext, target: Model, options: ApiOptions) => store(ctx, stateKeys.api, target, options),

  unique: (ctx: DecoratorContext, target: ModelProperty) => store(ctx, stateKeys.unique, target, true),
  indexed: (ctx: DecoratorContext, target: ModelProperty) => store(ctx, stateKeys.indexed, target, true),
  sensitive: (ctx: DecoratorContext, target: ModelProperty) => store(ctx, stateKeys.sensitive, target, true),
  hideInTable: (ctx: DecoratorContext, target: ModelProperty, hidden?: boolean) =>
    store(ctx, stateKeys.hideInTable, target, hidden ?? true),
  displayText: (ctx: DecoratorContext, target: ModelProperty, text: string) => store(ctx, stateKeys.displayText, target, text),
  writeAs: (ctx: DecoratorContext, target: ModelProperty, key: string) => store(ctx, stateKeys.writeAs, target, key),
  precision: (ctx: DecoratorContext, target: ModelProperty, precision: number, scale: number) =>
    store(ctx, stateKeys.precision, target, { precision, scale }),
  tree: (ctx: DecoratorContext, target: ModelProperty) => store(ctx, stateKeys.tree, target, true),
  manyToMany: (ctx: DecoratorContext, target: ModelProperty) => store(ctx, stateKeys.manyToMany, target, true),
  referenceToMany: (ctx: DecoratorContext, target: ModelProperty, inverseColumn?: string) =>
    store(ctx, stateKeys.referenceToMany, target, { inverseColumn }),
  file: (ctx: DecoratorContext, target: ModelProperty, options?: FileOptions) =>
    store(ctx, stateKeys.file, target, options ?? {}),
  custom: (ctx: DecoratorContext, target: ModelProperty, name: string) => store(ctx, stateKeys.custom, target, name),
  jsonSchema: (ctx: DecoratorContext, target: ModelProperty, ref: string) => store(ctx, stateKeys.jsonSchema, target, ref),
  allowWildcard: (ctx: DecoratorContext, target: ModelProperty) => store(ctx, stateKeys.allowWildcard, target, true),

  operations: (ctx: DecoratorContext, target: Interface, model: Model) => store(ctx, stateKeys.operations, target, model),
  bind: (ctx: DecoratorContext, target: Operation, ref: string) => store(ctx, stateKeys.bind, target, ref),
  opConsole: (ctx: DecoratorContext, target: Operation, options: OperationConsole) =>
    store(ctx, stateKeys.opConsole, target, options),
};
