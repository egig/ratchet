import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getTypeName } from '@typespec/compiler';
import {
  classifyType,
  getConsoleOptions,
  getOperationConsole,
  getOperationInterfaces,
  getPropertyMeta,
  getTable,
  listTableModels,
  parseBindRef,
} from '../src/typespec/index.js';
import { readExports } from '../src/typespec/exports.js';
import { compileModels, compileTsp, type TspResult } from './helpers/tsp.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function compiled(source: string, implementation?: string): Promise<TspResult> {
  const result = await compileModels(source, implementation);
  cleanups.push(result.cleanup);
  return result;
}

const code = (c: string) => `@egig/ratchet/${c}`;

/** `source` with `models.ts` absent — errors only (a custom operation would need an implementation). */
async function errorsOf(source: string, implementation?: string): Promise<string[]> {
  return (await compiled(source, implementation)).errors;
}

describe('a valid declaration', () => {
  const SHOP = `
    @table("categories")
    @console(#{ label: "Categories", displayField: "name" })
    model Category {
      @maxLength(255) name: string;
      @unique @indexed @maxLength(255) slug: string;
      description?: Text;
      @tree @displayText("Parent category") parentId?: Category;
      /** Hidden categories never appear on the storefront. */
      @indexed status: "visible" | "hidden" = "visible";
      sortOrder: int32 = 0;
    }

    @table("products")
    @api(#{ ownerField: "createdById" })
    model Product {
      @maxLength(255) name: string;
      @precision(10, 2) price: decimal;
      @precision(10, 2) compareAtPrice?: decimal;
      stock: int32 = 0;
      @indexed categoryId?: Category;
      featured: boolean = false;
      publishedAt?: utcDateTime;
      @sensitive @writeAs("secret") secretHash?: string;
      image?: File;
      @file(#{ preview: "image", maxSize: 1048576 }) cover?: File;
      @manyToMany tags: Tag[];
    }

    @table("tags") model Tag { label: string; }
  `;

  test('compiles with no diagnostics', async () => {
    const { diagnostics } = await compiled(SHOP);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
  });

  test('records the table, model options and field metadata for the extractor', async () => {
    const { program } = await compiled(SHOP);
    const models = listTableModels(program);
    expect(models.map((m) => getTable(program, m))).toEqual(['categories', 'products', 'tags']); // source order, not checker order

    const [category, product] = models;
    expect(getConsoleOptions(program, category!)).toEqual({ label: 'Categories', displayField: 'name' });

    const slug = getPropertyMeta(program, category!.properties.get('slug')!);
    expect(slug).toMatchObject({ unique: true, indexed: true, tree: false });
    expect(getPropertyMeta(program, category!.properties.get('parentId')!)).toMatchObject({
      tree: true,
      displayText: 'Parent category',
    });
    expect(getPropertyMeta(program, product!.properties.get('price')!).precision).toEqual({ precision: 10, scale: 2 });
    expect(getPropertyMeta(program, product!.properties.get('secretHash')!)).toMatchObject({ sensitive: true, writeAs: 'secret' });
    expect(getPropertyMeta(program, product!.properties.get('cover')!).file).toEqual({ preview: 'image', maxSize: 1048576 });
    expect(getPropertyMeta(program, product!.properties.get('tags')!).manyToMany).toBe(true);
  });

  test('classifies property types onto Ratchet field kinds', async () => {
    const { program } = await compiled(SHOP);
    const [category, product] = listTableModels(program);
    const kindOf = (m: typeof category, key: string) => classifyType(program, m!.properties.get(key)!.type).kind;

    expect(kindOf(category, 'name')).toBe('string');
    expect(kindOf(category, 'description')).toBe('text');
    expect(kindOf(category, 'sortOrder')).toBe('integer');
    expect(kindOf(category, 'parentId')).toBe('reference');
    expect(classifyType(program, category!.properties.get('status')!.type)).toEqual({ kind: 'enum', values: ['visible', 'hidden'] });
    expect(kindOf(product, 'price')).toBe('decimal');
    expect(kindOf(product, 'featured')).toBe('boolean');
    expect(kindOf(product, 'publishedAt')).toBe('datetime');
    expect(kindOf(product, 'image')).toBe('file');
    expect(kindOf(product, 'tags')).toBe('many');
  });

  test('a user scalar extending string is still a string; a string enum is an enum', async () => {
    const { program, diagnostics } = await compiled(`
      scalar Slug extends string;
      enum Role { admin, editor: "ed" }
      @table("accounts") model Account { handle: Slug; role: Role = Role.admin; }
    `);
    expect(diagnostics.map((d) => d.message)).toEqual([]);
    const [account] = listTableModels(program);
    expect(classifyType(program, account!.properties.get('handle')!.type)).toEqual({ kind: 'string' });
    expect(classifyType(program, account!.properties.get('role')!.type)).toEqual({ kind: 'enum', values: ['admin', 'ed'] });
  });

  test("`in` and `public` need no escaping when writing option values", async () => {
    const { diagnostics, program } = await compiled(`
      @table("orders") model Order { status: "pending" | "paid" = "pending"; }
      @operations(Order)
      interface OrderOps {
        @opConsole(#{ visibleWhen: #{ field: "status", in: #["pending", "paid"] } })
        archive(): Order;
      }
    `, 'export const archive = () => {};');
    expect(diagnostics.map((d) => d.message)).toEqual([]);
    const [order] = listTableModels(program);
    const op = getOperationInterfaces(program, order!)[0]!.operations.get('archive')!;
    expect(getOperationConsole(program, op)?.visibleWhen).toEqual({ field: 'status', in: ['pending', 'paid'] });
  });
});

