import { getSourceLocation, getTypeName, type Interface, type Model, type ModelProperty, type Operation, type Program, type Value } from '@typespec/compiler';
import {
  getApiOptions,
  getConsoleOptions,
  isExternal,
  getOperationConsole,
  getPropertyMeta,
  getTable,
  listDomainSettingsModels,
  listOperationInterfaces,
  listTableModels,
} from './accessors.js';
import { BUILTIN_OPERATIONS, ExportsCache, parseBindRef, RESERVED_OPERATION_NAMES, resolveBinding, resolveJsonSchemaRef } from './binding.js';
import { classifyType, type TypeKind } from './field-kind.js';
import { reportDiagnostic } from './lib.js';
import { getBindRef } from './accessors.js';
import path from 'node:path';

/** Columns `emitTable` (codegen/schema-gen.ts) adds to every table itself. */
const SYSTEM_COLUMNS: ReadonlySet<string> = new Set(['id', 'createdAt', 'updatedAt', 'deletedAt', 'createdById']);
/** System columns a model author may legitimately name in `displayField`/`visibleWhen`/`ownerField`. */
const NAMEABLE_SYSTEM_COLUMNS: readonly string[] = ['id', 'createdAt', 'updatedAt', 'createdById'];

const TABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function propertyLabel(model: Model | undefined, prop: ModelProperty): string {
  return model?.name ? `${model.name}.${prop.name}` : prop.name;
}

function modelKeys(model: Model): Set<string> {
  return new Set([...model.properties.keys(), ...NAMEABLE_SYSTEM_COLUMNS]);
}

function validateTableNames(program: Program, models: Model[]): void {
  const seen = new Map<string, Model>();
  for (const model of models) {
    const name = getTable(program, model);
    if (name === undefined) continue;
    if (!TABLE_NAME.test(name)) {
      reportDiagnostic(program, { code: 'invalid-table-name', format: { name }, target: model });
      continue;
    }
    const first = seen.get(name);
    if (first) {
      reportDiagnostic(program, {
        code: 'duplicate-table',
        format: { name, first: first.name, second: model.name },
        target: model,
      });
    } else {
      seen.set(name, model);
    }
  }
}

/** Why `value` can't be the stored default of a `kind` column, or `undefined` when it can. Only
 * literals that round-trip as JSON are storable: `defineModel` defaults were always plain values. */
function defaultProblem(kind: TypeKind, value: Value, scale: number | undefined): string | undefined {
  switch (kind.kind) {
    case 'string':
    case 'text':
    case 'modelRef':
    case 'actionRef':
    case 'fieldRef':
      return value.valueKind === 'StringValue' ? undefined : 'must be a string literal.';
    case 'boolean':
      return value.valueKind === 'BooleanValue' ? undefined : 'must be true or false.';
    case 'integer':
      return value.valueKind === 'NumericValue' && Number.isInteger(value.value.asNumber()) ? undefined : 'must be a whole number.';
    case 'decimal': {
      if (value.valueKind !== 'NumericValue') return 'must be a number.';
      const fraction = value.value.toString().split('.')[1] ?? '';
      return scale !== undefined && fraction.length > scale ? `has more decimal places than the field's scale (${scale}).` : undefined;
    }
    case 'enum':
      if (value.valueKind === 'EnumValue') return undefined;
      return value.valueKind === 'StringValue' && kind.values.includes(value.value) ? undefined : 'must be one of the declared values.';
    case 'json':
      return value.valueKind === 'ObjectValue' || value.valueKind === 'ArrayValue' ? undefined : 'must be an object literal such as #{}.';
    default:
      return `isn't supported for a ${kind.kind} field.`;
  }
}

/** Checks shared by model fields and operation parameters: is the type storable, and does a decimal
 * carry its @precision. Returns the classification (for callers that need to look further). */
