import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineModel, field, persist, pipe, validate, type ModelDefinition, type PipelineFn } from '../src/core/index.js';
import { TspCompileError } from '../src/codegen/compile-tsp.js';
import { scanTspModels } from '../src/codegen/scan-tsp.js';

const LIBRARY = path.resolve(import.meta.dirname, '../src/typespec/main.tsp');
const CORE = path.resolve(import.meta.dirname, '../src/core/index.js');

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** Writes `files` (relative path → content) under a temp `models/` dir; `.tsp` files get the
 * library import and `using Ratchet;` prepended. Returns the models dir. */
function modelsDir(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ratchet-extract-'));
  dirs.push(root);
  const dir = path.join(root, 'models');
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, rel.endsWith('.tsp') ? `import "${LIBRARY}";\nusing Ratchet;\n${content}` : content);
  }
  return dir;
}

async function scanOne(source: string, implementation?: string): Promise<ModelDefinition> {
  const dir = modelsDir({ 'm.tsp': source, ...(implementation === undefined ? {} : { 'm.ts': implementation }) });
  const scanned = await scanTspModels(dir);
  expect(scanned).toHaveLength(1);
  return scanned[0]!.model;
}

/** What a `ModelDefinition` is minus its pipeline functions, which can't be compared structurally. */
function comparable(model: ModelDefinition) {
  const { operations, ...rest } = model;
  return { ...rest, operationNames: Object.keys(operations).sort() };
}

describe('parity with defineModel (the scaffold stubs, ported)', () => {
  test('Category', async () => {
    const legacy = defineModel('categories', {
      fields: {
        name: field.string({ required: true, maxLength: 255 }),
        slug: field.string({ required: true, unique: true, indexed: true, maxLength: 255 }),
        description: field.text({ required: false }),
        imageLabel: field.string({
          required: false,
          maxLength: 120,
          displayText: 'Image placeholder text',
          description: 'Short caption shown on the category tile in place of a real product photo.',
        }),
        parentId: field.tree({ displayText: 'Parent category' }),
        status: field.enum(['visible', 'hidden'] as const, {
          default: 'visible',
          indexed: true,
          description: 'Hidden categories are still editable but never appear on the storefront.',
        }),
        sortOrder: field.integer({ default: 0, displayText: 'Sort order' }),
      },
      console: { label: 'Categories', displayField: 'name' },
    });

    const extracted = await scanOne(`
      @table("categories")
      @console(#{ label: "Categories", displayField: "name" })
      model Category {
        @maxLength(255) name: string;
        @unique @indexed @maxLength(255) slug: string;
        description?: Text;
        /** Short caption shown on the category tile in place of a real product photo. */
        @maxLength(120) @displayText("Image placeholder text") imageLabel?: string;
        @tree @displayText("Parent category") parentId?: Category;
        /** Hidden categories are still editable but never appear on the storefront. */
        @indexed status: "visible" | "hidden" = "visible";
        @displayText("Sort order") sortOrder: int32 = 0;
      }
    `);
    expect(comparable(extracted)).toEqual(comparable(legacy));
    expect(Object.keys(extracted.fields)).toEqual(Object.keys(legacy.fields)); // order is the column order
  });

  test('Product', async () => {
    const legacy = defineModel('products', {
      fields: {
        name: field.string({ required: true, maxLength: 255 }),
        sku: field.string({ required: true, unique: true, indexed: true, maxLength: 64, displayText: 'SKU' }),
        price: field.decimal({ precision: 10, scale: 2, required: true }),
        compareAtPrice: field.decimal({
          precision: 10,
          scale: 2,
          required: false,
          displayText: 'Compare-at price',
          description: 'The pre-discount price.',
        }),
        shipping: field.decimal({ precision: 10, scale: 2, default: '0.00' }),
        stock: field.integer({ default: 0, description: 'Units available.' }),
        status: field.enum(['draft', 'active', 'archived'] as const, { default: 'draft', indexed: true }),
        categoryId: field.reference('categories', { required: false, indexed: true }),
        featured: field.boolean({ default: false, indexed: true }),
      },
      console: { label: 'Products', displayField: 'name' },
    });

    const dir = modelsDir({
      'shop.tsp': `
        @table("categories") model Category { name: string; }
        @table("products")
        @console(#{ label: "Products", displayField: "name" })
        model Product {
          @maxLength(255) name: string;
          @unique @indexed @maxLength(64) @displayText("SKU") sku: string;
          @precision(10, 2) price: decimal;
          /** The pre-discount price. */
          @precision(10, 2) @displayText("Compare-at price") compareAtPrice?: decimal;
          @precision(10, 2) shipping: decimal = 0;
          /** Units available. */
          stock: int32 = 0;
          @indexed status: "draft" | "active" | "archived" = "draft";
          @indexed categoryId?: Category;
          @indexed featured: boolean = false;
        }
      `,
    });
    const product = (await scanTspModels(dir)).find((s) => s.model.name === 'products')!.model;
    expect(comparable(product)).toEqual(comparable(legacy));
    expect(product.fields.shipping).toMatchObject({ kind: 'decimal', default: '0.00' }); // padded to the scale
  });

  test('every other field kind, option and per-kind default', async () => {
    const legacy = defineModel('misc', {
      description: 'Everything the DSL can say.',
      fields: {
        secretHash: field.string({ sensitive: true, writeAs: 'secret' }),
        body: field.text({ hideInTable: false }),
        publishedAt: field.datetime(),
        cover: field.file({ preview: 'image', maxSize: 1024, public: true }),
        attachment: field.file({ accept: 'application/pdf' }),
        resource: field.modelRef({ allowWildcard: true }),
        action: field.actionRef(),
        fieldKey: field.fieldRef({ allowWildcard: true }),
        html: field.custom('html', field.text()),
        slug: field.string({ maxLength: 40, unique: true }),
        tags: field.manyToMany('tags', { displayText: 'Labels' }),
        items: field.referenceToMany('items', { inverseColumn: 'ownerId' }),
        ownerId: field.reference('tags', { required: true }),
      },
    });

    const dir = modelsDir({
      'misc.tsp': `
        @maxLength(40) scalar Slug extends string;
        @table("tags") model Tag { x: string; }
        @table("items") model Item { ownerId?: Misc; }
        /** Everything the DSL can say. */
        @table("misc")
        model Misc {
          @sensitive @writeAs("secret") secretHash?: string;
          @hideInTable(false) body?: Text;
          publishedAt?: utcDateTime;
          @file(#{ preview: "image", maxSize: 1024, \`public\`: true }) cover?: File;
          @file(#{ accept: "application/pdf" }) attachment?: File;
          @allowWildcard resource?: ModelRef;
          action?: ActionRef;
          @allowWildcard fieldKey?: FieldRef;
          @custom("html") html?: Text;
          @unique slug?: Slug;
          @manyToMany @displayText("Labels") tags?: Tag[];
          @referenceToMany("ownerId") items?: Item[];
          ownerId: Tag;
        }
      `,
    });
    const scanned = await scanTspModels(dir);
    const misc = scanned.find((s) => s.model.name === 'misc')!.model;
    expect(comparable(misc)).toEqual(comparable(legacy));
  });
});

