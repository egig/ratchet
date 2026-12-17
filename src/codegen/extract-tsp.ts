import { getDoc, getMaxLength, getSourceLocation, type Interface, type Model, type ModelProperty, type Operation, type Program, type Scalar, type Value } from '@typespec/compiler';
import { existsSync } from 'node:fs';
import { readExports } from '../typespec/exports.js';
import {
  getApiOptions,
  getConsoleOptions,
  getDomainSettings,
  listDomainSettingsModels,
  getOperationConsole,
  getOperationInterfaces,
  getPropertyMeta,
  getTable,
  listTableModels,
  type OperationBinding,
  resolveBinding,
  resolveJsonSchemaRef,
  type JsonSchemaBinding,
} from '../typespec/index.js';
import { classifyType } from '../typespec/field-kind.js';
import { field, type FieldDefinition } from '../core/index.js';
import type { ApiModelOptions, ConsoleModelOptions, OperationConsoleOptions } from '../core/model.js';
import type { FieldCommonOptions } from '../core/field.js';

/** One operation as declared in a `.tsp` file: everything except the function that implements it,
 * which lives in `implementation` as a *location* — codegen turns it into an import, the runtime
 * loader into a `PipelineFn` (`load-tsp.ts`). */
export interface ExtractedOperation {
  name: string;
  /** from the operation's `/** doc *\/` comment */
  description?: string;
  /** `field.*` definitions built from the operation's parameters (empty for a plain trigger) */
  params: Record<string, FieldDefinition>;
  console?: OperationConsoleOptions;
  implementation: OperationBinding;
  /** whether the implementation file actually exports it. Always true for a custom operation
   * (`validate.ts` makes a missing one a compile error); false for a `create`/`update`/`remove`
   * with no override, which then runs the default pipeline and is never imported. */
  implemented: boolean;
}

/** A `@table` model as declared in a `.tsp` file — the data half of a `ModelDefinition`. Fields are
 * built with the same `field.*` builders `defineModel` callers used, so every per-kind default
 * (`hideInTable`, `accept`, ...) is applied in exactly one place. */
export interface ExtractedModel {
  /** the table name (`@table("products")`) — also the model's `name` and its REST route segment */
  name: string;
  /** the TypeSpec model's own name (`Product`) — what generated code calls the export */
  exportName: string;
  /** absolute path of the `.tsp` file declaring the model */
  sourceFile: string;
  description?: string;
  fields: Record<string, FieldDefinition>;
  /** JSON fields whose shape a Zod schema checks (`@jsonSchema`) — a *location*, like an operation's
   * implementation: the schema is code, so it can't ride in the JSON field literal. */
  jsonSchemas: Record<string, JsonSchemaBinding>;
  console?: ConsoleModelOptions;
  api?: ApiModelOptions;
  operations: ExtractedOperation[];
}

const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

/** `@maxLength` on the property, else on the nearest scalar in its `extends` chain
 * (`@maxLength(255) scalar Slug extends string`). */
function maxLengthOf(program: Program, prop: ModelProperty): number | undefined {
  const own = getMaxLength(program, prop);
  if (own !== undefined) return own;
  for (let s: Scalar | undefined = prop.type.kind === 'Scalar' ? prop.type : undefined; s; s = s.baseScalar) {
    const inherited = getMaxLength(program, s);
    if (inherited !== undefined) return inherited;
  }
  return undefined;
}

/** A decimal's stored default is a string with exactly `scale` fraction digits (`'0.00'`) — a
 * TypeSpec numeric literal keeps neither the trailing zeros nor the string-ness. */
function decimalString(literal: string, scale: number): string {
  const [whole = '0', fraction = ''] = literal.split('.');
  return scale === 0 ? whole : `${whole}.${fraction.padEnd(scale, '0')}`;
}

function defaultOf(value: Value | undefined, kind: string, scale: number | undefined): unknown {
  if (value === undefined) return undefined;
  switch (value.valueKind) {
    case 'StringValue':
    case 'BooleanValue':
      return value.value;
    case 'NumericValue':
      return kind === 'decimal' ? decimalString(value.value.toString(), scale ?? 0) : value.value.asNumber();
    case 'EnumValue':
      return value.value.value ?? value.value.name;
    case 'ObjectValue':
      return Object.fromEntries([...value.properties.entries()].map(([k, p]) => [k, defaultOf(p.value, 'json', undefined)]));
    case 'ArrayValue':
      return value.values.map((v) => defaultOf(v, 'json', undefined));
    default:
      // `validate.ts` rejects every other literal kind before extraction is reached.
      throw new Error(`unsupported default value of kind '${value.valueKind}'`);
  }
}

/** The `FieldDefinition` for one model property or operation parameter. `validate.ts` has already
 * rejected anything unstorable, so the throws below are guards against a validator gap, not user
 * errors. */