function validateStorableType(program: Program, label: string, prop: ModelProperty, allowRelations: boolean): TypeKind {
  const kind = classifyType(program, prop.type);
  const meta = getPropertyMeta(program, prop);

  if (kind.kind === 'unsupported' || (!allowRelations && (kind.kind === 'many' || kind.kind === 'json'))) {
    reportDiagnostic(program, {
      code: 'unsupported-type',
      format: { name: label, type: kind.kind === 'unsupported' ? `${getTypeName(prop.type)} (${kind.reason})` : getTypeName(prop.type) },
      target: prop,
    });
    return kind;
  }

  if (meta.precision) {
    if (kind.kind !== 'decimal') {
      reportDiagnostic(program, { code: 'precision-target', format: { name: label, type: getTypeName(prop.type) }, target: prop });
    } else {
      const { precision, scale } = meta.precision;
      if (precision < 1 || scale < 0 || scale > precision) {
        reportDiagnostic(program, {
          code: 'precision-range',
          format: { name: label, precision: String(precision), scale: String(scale) },
          target: prop,
        });
      }
    }
  } else if (kind.kind === 'decimal') {
    reportDiagnostic(program, { code: 'missing-precision', format: { name: label }, target: prop });
  }

  if (prop.defaultValue !== undefined) {
    const problem = defaultProblem(kind, prop.defaultValue, meta.precision?.scale);
    if (problem) reportDiagnostic(program, { code: 'invalid-default', format: { name: label, reason: problem }, target: prop });
  }

  if (meta.file && kind.kind !== 'file') {
    reportDiagnostic(program, {
      code: 'decorator-target',
      format: { decorator: 'file', name: label, expected: 'a File property', type: getTypeName(prop.type) },
      target: prop,
    });
  }
  if (meta.jsonSchema !== undefined && kind.kind !== 'json') {
    reportDiagnostic(program, {
      code: 'decorator-target',
      format: { decorator: 'jsonSchema', name: label, expected: 'a JsonObject (or Record) property', type: getTypeName(prop.type) },
      target: prop,
    });
  }
  if (meta.allowWildcard && kind.kind !== 'modelRef' && kind.kind !== 'actionRef' && kind.kind !== 'fieldRef') {
    reportDiagnostic(program, {
      code: 'decorator-target',
      format: { decorator: 'allowWildcard', name: label, expected: 'a ModelRef, ActionRef or FieldRef property', type: getTypeName(prop.type) },
      target: prop,
    });
  }
  return kind;
}

function validateJsonSchemaRef(program: Program, model: Model, prop: ModelProperty, ref: string, exportsCache: ExportsCache): void {
  const label = propertyLabel(model, prop);
  const binding = resolveJsonSchemaRef(getSourceLocation(model).file.path, ref);
  if (!binding) {
    reportDiagnostic(program, { code: 'json-schema-format', format: { ref }, target: prop });
    return;
  }
  const found = exportsCache.get(binding.file);
  const file = path.basename(binding.file);
  if (!found) {
    const hint = ref.startsWith('#') ? ' (the file next to the .tsp; use "./file.ts#name" to point elsewhere)' : '';
    reportDiagnostic(program, { code: 'json-schema-missing-file', format: { name: label, file, hint }, target: prop });
  } else if (!found.names.has(binding.exportName) && !found.hasStarReExport) {
    reportDiagnostic(program, { code: 'json-schema-missing-export', format: { name: label, file, export: binding.exportName }, target: prop });
  }
}