describe('framework-owned models', () => {
  test('Auth.User is referenceable, never extracted, and a consumer cannot redeclare its table', async () => {
    const ok = await compiled(`
      enum Role { admin, editor }
      @table("posts") model Post { authorId?: Auth.User; role: Role = Role.admin; }
    `);
    expect(ok.diagnostics.map((d) => d.message)).toEqual([]);
    expect(listTableModels(ok.program).map((m) => getTable(ok.program, m))).toEqual(['posts']);
    expect(listTableModels(ok.program, { includeExternal: true }).map((m) => getTable(ok.program, m))).toContain('users');
    expect(await errorsOf(`@table("users") model Mine { x: string; }`)).toEqual([code('duplicate-table')]);
  });
});

describe('model rules', () => {
  test('duplicate and malformed table names', async () => {
    expect(await errorsOf(`@table("a") model A { x: string; } @table("a") model B { x: string; }`)).toEqual([code('duplicate-table')]);
    expect(await errorsOf(`@table("order-items") model A { x: string; }`)).toEqual([code('invalid-table-name')]);
  });

  test('system columns cannot be declared', async () => {
    expect(await errorsOf(`@table("a") model A { createdAt: utcDateTime; }`)).toEqual([code('reserved-field')]);
  });

  test("console.displayField and api.ownerField must name a field", async () => {
    expect(await errorsOf(`@table("a") @console(#{ displayField: "nope" }) model A { x: string; }`)).toEqual([code('unknown-field')]);
    expect(await errorsOf(`@table("a") @api(#{ ownerField: "nope" }) model A { x: string; }`)).toEqual([code('unknown-field')]);
    expect(await errorsOf(`@table("a") @api(#{ ownerField: "createdById" }) @console(#{ displayField: "id" }) model A { x: string; }`)).toEqual([]);
  });
});

describe('field type rules', () => {
  test.each([
    ['a float', 'x: float64;'],
    ['bytes', 'x: bytes;'],
    ['a plain date', 'x: plainDate;'],
    ['a non-table model', 'x: Other;'],
    ['an array of strings', 'x: string[];'],
    ['a single literal', 'x: "only";'],
    ['a non-string union', 'x: 1 | 2;'],
  ])('rejects %s', async (_name, field) => {
    expect(await errorsOf(`model Other { y: string; } @table("a") model A { ${field} }`)).toEqual([code('unsupported-type')]);
  });

  test('decimal needs @precision, and @precision is only for decimals, in range', async () => {
    expect(await errorsOf(`@table("a") model A { x: decimal; }`)).toEqual([code('missing-precision')]);
    expect(await errorsOf(`@table("a") model A { @precision(10, 2) x: string; }`)).toEqual([code('precision-target')]);
    expect(await errorsOf(`@table("a") model A { @precision(2, 5) x: decimal; }`)).toEqual([code('precision-range')]);
    expect(await errorsOf(`@table("a") model A { @precision(0, 0) x: decimal; }`)).toEqual([code('precision-range')]);
  });

  test('@file and @allowWildcard only apply to their own types', async () => {
    expect(await errorsOf(`@table("a") model A { @file(#{}) x: string; }`)).toEqual([code('decorator-target')]);
    expect(await errorsOf(`@table("a") model A { @allowWildcard x: string; }`)).toEqual([code('decorator-target')]);
    expect(await errorsOf(`@table("a") model A { @allowWildcard resource: ModelRef; action: ActionRef; field: FieldRef; }`)).toEqual([]);
  });
});

