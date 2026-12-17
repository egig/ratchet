import { getTypeName, isArrayModelType, type Enum, type Model, type Program, type Scalar, type Type, type Union } from '@typespec/compiler';
import { getTable } from './accessors.js';

/** What a property's TypeSpec type means to Ratchet. Shared by validation (rejects the unsupported)
 * and the extractor (maps each kind onto a `FieldDefinition`). */
export type TypeKind =
  | { kind: 'string' }
  | { kind: 'text' }
  | { kind: 'integer' }
  | { kind: 'decimal' }
  | { kind: 'boolean' }
  | { kind: 'datetime' }
  | { kind: 'enum'; values: string[] }
  | { kind: 'file' }
  /** a `JsonObject` / `Record<T>` — a JSON column, optionally checked by an `@jsonSchema` */
  | { kind: 'json' }
  | { kind: 'modelRef' }
  | { kind: 'actionRef' }
  | { kind: 'fieldRef' }
  /** a single `@table` model — a foreign key (or, with `@tree`, a self-reference) */
  | { kind: 'reference'; target: Model }
  /** `Target[]` of a `@table` model — which relation it is depends on the decorator */
  | { kind: 'many'; target: Model }
  | { kind: 'unsupported'; reason: string };

const INTEGERS = new Set(['integer', 'int8', 'int16', 'int32', 'int64', 'safeint', 'uint8', 'uint16', 'uint32', 'uint64']);
const DECIMALS = new Set(['decimal', 'decimal128']);

/** Walks a scalar's `extends` chain until it reaches something Ratchet gives meaning to — a library
 * marker scalar (`Text`, `File`, ...) or a TypeSpec built-in (`string`, `int32`, ...). A user
 * `scalar Slug extends string` therefore classifies as `string`. */
function classifyScalar(scalar: Scalar): TypeKind {
  for (let s: Scalar | undefined = scalar; s; s = s.baseScalar) {
    const ns = s.namespace?.name;
    if (ns === 'Ratchet') {
      switch (s.name) {
        case 'Text':
          return { kind: 'text' };
        case 'File':
          return { kind: 'file' };
        case 'ModelRef':
          return { kind: 'modelRef' };
        case 'ActionRef':
          return { kind: 'actionRef' };
        case 'FieldRef':
          return { kind: 'fieldRef' };
      }
    }
    if (ns === 'TypeSpec') {
      if (s.name === 'string') return { kind: 'string' };
      if (s.name === 'boolean') return { kind: 'boolean' };
      if (s.name === 'utcDateTime') return { kind: 'datetime' };
      if (INTEGERS.has(s.name)) return { kind: 'integer' };
      if (DECIMALS.has(s.name)) return { kind: 'decimal' };
    }
  }
  return { kind: 'unsupported', reason: `scalar '${scalar.name}' has no Ratchet storage type (floats, bytes and plain-date types aren't supported)` };
}

function stringLiterals(variants: Iterable<Type>): string[] | undefined {
  const values: string[] = [];
  for (const t of variants) {
    if (t.kind !== 'String') return undefined;
    values.push(t.value);
  }
  return values.length > 0 ? values : undefined;
}

function classifyUnion(union: Union): TypeKind {
  const values = stringLiterals([...union.variants.values()].map((v) => v.type));
  return values ? { kind: 'enum', values } : { kind: 'unsupported', reason: 'only unions of string literals can be stored (as an enum)' };
}

function classifyEnum(e: Enum): TypeKind {
  const values: string[] = [];
  for (const member of e.members.values()) {
    const value = member.value ?? member.name;
    if (typeof value !== 'string') return { kind: 'unsupported', reason: 'only string enums can be stored' };
    values.push(value);
  }
  return values.length > 0 ? { kind: 'enum', values } : { kind: 'unsupported', reason: 'an enum needs at least one value' };
}

export function classifyType(program: Program, type: Type): TypeKind {
  switch (type.kind) {
    case 'Scalar':
      return classifyScalar(type);
    case 'Union':
      return classifyUnion(type);
    case 'Enum':
      return classifyEnum(type);
    case 'String':
      // a lone literal (`kind: "post"`) — a one-value enum would be a strange column; ask for a union
      return { kind: 'unsupported', reason: 'a single literal type — use a union of two or more string literals' };
    case 'Model': {
      if (isArrayModelType(type)) {
        const element = type.indexer.value;
        if (element.kind === 'Model' && getTable(program, element) !== undefined) return { kind: 'many', target: element };
        return { kind: 'unsupported', reason: `an array of '${getTypeName(element)}' — only arrays of @table models (relations) are supported` };
      }
      if (type.indexer && type.indexer.key.name === 'string') return { kind: 'json' };
      if (getTable(program, type) !== undefined) return { kind: 'reference', target: type };
      return { kind: 'unsupported', reason: `model '${type.name || 'anonymous'}' is not a @table model` };
    }
    default:
      return { kind: 'unsupported', reason: `a ${type.kind.toLowerCase()} type` };
  }
}