export function fieldFromProperty(program: Program, prop: ModelProperty): FieldDefinition {
  const kind = classifyType(program, prop.type);
  const meta = getPropertyMeta(program, prop);
  const scale = meta.precision?.scale;
  const description = getDoc(program, prop);
  const dflt = defaultOf(prop.defaultValue, kind.kind, scale);

  // `default` is checked per kind by `defaultProblem` (typespec/validate.ts), which is why the
  // builders' per-kind `default` types can be widened here.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const common = defined({
    required: !prop.optional && dflt === undefined,
    default: dflt,
    unique: meta.unique || undefined,
    indexed: meta.indexed || undefined,
    sensitive: meta.sensitive || undefined,
    hideInTable: meta.hideInTable,
    writeAs: meta.writeAs,
    displayText: meta.displayText,
    description,
  }) as FieldCommonOptions<any>;
  // The relation builders accept only a narrow option set (a relation has no column to require,
  // default, index or hide-as-sensitive), so they are handed just these.
  const relationOpts = defined({ displayText: meta.displayText, description, hideInTable: meta.hideInTable });

  let built: FieldDefinition;
  switch (kind.kind) {
    case 'string':
      built = field.string({ ...common, maxLength: maxLengthOf(program, prop) });
      break;
    case 'text':
      built = field.text(common);
      break;
    case 'integer':
      built = field.integer(common);
      break;
    case 'decimal':
      if (!meta.precision) throw new Error(`decimal field '${prop.name}' has no @precision`);
      built = field.decimal({ ...common, precision: meta.precision.precision, scale: meta.precision.scale });
      break;
    case 'boolean':
      built = field.boolean(common);
      break;
    case 'datetime':
      built = field.datetime(common);
      break;
    case 'enum':
      built = field.enum(kind.values, common);
      break;
    case 'file':
      built = field.file({ ...common, ...defined({ ...meta.file }) });
      break;
    case 'modelRef':
      built = field.modelRef({ ...common, allowWildcard: meta.allowWildcard });
      break;
    case 'actionRef':
      built = field.actionRef({ ...common, allowWildcard: meta.allowWildcard });
      break;
    case 'fieldRef':
      built = field.fieldRef({ ...common, allowWildcard: meta.allowWildcard });
      break;
    case 'json':
      built = field.json(common);
      break;
    case 'reference':
      built = meta.tree
        ? field.tree(defined({ indexed: meta.indexed || undefined, ...relationOpts }))
        : field.reference(tableOf(program, kind.target), common);
      break;
    case 'many':
      built = meta.manyToMany
        ? field.manyToMany(tableOf(program, kind.target), relationOpts)
        : field.referenceToMany(tableOf(program, kind.target), defined({ ...relationOpts, inverseColumn: meta.referenceToMany?.inverseColumn }));
      break;
    case 'unsupported':
      throw new Error(`property '${prop.name}' has an unsupported type: ${kind.reason}`);
  }
  return meta.custom ? field.custom(meta.custom, built, defined({ hideInTable: meta.hideInTable })) : built;
}

function tableOf(program: Program, model: Model): string {
  const name = getTable(program, model);
  if (name === undefined) throw new Error(`model '${model.name}' is not a @table model`);
  return name;
}

function extractOperation(program: Program, iface: Interface, op: Operation): ExtractedOperation {
  const implementation = resolveBinding(program, iface, op);
  if (!implementation) throw new Error(`operation '${op.name}' has an unparseable @bind`);
  const exported = existsSync(implementation.file) ? readExports(implementation.file) : undefined;
  const implemented = exported !== undefined && (exported.names.has(implementation.exportName) || exported.hasStarReExport);
  const params: Record<string, FieldDefinition> = {};
  for (const param of op.parameters.properties.values()) params[param.name] = fieldFromProperty(program, param);

  const rawConsole = getOperationConsole(program, op);
  return {
    name: op.name,
    description: getDoc(program, op),
    params,
    console: rawConsole && defined({ ...rawConsole, visibleWhen: rawConsole.visibleWhen && defined({ ...rawConsole.visibleWhen }) }),
    implementation,
    implemented,
  };
}

/** A `@domainSettings` model: the data half of a `DomainDefinition`. The Domain's *name* isn't here —
 * it is the folder the file lives in (ADR 0001), which only the scanner knows. */
export interface ExtractedDomain {
  /** the TypeSpec model's name (`WebsiteSettings`) — what generated code calls the export */
  exportName: string;
  sourceFile: string;
  label?: string;
  settings: Record<string, FieldDefinition>;
  consoleMenu?: { label: string; to: string }[];
}

export function extractDomains(program: Program): ExtractedDomain[] {
  return listDomainSettingsModels(program).map((model): ExtractedDomain => {
    const options = getDomainSettings(program, model) ?? {};
    const settings: Record<string, FieldDefinition> = {};
    for (const prop of model.properties.values()) settings[prop.name] = fieldFromProperty(program, prop);
    return {
      exportName: model.name,
      sourceFile: sourceFileOf(model),
      label: options.label,
      settings,
      consoleMenu: options.consoleMenu?.map((item) => ({ ...item })),
    };
  });
}

/** Every `@table` model of a compiled, error-free program, in source order. */
export function extractModels(program: Program): ExtractedModel[] {
  return listTableModels(program).map((model): ExtractedModel => {
    const fields: Record<string, FieldDefinition> = {};
    for (const prop of model.properties.values()) fields[prop.name] = fieldFromProperty(program, prop);

    const operations = getOperationInterfaces(program, model).flatMap((iface) =>
      [...iface.operations.values()].map((op) => extractOperation(program, iface, op)),
    );
    const consoleOptions = getConsoleOptions(program, model);
    const apiOptions = getApiOptions(program, model);

    const jsonSchemas: Record<string, JsonSchemaBinding> = {};
    for (const prop of model.properties.values()) {
      const ref = getPropertyMeta(program, prop).jsonSchema;
      const binding = ref === undefined ? undefined : resolveJsonSchemaRef(sourceFileOf(model), ref);
      if (binding) jsonSchemas[prop.name] = binding;
    }

    return {
      name: tableOf(program, model),
      exportName: model.name,
      sourceFile: sourceFileOf(model),
      description: getDoc(program, model),
      fields,
      jsonSchemas,
      console: consoleOptions && defined({ ...consoleOptions }),
      api: apiOptions && defined({ ...apiOptions }),
      operations,
    };
  });
}

function sourceFileOf(model: Model): string {
  return getSourceLocation(model).file.path;
}