describe('operations', () => {
  const ORDER = `@table("orders") model Order { status: "pending" | "paid" | "cancelled" = "pending"; }`;
  const IMPL = (body: string) => `import { pipe, persist, validate } from '${CORE}';\n${body}`;

  test('custom operations load the bound export and carry description, params and console', async () => {
    const model = await scanOne(
      `${ORDER}
       @operations(Order)
       interface OrderOps {
         /** Mark this order as paid. */
         @opConsole(#{ label: "Mark as paid", visibleWhen: #{ field: "status", equals: "pending" } })
         markPaid(): Order;

         /** Cancel this order and restore its items to stock. */
         @opConsole(#{ confirm: "Cancel it?", visibleWhen: #{ field: "status", in: #["pending", "paid"] } })
         cancel(reason?: string, @precision(5, 2) refund?: decimal): Order;
       }`,
      IMPL(`export const markPaid = pipe(persist); export const cancel = pipe(persist);`),
    );
    expect(Object.keys(model.operations).sort()).toEqual(['cancel', 'create', 'markPaid', 'remove', 'update']);

    const markPaid = model.operations.markPaid as { pipeline: PipelineFn; description: string; params?: unknown; console: unknown };
    expect(typeof markPaid.pipeline).toBe('function');
    expect(markPaid.description).toBe('Mark this order as paid.');
    expect(markPaid.params).toBeUndefined(); // a plain trigger carries no params
    expect(markPaid.console).toEqual({ label: 'Mark as paid', visibleWhen: { field: 'status', equals: 'pending' } });

    const cancel = model.operations.cancel as { params: Record<string, unknown>; console: unknown };
    expect(cancel.params).toEqual({
      reason: field.string({ required: false }),
      refund: field.decimal({ precision: 5, scale: 2, required: false }),
    });
    expect(cancel.console).toEqual({ confirm: 'Cancel it?', visibleWhen: { field: 'status', in: ['pending', 'paid'] } });
  });

  test("the loaded pipeline is the very function the implementation file exports", async () => {
    const dir = modelsDir({
      'm.tsp': `${ORDER} @operations(Order) interface Ops { markPaid(): Order; update(): Order; }`,
      'm.ts': IMPL(`export const markPaid = pipe(persist); export const update = pipe(validate, persist);`),
    });
    const [scanned] = await scanTspModels(dir);
    const impl = (await import(path.join(dir, 'm.ts'))) as Record<string, PipelineFn>;
    expect((scanned!.model.operations.markPaid as { pipeline: PipelineFn }).pipeline).toBe(impl.markPaid!);
    expect(scanned!.model.operations.update).toBe(impl.update!); // a builtin override is the function itself
  });

  test('create/update/remove keep their default pipelines when nothing implements them', async () => {
    const withoutImpl = await scanOne(`${ORDER} @operations(Order) interface Ops { update(): Order; }`);
    const plain = defineModel('orders', { fields: withoutImpl.fields });
    expect(Object.keys(withoutImpl.operations).sort()).toEqual(Object.keys(plain.operations).sort());
    expect(typeof withoutImpl.operations.update).toBe('function');
  });

  test('@bind points an operation at another file and export', async () => {
    const dir = modelsDir({
      'm.tsp': `${ORDER} @operations(Order) interface Ops { @bind("./ops/payment.ts#settle") markPaid(): Order; }`,
      'ops/payment.ts': IMPL(`export const settle = pipe(persist);`),
    });
    const [scanned] = await scanTspModels(dir);
    expect(scanned!.tsp!.operations[0]!.implementation).toMatchObject({ exportName: 'settle', explicit: true });
    expect(scanned!.tsp!.operations[0]!.implementation.file).toBe(path.join(dir, 'ops/payment.ts'));
  });

  test('a bound export that is not a function fails loudly at load time', async () => {
    const dir = modelsDir({
      'm.tsp': `${ORDER} @operations(Order) interface Ops { markPaid(): Order; }`,
      'm.ts': 'export const markPaid = 42;',
    });
    await expect(scanTspModels(dir)).rejects.toThrow(/operation 'markPaid'.*expected a pipeline function.*number/);
  });
});

