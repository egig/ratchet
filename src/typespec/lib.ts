import { createTypeSpecLibrary, paramMessage } from '@typespec/compiler';

/** Diagnostics every Ratchet `.tsp` rule reports through, plus the state keys the decorators write
 * to (read back through `accessors.ts`). Codes surface as `@egig/ratchet/<code>`. */
export const $lib = createTypeSpecLibrary({
  name: '@egig/ratchet',
  diagnostics: {
    'invalid-table-name': {
      severity: 'error',
      messages: {
        default: paramMessage`table name '${'name'}' is invalid — it is also the REST route segment, so use letters, digits and '_' only, starting with a letter or '_'.`,
      },
    },
    'duplicate-table': {
      severity: 'error',
      messages: {
        default: paramMessage`table '${'name'}' is declared by both '${'first'}' and '${'second'}' — model names must be unique (they double as the table name and REST route segment).`,
      },
    },
    'reserved-field': {
      severity: 'error',
      messages: {
        default: paramMessage`field '${'field'}' on '${'model'}' is a system column Ratchet adds itself — remove the declaration.`,
      },
    },
    'unsupported-type': {
      severity: 'error',
      messages: {
        default: paramMessage`'${'name'}' has type '${'type'}', which Ratchet can't store. Supported: string, Text, integer types, decimal (with @precision), boolean, utcDateTime, string-literal unions/enums, File, ModelRef/ActionRef/FieldRef, a @table model (reference), or an array of one (with @manyToMany/@referenceToMany).`,
      },
    },
    'missing-precision': {
      severity: 'error',
      messages: {
        default: paramMessage`decimal field '${'name'}' needs @precision(precision, scale).`,
      },
    },
    'invalid-default': {
      severity: 'error',
      messages: {
        default: paramMessage`default of '${'name'}' ${'reason'}`,
      },
    },
    'precision-target': {
      severity: 'error',
      messages: {
        default: paramMessage`@precision only applies to decimal fields, but '${'name'}' has type '${'type'}'.`,
      },
    },
    'precision-range': {
      severity: 'error',
      messages: {
        default: paramMessage`@precision(${'precision'}, ${'scale'}) on '${'name'}' is invalid — precision must be >= 1 and scale must be between 0 and precision.`,
      },
    },
    'decorator-target': {
      severity: 'error',
      messages: {
        default: paramMessage`@${'decorator'} on '${'name'}' needs ${'expected'}, but the property has type '${'type'}'.`,
      },
    },
    'reference-key-suffix': {
      severity: 'error',
      messages: {
        default: paramMessage`${'kind'} field '${'name'}' on '${'model'}' must have a name ending in 'Id' (e.g. '${'example'}') — the relation name for ?include= is derived by stripping the suffix.`,
      },
    },
    'tree-duplicate': {
      severity: 'error',
      messages: {
        default: paramMessage`model '${'model'}' declares more than one @tree field ('${'first'}' and '${'second'}') — only one is supported per model.`,
      },
    },
    'tree-required': {
      severity: 'error',
      messages: {
        default: paramMessage`@tree field '${'name'}' must be optional (a root node has no parent).`,
      },
    },
    'relation-needs-decorator': {
      severity: 'error',
      messages: {
        default: paramMessage`'${'name'}' is an array of '${'target'}' — add @manyToMany or @referenceToMany to say how it is stored.`,
      },
    },
    'relation-conflict': {
      severity: 'error',
      messages: {
        default: paramMessage`'${'name'}' combines incompatible decorators (${'decorators'}).`,
      },
    },
    'relation-self': {
      severity: 'error',
      messages: {
        default: paramMessage`'${'name'}' on '${'model'}' is a self-referential @${'decorator'}, which is not supported${'hint'}.`,
      },
    },
    'enum-variants': {
      severity: 'error',
      messages: {
        default: paramMessage`'${'name'}' must be a non-empty set of string literals to be stored as an enum.`,
      },
    },
    'unknown-field': {
      severity: 'error',
      messages: {
        default: paramMessage`${'where'} names field '${'field'}', which '${'model'}' doesn't declare.`,
      },
    },
    'operations-duplicate': {
      severity: 'error',
      messages: {
        default: paramMessage`model '${'model'}' has more than one @operations interface ('${'first'}' and '${'second'}') — merge them.`,
      },
    },
    'operations-target': {
      severity: 'error',
      messages: {
        default: paramMessage`@operations(${'model'}) — '${'model'}' is not a @table model.`,
      },
    },
    'operation-duplicate': {
      severity: 'error',
      messages: {
        default: paramMessage`operation '${'operation'}' is declared twice on model '${'model'}'.`,
      },
    },
    'reserved-operation': {
      severity: 'error',
      messages: {
        default: paramMessage`'${'operation'}' is a reserved operation name and can't be used for a custom operation.`,
      },
    },
    'settings-with-table': {
      severity: 'error',
      messages: {
        default: paramMessage`'${'model'}' is both @table and @domainSettings — Domain Settings aren't a table; they live in the shared domain-settings row.`,
      },
    },
    'settings-field-type': {
      severity: 'error',
      messages: {
        default: paramMessage`Domain setting '${'name'}': ${'reason'}`,
      },
    },
    'json-schema-format': {
      severity: 'error',
      messages: {
        default: paramMessage`@jsonSchema("${'ref'}") is malformed — expected "./file.ts#exportName" or "#exportName".`,
      },
    },
    'json-schema-missing-file': {
      severity: 'error',
      messages: {
        default: paramMessage`@jsonSchema on '${'name'}': ${'file'} doesn't exist${'hint'}.`,
      },
    },
    'json-schema-missing-export': {
      severity: 'error',
      messages: {
        default: paramMessage`@jsonSchema on '${'name'}': ${'file'} has no export named '${'export'}'.`,
      },
    },
    'bind-format': {
      severity: 'error',
      messages: {
        default: paramMessage`@bind("${'ref'}") is malformed — expected "./file.ts#exportName", "./file.ts" or "#exportName".`,
      },
    },
    'bind-missing-file': {
      severity: 'error',
      messages: {
        default: paramMessage`operation '${'operation'}' is implemented by '${'file'}', which does not exist${'hint'}.`,
      },
    },
    'bind-missing-export': {
      severity: 'error',
      messages: {
        default: paramMessage`operation '${'operation'}' needs an export named '${'export'}' in '${'file'}'${'hint'}.`,
      },
    },
    'visible-when-invalid': {
      severity: 'error',
      messages: {
        default: paramMessage`visibleWhen on '${'operation'}' must set exactly one of equals, notEquals, in.`,
      },
    },
    'bulk-with-params': {
      severity: 'error',
      messages: {
        default: paramMessage`operation '${'operation'}' can't combine placement 'bulk' with parameters — bulk-select only supports parameter-less operations.`,
      },
    },
  },
  state: {
    table: { description: 'name of a @table model' },
    external: { description: '@external models — owned by the framework or a plugin, never generated' },
    console: { description: 'ConsoleOptions of a model' },
    api: { description: 'ApiOptions of a model' },
    operations: { description: 'model an @operations interface belongs to' },
    unique: { description: '@unique fields' },
    indexed: { description: '@indexed fields' },
    sensitive: { description: '@sensitive fields' },
    hideInTable: { description: '@hideInTable value' },
    displayText: { description: '@displayText value' },
    writeAs: { description: '@writeAs value' },
    precision: { description: '@precision value' },
    tree: { description: '@tree fields' },
    manyToMany: { description: '@manyToMany fields' },
    referenceToMany: { description: '@referenceToMany options' },
    file: { description: '@file options' },
    custom: { description: '@custom name' },
    allowWildcard: { description: '@allowWildcard fields' },
    jsonSchema: { description: '@jsonSchema reference of a JSON field' },
    domainSettings: { description: '@domainSettings options of a Domain Settings model' },
    bind: { description: '@bind reference of an operation' },
    opConsole: { description: '@opConsole options of an operation' },
  },
} as const);

export const { reportDiagnostic, stateKeys } = $lib;
