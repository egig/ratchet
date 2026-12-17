import { getSourceLocation, type Interface, type Operation, type Program } from '@typespec/compiler';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { getBindRef } from './accessors.js';
import { readExports, type ModuleExports } from './exports.js';

/** The three operations Ratchet builds a default pipeline for when nothing implements them. */
export const BUILTIN_OPERATIONS: ReadonlySet<string> = new Set(['create', 'update', 'remove']);

/** Mirrors `RESERVED_OPERATION_NAMES` in core/model.ts — keep the two in step. */
export const RESERVED_OPERATION_NAMES: ReadonlySet<string> = new Set(['create', 'update', 'remove', 'read', 'query', 'upload', '*']);

const BIND_REF = /^(?<file>\.{1,2}\/[^#]+)?(?:#(?<name>[A-Za-z_$][\w$]*))?$/;

export interface ParsedBindRef {
  file?: string;
  name?: string;
}

export function parseBindRef(ref: string): ParsedBindRef | undefined {
  if (ref === '') return undefined;
  const match = BIND_REF.exec(ref);
  if (!match?.groups) return undefined;
  return { file: match.groups.file, name: match.groups.name };
}

export interface OperationBinding {
  /** absolute path of the implementation file */
  file: string;
  exportName: string;
  /** a `@bind` decorator set it — a missing target is an error even for create/update/remove */
  explicit: boolean;
}

/** The conventional implementation file for a `.tsp` file: `models/shop/order.tsp` → `order.ts`. */
export function conventionalImplementationFile(tspPath: string): string {
  return path.join(path.dirname(tspPath), `${path.basename(tspPath, path.extname(tspPath))}.ts`);
}

/** Where an operation's implementation is expected: the sibling `.ts` of the `.tsp` file declaring
 * its interface and the export named like the operation, unless `@bind` redirects either half.
 * Returns `undefined` for an unparseable `@bind` (validation reports that separately). */
export function resolveBinding(program: Program, iface: Interface, op: Operation): OperationBinding | undefined {
  const tspPath = getSourceLocation(iface).file.path;
  const ref = getBindRef(program, op);
  if (ref === undefined) {
    return { file: conventionalImplementationFile(tspPath), exportName: op.name, explicit: false };
  }
  const parsed = parseBindRef(ref);
  if (!parsed) return undefined;
  return {
    file: parsed.file ? path.resolve(path.dirname(tspPath), parsed.file) : conventionalImplementationFile(tspPath),
    exportName: parsed.name ?? op.name,
    explicit: true,
  };
}

export interface JsonSchemaBinding {
  /** absolute path of the file exporting the Zod schema */
  file: string;
  exportName: string;
}

/** `"#permissionsSchema"` (the `.ts` next to the `.tsp`) or `"./role.ts#permissionsSchema"`.
 * Unlike an operation, the export name can't default to anything, so it is required. */
export function resolveJsonSchemaRef(tspPath: string, ref: string): JsonSchemaBinding | undefined {
  const parsed = parseBindRef(ref);
  if (!parsed?.name) return undefined;
  return {
    file: parsed.file ? path.resolve(path.dirname(tspPath), parsed.file) : conventionalImplementationFile(tspPath),
    exportName: parsed.name,
  };
}

/** Per-compile cache so a file implementing five operations is parsed once. */
export class ExportsCache {
  private readonly cache = new Map<string, ModuleExports | null>();

  /** `null` when the file doesn't exist. */
  get(file: string): ModuleExports | null {
    let hit = this.cache.get(file);
    if (hit === undefined) {
      hit = existsSync(file) ? readExports(file) : null;
      this.cache.set(file, hit);
    }
    return hit;
  }
}