describe('scanTspModels', () => {
  test('compiles every .tsp file as one program; references cross files; Domain comes from the folder', async () => {
    const dir = modelsDir({
      'shop/category.tsp': `@table("categories") model Category { name: string; }`,
      'shop/product.tsp': `@table("products") model Product { name: string; categoryId?: Category; }`,
      'top.tsp': `@table("notes") model Note { body: Text; }`,
    });
    const scanned = await scanTspModels(dir);
    expect(scanned.map((s) => [s.model.name, s.exportName, s.domain])).toEqual([
      ['categories', 'Category', 'shop'],
      ['products', 'Product', 'shop'],
      ['notes', 'Note', undefined],
    ]);
    expect(scanned.every((s) => s.tsp && s.filePath === s.tsp.sourceFile)).toBe(true);
    expect(scanned[1]!.model.fields.categoryId).toMatchObject({ kind: 'reference', targetModel: 'categories' });
  });

  test('no .tsp files means no models, not an error', async () => {
    expect(await scanTspModels(modelsDir({ 'legacy.model.ts': 'export {};' }))).toEqual([]);
  });

  test('compile errors name the file, line and rule', async () => {
    const dir = modelsDir({ 'bad.tsp': `\n@table("a")\nmodel A {\n  createdAt: utcDateTime;\n}` });
    const error = await scanTspModels(dir).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TspCompileError);
    expect((error as Error).message).toMatch(/1 error in the model declarations/);
    expect((error as Error).message).toMatch(/bad\.tsp:\d+:\d+ - error @egig\/ratchet\/reserved-field: field 'createdAt' on 'A'/);
  });

  test('a model declared twice across files is reported once, by the compiler', async () => {
    const dir = modelsDir({
      'a.tsp': `@table("things") model A { x: string; }`,
      'b.tsp': `@table("things") model B { x: string; }`,
    });
    await expect(scanTspModels(dir)).rejects.toThrow(/duplicate-table/);
  });
});

describe('JSON fields', () => {
  // a temp dir can't resolve `zod`; anything with `safeParse` is what the field stores
  const SCHEMA = `export const prefsSchema = { safeParse: (v) => ({ success: Object.values(v).every((x) => typeof x === 'boolean') }) };\n`;
  const MODEL = `
    @table("things")
    model Thing {
      @jsonSchema("#prefsSchema") prefs: JsonObject = #{ dark: true };
      extra?: JsonObject;
    }
  `;

  test('a JsonObject is a json field: default from the literal, schema loaded from the bound export', async () => {
    const model = await scanOne(MODEL, SCHEMA);
    const prefs = model.fields.prefs as { kind: string; default: unknown; required: boolean; schema?: { safeParse(v: unknown): { success: boolean } } };
    expect(prefs.kind).toBe('json');
    expect(prefs.default).toEqual({ dark: true });
    expect(prefs.required).toBe(false); // a default means the value is never absent
    expect(prefs.schema?.safeParse({ a: true }).success).toBe(true);
    expect(prefs.schema?.safeParse({ a: 'no' }).success).toBe(false);
    expect((model.fields.extra as { schema?: unknown }).schema).toBeUndefined();
  });

  test('@jsonSchema must point at an export that exists, in a file that exists', async () => {
    await expect(scanOne(MODEL, `export const other = 1;\n`)).rejects.toThrow(/json-schema-missing-export|no export named 'prefsSchema'/);
    await expect(scanOne(MODEL)).rejects.toThrow(/doesn't exist/);
    await expect(scanOne(`@table("t") model T { @jsonSchema("nope") a?: JsonObject; }`)).rejects.toBeInstanceOf(TspCompileError);
  });

  test('@jsonSchema on a non-JSON property is rejected', async () => {
    await expect(scanOne(`@table("t") model T { @jsonSchema("#x") a?: string; }`, `export const x = 1;\n`)).rejects.toThrow(/jsonSchema/);
  });
});