describe('default values', () => {
  test('literals that round-trip as JSON are accepted', async () => {
    expect(
      await errorsOf(`@table("a") model A { s: string = "x"; n: int32 = 3; @precision(10, 2) d: decimal = 1.5; b: boolean = true; e: "x" | "y" = "y"; }`),
    ).toEqual([]);
  });

  test('a default that does not fit its field is rejected', async () => {
    expect(await errorsOf(`@table("a") model A { @precision(10, 2) d: decimal = 1.234; }`)).toEqual([code('invalid-default')]);
    // a mismatch TypeSpec itself can see (1.5 is not an int32) never reaches our rule
    expect(await errorsOf(`@table("a") model A { n: int32 = 1.5; }`)).toEqual(['unassignable']);
  });

  test('kinds that cannot carry a default say so', async () => {
    expect(await errorsOf(`@table("a") model A { at?: utcDateTime = utcDateTime.fromISO("2020-01-01T00:00:00Z"); }`)).toEqual([
      code('invalid-default'),
    ]);
  });
});

describe('relation rules', () => {
  test("a reference's key must end in 'Id'", async () => {
    expect(await errorsOf(`@table("c") model C { x: string; } @table("a") model A { owner?: C; }`)).toEqual([code('reference-key-suffix')]);
    expect(await errorsOf(`@table("c") model C { x: string; } @table("a") model A { ownerId?: C; }`)).toEqual([]);
  });

  test('@tree: optional, own-model, one per model, Id suffix', async () => {
    expect(await errorsOf(`@table("a") model A { @tree parentId: A; }`)).toEqual([code('tree-required')]);
    expect(await errorsOf(`@table("a") model A { @tree parentId?: A; @tree otherId?: A; }`)).toEqual([code('tree-duplicate')]);
    expect(await errorsOf(`@table("a") model A { @tree parent?: A; }`)).toEqual([code('reference-key-suffix')]);
    expect(await errorsOf(`@table("b") model B { x: string; } @table("a") model A { @tree parentId?: B; }`)).toEqual([code('decorator-target')]);
    expect(await errorsOf(`@table("a") model A { @tree name: string; }`)).toContain(code('decorator-target'));
  });

  test('an array of a table model must say how it is stored', async () => {
    const t = `@table("t") model T { x: string; }`;
    expect(await errorsOf(`${t} @table("a") model A { ts: T[]; }`)).toEqual([code('relation-needs-decorator')]);
    expect(await errorsOf(`${t} @table("a") model A { @manyToMany @referenceToMany ts: T[]; }`)).toEqual([code('relation-conflict')]);
    expect(await errorsOf(`${t} @table("a") model A { @manyToMany ts: T[]; @referenceToMany("ownerId") more: T[]; }`)).toEqual([]);
  });

  test('self-referential many relations are rejected with a pointer to @tree', async () => {
    const result = await compiled(`@table("a") model A { @referenceToMany kids: A[]; @manyToMany friends: A[]; }`);
    expect(result.errors).toEqual([code('relation-self'), code('relation-self')]);
    expect(result.diagnostics.some((d) => d.message.includes('use @tree'))).toBe(true);
  });

  test('relation decorators on a non-array, and column flags on a relation', async () => {
    const t = `@table("t") model T { x: string; }`;
    expect(await errorsOf(`${t} @table("a") model A { @manyToMany x: string; }`)).toEqual([code('decorator-target')]);
    expect(await errorsOf(`${t} @table("a") model A { @unique @manyToMany ts: T[]; }`)).toEqual([code('decorator-target')]);
  });
});