function validateField(program: Program, model: Model, prop: ModelProperty, treeSeen: { key?: string }, exportsCache: ExportsCache): void {
  const label = propertyLabel(model, prop);
  const meta = getPropertyMeta(program, prop);

  if (SYSTEM_COLUMNS.has(prop.name)) {
    reportDiagnostic(program, { code: 'reserved-field', format: { field: prop.name, model: model.name }, target: prop });
    return;
  }

  const kind = validateStorableType(program, label, prop, true);
  if (kind.kind === 'unsupported') return;
  if (kind.kind === 'json' && meta.jsonSchema !== undefined) validateJsonSchemaRef(program, model, prop, meta.jsonSchema, exportsCache);

  // relations -----------------------------------------------------------------------------------
  if (kind.kind === 'many') {
    for (const [flag, decorator] of [
      [meta.unique, 'unique'],
      [meta.indexed, 'indexed'],
      [meta.sensitive, 'sensitive'],
    ] as const) {
      if (flag) {
        reportDiagnostic(program, {
          code: 'decorator-target',
          format: { decorator, name: label, expected: 'a stored column (a relation has none)', type: getTypeName(prop.type) },
          target: prop,
        });
      }
    }
    if (meta.manyToMany && meta.referenceToMany) {
      reportDiagnostic(program, { code: 'relation-conflict', format: { name: label, decorators: '@manyToMany, @referenceToMany' }, target: prop });
    } else if (!meta.manyToMany && !meta.referenceToMany) {
      reportDiagnostic(program, { code: 'relation-needs-decorator', format: { name: label, target: kind.target.name }, target: prop });
    } else if (kind.target === model) {
      reportDiagnostic(program, {
        code: 'relation-self',
        format: {
          name: prop.name,
          model: model.name,
          decorator: meta.manyToMany ? 'manyToMany' : 'referenceToMany',
          hint: meta.referenceToMany ? ' — use @tree for a self hierarchy' : '',
        },
        target: prop,
      });
    }
    if (meta.tree) {
      reportDiagnostic(program, {
        code: 'decorator-target',
        format: { decorator: 'tree', name: label, expected: "a property typed as its own model, e.g. 'parentId?: Category'", type: getTypeName(prop.type) },
        target: prop,
      });
    }
    return;
  }
  if (meta.manyToMany || meta.referenceToMany) {
    reportDiagnostic(program, {
      code: 'decorator-target',
      format: {
        decorator: meta.manyToMany ? 'manyToMany' : 'referenceToMany',
        name: label,
        expected: 'an array of a @table model',
        type: getTypeName(prop.type),
      },
      target: prop,
    });
    return;
  }

  // references and trees ------------------------------------------------------------------------
  if (meta.tree) {
    if (kind.kind !== 'reference' || kind.target !== model) {
      reportDiagnostic(program, {
        code: 'decorator-target',
        format: { decorator: 'tree', name: label, expected: "a property typed as its own model, e.g. 'parentId?: Category'", type: getTypeName(prop.type) },
        target: prop,
      });
      return;
    }
    if (!prop.optional) reportDiagnostic(program, { code: 'tree-required', format: { name: label }, target: prop });
    if (treeSeen.key !== undefined) {
      reportDiagnostic(program, {
        code: 'tree-duplicate',
        format: { model: model.name, first: treeSeen.key, second: prop.name },
        target: prop,
      });
    } else {
      treeSeen.key = prop.name;
    }
  }
  if ((kind.kind === 'reference' || meta.tree) && !prop.name.endsWith('Id')) {
    reportDiagnostic(program, {
      code: 'reference-key-suffix',
      format: {
        kind: meta.tree ? 'tree' : 'reference',
        name: prop.name,
        model: model.name,
        example: meta.tree ? 'parentId' : 'customerId',
      },
      target: prop,
    });
  }
}

/** A Domain's settings are scalar values read back by name — no relations, no JSON. */
function validateDomainSettings(program: Program, model: Model): void {
  if (getTable(program, model) !== undefined) {
    reportDiagnostic(program, { code: 'settings-with-table', format: { model: model.name }, target: model });
  }
  for (const prop of model.properties.values()) {
    const label = propertyLabel(model, prop);
    const kind = validateStorableType(program, label, prop, false);
    if (kind.kind === 'reference') {
      reportDiagnostic(program, {
        code: 'settings-field-type',
        format: { name: label, reason: 'a relation to another model can\'t be a setting — store its id as a string if you must.' },
        target: prop,
      });
    }
  }
}

function validateModelOptions(program: Program, model: Model): void {
  const keys = modelKeys(model);
  const displayField = getConsoleOptions(program, model)?.displayField;
  if (displayField !== undefined && !keys.has(displayField)) {
    reportDiagnostic(program, {
      code: 'unknown-field',
      format: { where: '@console displayField', field: displayField, model: model.name },
      target: model,
    });
  }
  const ownerField = getApiOptions(program, model)?.ownerField;
  if (ownerField !== undefined && !keys.has(ownerField)) {
    reportDiagnostic(program, {
      code: 'unknown-field',
      format: { where: '@api ownerField', field: ownerField, model: model.name },
      target: model,
    });
  }
}

