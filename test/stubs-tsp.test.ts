import { afterEach, describe, expect, test } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generate } from '../src/codegen/generate.js';
import { linkRatchetPackage } from './helpers/ratchet-package.js';

const STUB_MODELS = path.resolve(import.meta.dirname, '../src/cli/stubs/models');

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** A project with the scaffold's models copied in and `@egig/ratchet` linked to the source tree —
 * i.e. what `ratchet init` produces, minus the install. */
function scaffold(): string {
  const project = mkdtempSync(path.join(os.tmpdir(), 'ratchet-stubs-'));
  dirs.push(project);
  linkRatchetPackage(project);
  cpSync(STUB_MODELS, path.join(project, 'models'), { recursive: true });
  return project;
}

describe("the scaffold's TypeSpec models", () => {
  test('generate() compiles them and writes an executable models.ts', async () => {
    const project = scaffold();
    const result = await generate({ modelsDir: path.join(project, 'models'), generatedDir: path.join(project, '.ratchet') });
    expect(result.files.map((f) => path.basename(f))).toContain('models.ts');

    const registry = (await import(path.join(project, '.ratchet/registry.ts'))) as Record<string, any>;
    const byName = Object.fromEntries(Object.values(registry).map((m) => [m.name, m]));
    expect(Object.keys(byName).sort()).toEqual(
      ['accounts', 'categories', 'contacts', 'examples', 'order_items', 'orders', 'pages', 'products', 'roles', 'sessions', 'users', 'verifications'].sort(),
    );

    // Domain comes from the folder (ADR 0001)
    expect(byName.products.console).toMatchObject({ label: 'Products', displayField: 'name', domain: 'shop' });
    expect(byName.pages.console.domain).toBe('website');
    expect(byName.examples.console?.domain).toBeUndefined();
  });

  test("the scaffold's website Domain Settings match what settings.domain.ts declared", async () => {
    const project = scaffold();
    await generate({ modelsDir: path.join(project, 'models'), generatedDir: path.join(project, '.ratchet') });
    const { WebsiteSettings } = (await import(path.join(project, '.ratchet/domains.ts'))) as Record<string, any>;
    expect(WebsiteSettings.name).toBe('website');
    expect(Object.keys(WebsiteSettings.settingFields)).toEqual(['title', 'description', 'siteUrl', 'noindex', 'favicon', 'ogImage']);
    expect(WebsiteSettings.settingFields.title).toMatchObject({ kind: 'string', maxLength: 255, displayText: 'Site title', required: false });
    expect(WebsiteSettings.settingFields.noindex).toMatchObject({ kind: 'boolean', default: false });
    expect(WebsiteSettings.settingFields.favicon).toMatchObject({ kind: 'file', public: true, preview: 'image', maxSize: 2097152 });
  });

  test('operations are bound to the functions in the sibling .ts files', async () => {
    const project = scaffold();
    await generate({ modelsDir: path.join(project, 'models'), generatedDir: path.join(project, '.ratchet') });
    const { Order, Page, Product } = (await import(path.join(project, '.ratchet/registry.ts'))) as Record<string, any>;

    expect(Object.keys(Order.operations).sort()).toEqual(['cancel', 'create', 'markFulfilled', 'markPaid', 'remove', 'update']);
    expect(Order.operations.cancel).toMatchObject({
      description: 'Cancel this order and restore its items to stock.',
      console: { label: 'Cancel order', confirm: 'Cancel this order and restock its items?', visibleWhen: { field: 'status', in: ['pending', 'paid'] } },
    });
    expect(typeof Order.operations.cancel.pipeline).toBe('function');
    expect(typeof Order.operations.update).toBe('function');
    // Page overrides create/update; Product declares no operations at all and keeps the defaults
    expect(Object.keys(Page.operations).sort()).toEqual(['create', 'remove', 'update']);
    expect(Object.keys(Product.operations).sort()).toEqual(['create', 'remove', 'update']);
  });

  test('the emitted schema has the columns, indexes and checks the model files declare', async () => {
    const project = scaffold();
    await generate({ modelsDir: path.join(project, 'models'), generatedDir: path.join(project, '.ratchet'), dialect: 'postgres' });
    const schema = readFileSync(path.join(project, '.ratchet/schema.ts'), 'utf8');

    expect(schema).toContain("pgTable('products'");
    expect(schema).toContain("price: numeric('price', { precision: 10, scale: 2 }).notNull()");
    expect(schema).toContain(`stock: integer('stock').notNull().default(0)`);
    expect(schema).toContain(`.references(() => categoriesTable.id, { onDelete: 'restrict' })`); // Product.categoryId
    expect(schema).toContain(`.references(() => ordersTable.id, { onDelete: 'restrict' })`); // OrderItem.orderId, across files
    expect(schema).toContain("products_slug_unique_idx");
    expect(schema).toContain("check('products_status_check'");
  });

  test('the sqlite dialect generates from the same declarations', async () => {
    const project = scaffold();
    await generate({ modelsDir: path.join(project, 'models'), generatedDir: path.join(project, '.ratchet'), dialect: 'sqlite' });
    expect(readFileSync(path.join(project, '.ratchet/schema.ts'), 'utf8')).toContain("sqliteTable('products'");
  });

  test('registry and validators import TypeSpec models from the generated models.ts, not a source path', async () => {
    const project = scaffold();
    await generate({ modelsDir: path.join(project, 'models'), generatedDir: path.join(project, '.ratchet') });
    const registry = readFileSync(path.join(project, '.ratchet/registry.ts'), 'utf8');
    const validators = readFileSync(path.join(project, '.ratchet/validators.ts'), 'utf8');
    expect(registry).toContain("from './models.js'");
    expect(validators).toContain("from './models.js'");
    expect(registry + validators).not.toMatch(/\.tsp/);
  });

  test('a compile error in a model stops generate() with the file and rule named', async () => {
    const project = scaffold();
    writeFileSync(path.join(project, 'models/broken.tsp'), 'import "@egig/ratchet";\nusing Ratchet;\n@table("examples") model Other { x: string; }\n');
    await expect(generate({ modelsDir: path.join(project, 'models'), generatedDir: path.join(project, '.ratchet') })).rejects.toThrow(
      /\.tsp:\d+:\d+ - error @egig\/ratchet\/duplicate-table/,
    );
  });
});
