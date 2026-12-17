import { getSourceLocation, type Interface, type Model, type ModelProperty, type Operation, type Program } from '@typespec/compiler';
import { stateKeys } from './lib.js';

export interface ConsoleOptions {
  hidden?: boolean;
  label?: string;
  displayField?: string;
}

export interface ApiOptions {
  hidden?: boolean;
  ownerField?: string;
  public?: boolean;
}

export interface FileOptions {
  accept?: string;
  preview?: 'image';
  maxSize?: number;
  public?: boolean;
}

export interface VisibleWhen {
  field: string;
  equals?: string | boolean | number;
  notEquals?: string | boolean | number;
  in?: readonly (string | boolean | number)[];
}

export interface OperationConsole {
  label?: string;
  confirm?: string | boolean;
  placement?: readonly ('row' | 'detail' | 'bulk')[];
  visibleWhen?: VisibleWhen;
}

/** Everything the field decorators recorded on one property — the extractor (Phase 2) combines this
 * with the property's TypeSpec type to build a `FieldDefinition`. */
export interface PropertyMeta {
  unique: boolean;
  indexed: boolean;
  sensitive: boolean;
  /** `undefined` = no explicit `@hideInTable`: the per-kind default applies. */
  hideInTable?: boolean;
  displayText?: string;
  writeAs?: string;
  precision?: { precision: number; scale: number };
  tree: boolean;
  manyToMany: boolean;
  referenceToMany?: { inverseColumn?: string };
  file?: FileOptions;
  custom?: string;
  allowWildcard: boolean;
  /** raw `@jsonSchema` reference */
  jsonSchema?: string;
}

export function getTable(program: Program, model: Model): string | undefined {
  return program.stateMap(stateKeys.table).get(model) as string | undefined;
}

/** `@external` models are declared so other models can reference them, but owned elsewhere (the
 * framework's own `users`, a plugin's tables): codegen never emits them. */
export function isExternal(program: Program, model: Model): boolean {
  return program.stateMap(stateKeys.external).has(model);
}

export function getConsoleOptions(program: Program, model: Model): ConsoleOptions | undefined {
  return program.stateMap(stateKeys.console).get(model) as ConsoleOptions | undefined;
}

export interface DomainOptions {
  label?: string;
  consoleMenu?: { label: string; to: string }[];
}

/** `undefined` for a model that isn't a `@domainSettings` model. */
export function getDomainSettings(program: Program, model: Model): DomainOptions | undefined {
  return program.stateMap(stateKeys.domainSettings).get(model) as DomainOptions | undefined;
}

/** Every `@domainSettings` model, in source order (file path, then position). */
export function listDomainSettingsModels(program: Program): Model[] {
  return [...(program.stateMap(stateKeys.domainSettings).keys() as Iterable<Model>)]
    .map((model) => ({ model, at: getSourceLocation(model) }))
    .sort((a, b) => (a.at.file.path === b.at.file.path ? a.at.pos - b.at.pos : a.at.file.path < b.at.file.path ? -1 : 1))
    .map(({ model }) => model);
}

export function getApiOptions(program: Program, model: Model): ApiOptions | undefined {
  return program.stateMap(stateKeys.api).get(model) as ApiOptions | undefined;
}

export function getPropertyMeta(program: Program, prop: ModelProperty): PropertyMeta {
  const has = (key: (typeof stateKeys)[keyof typeof stateKeys]) => program.stateMap(key).has(prop);
  const get = <T>(key: (typeof stateKeys)[keyof typeof stateKeys]) => program.stateMap(key).get(prop) as T | undefined;
  return {
    unique: has(stateKeys.unique),
    indexed: has(stateKeys.indexed),
    sensitive: has(stateKeys.sensitive),
    hideInTable: get<boolean>(stateKeys.hideInTable),
    displayText: get<string>(stateKeys.displayText),
    writeAs: get<string>(stateKeys.writeAs),
    precision: get<{ precision: number; scale: number }>(stateKeys.precision),
    tree: has(stateKeys.tree),
    manyToMany: has(stateKeys.manyToMany),
    referenceToMany: get<{ inverseColumn?: string }>(stateKeys.referenceToMany),
    file: get<FileOptions>(stateKeys.file),
    custom: get<string>(stateKeys.custom),
    allowWildcard: has(stateKeys.allowWildcard),
    jsonSchema: get<string>(stateKeys.jsonSchema),
  };
}

export function getBindRef(program: Program, op: Operation): string | undefined {
  return program.stateMap(stateKeys.bind).get(op) as string | undefined;
}

export function getOperationConsole(program: Program, op: Operation): OperationConsole | undefined {
  return program.stateMap(stateKeys.opConsole).get(op) as OperationConsole | undefined;
}

/** Every `@table` model in the program in source order (file path, then position). State maps fill
 * in the order the checker happens to resolve declarations — a model referenced early is decorated
 * early — and generated output must not depend on that. `@external` models (the framework's own
 * tables, declared so they can be referenced) are left out unless asked for. */
export function listTableModels(program: Program, opts: { includeExternal?: boolean } = {}): Model[] {
  const position = (model: Model) => {
    const { file, pos } = getSourceLocation(model);
    return { path: file.path, pos };
  };
  return [...(program.stateMap(stateKeys.table).keys() as Iterable<Model>)]
    .filter((model) => opts.includeExternal || !isExternal(program, model))
    .map((model) => ({ model, at: position(model) }))
    .sort((a, b) => (a.at.path === b.at.path ? a.at.pos - b.at.pos : a.at.path < b.at.path ? -1 : 1))
    .map(({ model }) => model);
}

/** The `@operations(model)` interfaces attached to `model` (validation rejects more than one). */
export function getOperationInterfaces(program: Program, model: Model): Interface[] {
  const out: Interface[] = [];
  for (const [iface, target] of program.stateMap(stateKeys.operations) as Map<Interface, Model>) {
    if (target === model) out.push(iface);
  }
  return out;
}

/** Every `@operations` interface in the program with the model it targets. */
export function listOperationInterfaces(program: Program): [Interface, Model][] {
  return [...(program.stateMap(stateKeys.operations) as Map<Interface, Model>)];
}