describe('operations', () => {
  const ORDER = `@table("orders") model Order { status: "pending" | "paid" = "pending"; }`;

  test('an operation is implemented by the same-named export of the sibling .ts', async () => {
    const src = `${ORDER} @operations(Order) interface Ops { markPaid(): Order; cancel(): Order; }`;
    expect(await errorsOf(src, 'export const markPaid = () => {}; export function cancel() {}')).toEqual([]);
    expect(await errorsOf(src, 'export const markPaid = () => {};')).toEqual([code('bind-missing-export')]);
  });

  test('a custom operation with no implementation file is an error naming the file', async () => {
    const result = await compiled(`${ORDER} @operations(Order) interface Ops { markPaid(): Order; }`);
    expect(result.errors).toEqual([code('bind-missing-file')]);
    expect(result.diagnostics[0]!.message).toContain('models.ts');
  });

  test('create/update/remove fall back to the default pipeline when nothing implements them', async () => {
    const src = `${ORDER} @operations(Order) interface Ops { update(): Order; remove(): Order; }`;
    expect(await errorsOf(src)).toEqual([]); // no models.ts at all
    expect(await errorsOf(src, 'export const unrelated = 1;')).toEqual([]);
    expect(await errorsOf(src, 'export const update = () => {};')).toEqual([]);
  });

  test('@bind redirects the file, the export, or both — and is checked even for builtins', async () => {
    const files = (tsp: string) => ({ 'models.tsp': `${ORDER} ${tsp}`, 'impl/order-ops.ts': 'export const pay = () => {};' });
    const run = async (tsp: string) => {
      const r = await compileTsp(files(tsp));
      cleanups.push(r.cleanup);
      return r.errors;
    };
    expect(await run(`@operations(Order) interface Ops { @bind("./impl/order-ops.ts#pay") markPaid(): Order; }`)).toEqual([]);
    expect(await run(`@operations(Order) interface Ops { @bind("./impl/order-ops.ts") pay(): Order; }`)).toEqual([]);
    expect(await run(`@operations(Order) interface Ops { @bind("./impl/order-ops.ts#nope") markPaid(): Order; }`)).toEqual([code('bind-missing-export')]);
    expect(await run(`@operations(Order) interface Ops { @bind("./impl/missing.ts#pay") markPaid(): Order; }`)).toEqual([code('bind-missing-file')]);
    expect(await run(`@operations(Order) interface Ops { @bind("./impl/order-ops.ts#nope") update(): Order; }`)).toEqual([code('bind-missing-export')]);
  });

  test('an unparseable @bind is reported on the operation', async () => {
    for (const ref of ['', 'order.ts#pay', './order.ts#', '#1bad', './a.ts#b#c']) {
      expect(await errorsOf(`${ORDER} @operations(Order) interface Ops { @bind("${ref}") markPaid(): Order; }`, 'export const markPaid = 1;')).toEqual([
        code('bind-format'),
      ]);
    }
  });

  test('`export *` makes a missing name unknowable, so it is not reported', async () => {
    expect(await errorsOf(`${ORDER} @operations(Order) interface Ops { markPaid(): Order; }`, "export * from './elsewhere.js';")).toEqual([]);
  });

  test('reserved names, a non-table target, and a second interface for one model', async () => {
    expect(await errorsOf(`${ORDER} @operations(Order) interface Ops { read(): Order; }`, 'export const read = 1;')).toEqual([code('reserved-operation')]);
    expect(await errorsOf(`${ORDER} @operations(Order) interface Ops { query(): Order; upload(): Order; }`, '')).toEqual([
      code('reserved-operation'),
      code('reserved-operation'),
    ]);
    expect(await errorsOf(`model Plain { x: string; } @operations(Plain) interface Ops { a(): Plain; }`)).toEqual([code('operations-target')]);
    expect(
      await errorsOf(`${ORDER} @operations(Order) interface A { a(): Order; } @operations(Order) interface B { b(): Order; }`, 'export const a = 1; export const b = 1;'),
    ).toEqual([code('operations-duplicate')]);
  });

  test('visibleWhen: exactly one comparison, over a field the model has', async () => {
    const op = (console: string) => `${ORDER} @operations(Order) interface Ops { @opConsole(#{ ${console} }) markPaid(): Order; }`;
    const impl = 'export const markPaid = () => {};';
    expect(await errorsOf(op(`visibleWhen: #{ field: "status", equals: "pending" }`), impl)).toEqual([]);
    expect(await errorsOf(op(`visibleWhen: #{ field: "status" }`), impl)).toEqual([code('visible-when-invalid')]);
    expect(await errorsOf(op(`visibleWhen: #{ field: "status", equals: "a", notEquals: "b" }`), impl)).toEqual([code('visible-when-invalid')]);
    expect(await errorsOf(op(`visibleWhen: #{ field: "nope", equals: "a" }`), impl)).toEqual([code('unknown-field')]);
  });

  test("'bulk' placement can't be combined with parameters", async () => {
    const op = (params: string) =>
      `${ORDER} @operations(Order) interface Ops { @opConsole(#{ placement: #["row", "bulk"] }) archive(${params}): Order; }`;
    const impl = 'export const archive = () => {};';
    expect(await errorsOf(op(''), impl)).toEqual([]);
    expect(await errorsOf(op('reason: string'), impl)).toEqual([code('bulk-with-params')]);
  });

  test('parameters follow the field rules', async () => {
    const op = (params: string) => `${ORDER} @operations(Order) interface Ops { archive(${params}): Order; }`;
    const impl = 'export const archive = () => {};';
    expect(await errorsOf(op('reason?: string, @precision(5, 2) amount?: decimal'), impl)).toEqual([]);
    expect(await errorsOf(op('amount: decimal'), impl)).toEqual([code('missing-precision')]);
    expect(await errorsOf(op('ratio: float64'), impl)).toEqual([code('unsupported-type')]);
  });

  test('the same operation twice in one interface is the compiler\'s own error, not a silent override', async () => {
    const errors = await errorsOf(`${ORDER} @operations(Order) interface Ops { a(): Order; a(): Order; }`, 'export const a = 1;');
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('implementation exports are read by parsing, never by importing', () => {
  const read = (source: string) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ratchet-exports-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'impl.ts');
    writeFileSync(file, source);
    return readExports(file);
  };

  test('finds each form of value export', () => {
    const { names, hasStarReExport } = read(`
      import { x } from 'does-not-exist-anywhere';
      export const a = 1, b = 2;
      export let { c, d: [e] } = x;
      export function f() {}
      export async function g() {}
      export class H {}
      export enum I { J }
      const k = 1; const l = 2;
      export { k, l as m };
      export { n } from './elsewhere';
      export * as ns from './elsewhere';
      export default function () {}
    `);
    expect([...names].sort()).toEqual(['H', 'I', 'a', 'b', 'c', 'e', 'f', 'g', 'k', 'm', 'n', 'ns', 'default'].sort());
    expect(hasStarReExport).toBe(false);
  });

  test('ignores types and non-exports, and flags export *', () => {
    const { names, hasStarReExport } = read(`
      export type T = string;
      export interface U {}
      export type { V } from './types';
      const hidden = 1;
      export * from './more';
    `);
    expect([...names]).toEqual([]);
    expect(hasStarReExport).toBe(true);
  });
});

describe('parseBindRef', () => {
  test('accepts a file, an export, or both', () => {
    expect(parseBindRef('./a/b.ts#fn')).toEqual({ file: './a/b.ts', name: 'fn' });
    expect(parseBindRef('../b.ts')).toEqual({ file: '../b.ts', name: undefined });
    expect(parseBindRef('#fn')).toEqual({ file: undefined, name: 'fn' });
  });
  test('rejects everything else', () => {
    for (const ref of ['', 'b.ts#fn', '/abs/b.ts', './b.ts#', '#', '#a-b', './a.ts#b#c']) expect(parseBindRef(ref)).toBeUndefined();
  });
});

test('getTypeName stays importable (guards the compiler API this library leans on)', () => {
  expect(typeof getTypeName).toBe('function');
});