function validateOperation(program: Program, model: Model, iface: Interface, op: Operation, exportsCache: ExportsCache): void {
  const isBuiltin = BUILTIN_OPERATIONS.has(op.name);
  if (!isBuiltin && RESERVED_OPERATION_NAMES.has(op.name)) {
    reportDiagnostic(program, { code: 'reserved-operation', format: { operation: op.name }, target: op });
    return;
  }

  // parameters ----------------------------------------------------------------------------------
  const params = [...op.parameters.properties.values()];
  for (const param of params) validateStorableType(program, `${op.name}(${param.name})`, param, false);

  // console -------------------------------------------------------------------------------------
  const console = getOperationConsole(program, op);
  if (console?.visibleWhen) {
    const rule = console.visibleWhen;
    const set = [rule.equals, rule.notEquals, rule.in].filter((v) => v !== undefined).length;
    if (set !== 1) reportDiagnostic(program, { code: 'visible-when-invalid', format: { operation: op.name }, target: op });
    if (!modelKeys(model).has(rule.field)) {
      reportDiagnostic(program, {
        code: 'unknown-field',
        format: { where: `visibleWhen on '${op.name}'`, field: rule.field, model: model.name },
        target: op,
      });
    }
  }
  if (console?.placement?.includes('bulk') && params.length > 0) {
    reportDiagnostic(program, { code: 'bulk-with-params', format: { operation: op.name }, target: op });
  }

  // binding -------------------------------------------------------------------------------------
  const ref = getBindRef(program, op);
  if (ref !== undefined && !parseBindRef(ref)) {
    reportDiagnostic(program, { code: 'bind-format', format: { ref }, target: op });
    return;
  }
  const binding = resolveBinding(program, iface, op);
  if (!binding) return;

  const found = exportsCache.get(binding.file);
  const fileLabel = path.basename(binding.file);
  const hint = binding.explicit ? '' : ` (the file next to the .tsp declaring '${iface.name}'; use @bind to point elsewhere)`;
  if (found === null) {
    // a missing conventional file is fine for create/update/remove — they have a default pipeline
    if (binding.explicit || !isBuiltin) {
      reportDiagnostic(program, {
        code: 'bind-missing-file',
        format: { operation: op.name, file: fileLabel, hint },
        target: op,
      });
    }
    return;
  }
  if (!found.names.has(binding.exportName) && !found.hasStarReExport && (binding.explicit || !isBuiltin)) {
    reportDiagnostic(program, {
      code: 'bind-missing-export',
      format: { operation: op.name, export: binding.exportName, file: fileLabel, hint },
      target: op,
    });
  }
}

function validateOperations(program: Program, exportsCache: ExportsCache): void {
  const firstInterface = new Map<Model, Interface>();
  for (const [iface, model] of listOperationInterfaces(program)) {
    if (getTable(program, model) === undefined) {
      reportDiagnostic(program, { code: 'operations-target', format: { model: model.name }, target: iface });
      continue;
    }
    const first = firstInterface.get(model);
    if (first) {
      reportDiagnostic(program, {
        code: 'operations-duplicate',
        format: { model: model.name, first: first.name, second: iface.name },
        target: iface,
      });
      continue;
    }
    firstInterface.set(model, iface);

    const seen = new Set<string>();
    for (const op of iface.operations.values()) {
      if (seen.has(op.name)) {
        reportDiagnostic(program, { code: 'operation-duplicate', format: { operation: op.name, model: model.name }, target: op });
        continue;
      }
      seen.add(op.name);
      validateOperation(program, model, iface, op, exportsCache);
    }
  }
}

/** The TypeSpec `$onValidate` hook: every rule `defineModel`/`defineField` used to enforce while a
 * model module evaluated, now reported as compiler diagnostics against the offending source line. */
export function validateProgram(program: Program): void {
  // external models take part in the name check only — a consumer can't declare `users` itself
  validateTableNames(program, listTableModels(program, { includeExternal: true }));
  const exportsCache = new ExportsCache();
  for (const model of listTableModels(program)) {
    const treeSeen: { key?: string } = {};
    for (const prop of model.properties.values()) validateField(program, model, prop, treeSeen, exportsCache);
    validateModelOptions(program, model);
  }
  for (const model of listDomainSettingsModels(program)) validateDomainSettings(program, model);
  validateOperations(program, exportsCache);
}
