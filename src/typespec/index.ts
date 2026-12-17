/**
 * Ratchet's TypeSpec library (`import "@egig/ratchet"` in a `.tsp` file) — the declaration
 * language for models: `main.tsp` declares the decorators, `decorators.ts` records them, and
 * `validate.ts` checks the result. The accessors below are what codegen reads back.
 */
import { decorators } from './decorators.js';
import { validateProgram } from './validate.js';

export { $lib } from './lib.js';

/** TypeSpec looks these up by name on the module `main.tsp` imports. */
export const $decorators = { Ratchet: decorators };
export const $onValidate = validateProgram;

export * from './accessors.js';
export { classifyType, type TypeKind } from './field-kind.js';
export {
  BUILTIN_OPERATIONS,
  RESERVED_OPERATION_NAMES,
  conventionalImplementationFile,
  parseBindRef,
  resolveBinding,
  resolveJsonSchemaRef,
  type JsonSchemaBinding,
  type OperationBinding,
} from './binding.js';
