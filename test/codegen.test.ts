import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { generate } from '../src/codegen/generate.js';

// Self-contained fixtures — deliberately not the real models/ directory, which is gitignored
// example "app" content (see DESIGN.md), not part of the framework's own tracked test suite.
const CORE_INDEX_FILE = fileURLToPath(new URL('../src/core/index.ts', import.meta.url));
const CORE_IMPORT = pathToFileURL(CORE_INDEX_FILE).href;

const LIBRARY = fileURLToPath(new URL('../src/typespec/main.tsp', import.meta.url));
/** A `.tsp` model file: the library import is prepended, so the body starts at the declarations. */
const tsp = (body: string) => `import "${LIBRARY}";\nusing Ratchet;\n${body}`;

const CUSTOMER_MODEL = tsp(`
@table("customers")
model Customer {
  @maxLength(255) name: string;
  @unique @indexed @maxLength(320) email: string;
}
`);

const INVOICE_MODEL = tsp(`
@table("invoices")
model Invoice {
  @indexed customerId: Customer;
  @precision(10, 2) amount: decimal;
  @indexed status: "draft" | "sent" | "paid" = "draft";
}
`);

async function writeModelsDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ratchet-models-'));
  for (const [name, contents] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, contents, 'utf8');
  }
  return dir;
}

describe('generate() against a self-contained model fixture', () => {
  let modelsDir: string;
  let generatedDir: string;

  beforeEach(async () => {
    modelsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'invoice.tsp': INVOICE_MODEL,
    });
    generatedDir = await mkdtemp(path.join(os.tmpdir(), 'ratchet-gen-'));
  });

  afterEach(async () => {
    await rm(modelsDir, { recursive: true, force: true });
    await rm(generatedDir, { recursive: true, force: true });
  });

  it('emits a schema with §4 conventions: timestamptz, partial unique index, CHECK, RESTRICT FK', async () => {
    const { modelCount } = await generate({ modelsDir, generatedDir });
    // 2 user models + 5 built-in auth models (User/Role/Session/Account/Verification) — built-ins
    // are always present; feature packages (e.g. workspace, automation) only join through `plugins`.
    expect(modelCount).toBe(7);

    const schemaSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'schema.ts'), 'utf8'),
    );

    expect(schemaSrc).toContain("timestamp('created_at', { withTimezone: true })");
    expect(schemaSrc).toContain("timestamp('deleted_at', { withTimezone: true })");
    expect(schemaSrc).toContain('uniqueIndex(');
    expect(schemaSrc).toContain('.where(sql`${table.deletedAt} IS NULL`)');
    expect(schemaSrc).toContain("check('invoices_status_check'");
    expect(schemaSrc).toContain("onDelete: 'restrict'");
    // Q9: never gen_random_uuid() — id is app-generated (uuidv7), so the column has no DB default.
    expect(schemaSrc).not.toContain('defaultRandom');
    expect(schemaSrc).not.toContain('gen_random_uuid');
  });

  it('omits enum CHECK constraints on sqlite (drizzle-kit push would rebuild every table on each sync)', async () => {
    await generate({ modelsDir, generatedDir, dialect: 'sqlite' });
    const schemaSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'schema.ts'), 'utf8'),
    );
    expect(schemaSrc).toContain("sqliteTable('invoices'");
    expect(schemaSrc).not.toContain('check(');
  });

  it('emits validators that import the framework via the bare `@egig/ratchet/core` specifier, not a filesystem path', async () => {
    await generate({ modelsDir, generatedDir });
    const validatorsSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'validators.ts'), 'utf8'),
    );
    // this file lives inside a *consuming* project's tree — only a bare specifier resolves
    // correctly there regardless of package-manager layout (see validators-gen.ts).
    expect(validatorsSrc).toContain("from '@egig/ratchet/core'");
    expect(validatorsSrc).toContain('buildCreateSchema(Invoice)');
    expect(validatorsSrc).toContain('buildUpdateSchema(Invoice)');
  });

  it('emits a registry with static re-exports, one per model (routing pivot)', async () => {
    await generate({ modelsDir, generatedDir });
    const registrySrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'registry.ts'), 'utf8'),
    );
    expect(registrySrc).toContain('export { Customer }');
    expect(registrySrc).toContain('export { Invoice }');
  });

  it('always includes the built-in User/Role/Session models, imported from `@egig/ratchet/auth`', async () => {
    await generate({ modelsDir, generatedDir });
    const registrySrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'registry.ts'), 'utf8'),
    );
    const schemaSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'schema.ts'), 'utf8'),
    );
    // built-ins are wrapped, not plain re-exports, since they're assigned the 'auth' Domain
    // explicitly (builtins.ts) — see the 'auth' Domain assertions below.
    for (const name of ['User', 'Role', 'Session']) {
      expect(registrySrc).toContain(`import { ${name} as _${name} } from '@egig/ratchet/auth';`);
    }
    expect(schemaSrc).toContain("pgTable('users'");
    expect(schemaSrc).toContain("pgTable('roles'");
    expect(schemaSrc).toContain("pgTable('sessions'");
  });

  it("assigns the built-in auth models to the 'auth' Domain (ADR 0001), grouping them in the console sidebar", async () => {
    await generate({ modelsDir, generatedDir });
    const registrySrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'registry.ts'), 'utf8'),
    );
    for (const name of ['User', 'Role', 'Session']) {
      expect(registrySrc).toContain(`domain: "auth"`);
      expect(registrySrc).toContain(`export const ${name}: ModelDefinition = { ..._${name}, console: { ..._${name}.console, domain: "auth" } };`);
    }
    // a flat, non-domain user model (customer.tsp, invoice.tsp) stays a plain re-export.
    expect(registrySrc).toContain('export { Customer } from');
    expect(registrySrc).toContain('export { Invoice } from');
  });

  it('emits `roles.permissions` as a jsonb column — grants live on Role, not junction tables', async () => {
    await generate({ modelsDir, generatedDir });
    const schemaSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'schema.ts'), 'utf8'),
    );
    expect(schemaSrc).not.toContain("pgTable('permissions'");
    expect(schemaSrc).not.toContain("pgTable('agent_permissions'");
    expect(schemaSrc).toMatch(/permissions:\s*jsonb\('permissions'\)/);
  });

  it('a model declared under a modelsDir subdirectory is assigned that folder name as its Domain', async () => {
    const domainModelsDir = await writeModelsDir({
      'billing/invoice.tsp': tsp(`
        @table("invoices")
        model Invoice { @precision(10, 2) amount: decimal; }
      `),
    });
    try {
      await generate({ modelsDir: domainModelsDir, generatedDir });
      const registrySrc = await import('node:fs/promises').then((fs) =>
        fs.readFile(path.join(generatedDir, 'registry.ts'), 'utf8'),
      );
      expect(registrySrc).toContain(`console: { ..._Invoice.console, domain: "billing" } };`);
      // annotated, so an app's `declaration: true` tsc run can name the type (TS2742 otherwise)
      expect(registrySrc).toContain('export const Invoice: ModelDefinition =');
    } finally {
      await rm(domainModelsDir, { recursive: true, force: true });
    }
  });

  it('emits the shared ratchet_domain_settings table unconditionally', async () => {
    await generate({ modelsDir, generatedDir });
    const schemaSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'schema.ts'), 'utf8'),
    );
    expect(schemaSrc).toContain("pgTable('ratchet_domain_settings'");
  });

  it('emits Domain Settings (a @domainSettings model in a modelsDir subfolder) to domains.ts, named after the folder', async () => {
    const domainModelsDir = await writeModelsDir({
      'auth/settings.tsp': tsp(`
        @domainSettings(#{ label: "Authentication", consoleMenu: #[#{ label: "Sessions", to: "/sessions" }] })
        model AuthSettings { sessionTtlDays: int32 = 7; }
      `),
    });
    try {
      const { domainCount } = await generate({ modelsDir: domainModelsDir, generatedDir });
      // 1 user Domain — core ships no built-in Domains (plugins contribute theirs).
      expect(domainCount).toBe(1);
      const domainsSrc = await import('node:fs/promises').then((fs) =>
        fs.readFile(path.join(generatedDir, 'domains.ts'), 'utf8'),
      );
      expect(domainsSrc).toContain('export { AuthSettings }');
      const modelsSrc = await import('node:fs/promises').then((fs) => fs.readFile(path.join(generatedDir, 'models.ts'), 'utf8'));
      expect(modelsSrc).toContain('export const AuthSettings = defineDomain("auth"');
      expect(modelsSrc).toContain('"label": "Authentication"'.replace('"label"', 'label')); // printed as a defineDomain option
      expect(modelsSrc).toContain('"to": "/sessions"');
      expect(modelsSrc).toContain('"sessionTtlDays"');
    } finally {
      await rm(domainModelsDir, { recursive: true, force: true });
    }
  });

  it("rejects Domain Settings at the root of modelsDir — the folder is the Domain's name", async () => {
    const rootDir = await writeModelsDir({ 'settings.tsp': tsp(`@domainSettings model Loose { x?: string; }`) });
    try {
      await expect(generate({ modelsDir: rootDir, generatedDir })).rejects.toThrow(/must live in a subfolder of modelsDir/);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  it('rejects a legacy *.domain.ts file, naming it', async () => {
    const legacyDir = await writeModelsDir({ 'auth/settings.domain.ts': 'export {};' });
    try {
      await expect(generate({ modelsDir: legacyDir, generatedDir })).rejects.toThrow(/no longer scanned[\s\S]*settings\.domain\.ts/);
    } finally {
      await rm(legacyDir, { recursive: true, force: true });
    }
  });

  it('rejects two Domain Settings models in one folder', async () => {
    const dupDir = await writeModelsDir({
      'auth/a.tsp': tsp(`@domainSettings model A { x?: string; }`),
      'auth/b.tsp': tsp(`@domainSettings model B { y?: string; }`),
    });
    try {
      await expect(generate({ modelsDir: dupDir, generatedDir })).rejects.toThrow(/duplicate Domain declaration for 'auth'/);
    } finally {
      await rm(dupDir, { recursive: true, force: true });
    }
  });

  it('rejects a settings model that is also a table, or has a relation or JSON setting', async () => {
    for (const [body, pattern] of [
      [`@table("t") @domainSettings model S { x?: string; }`, /settings-with-table/],
      [`@table("u") model U { n: string; }\n@domainSettings model S { owner?: U; }`, /relation to another model/],
      [`@domainSettings model S { blob?: JsonObject; }`, /unsupported-type|Record/],
    ] as const) {
      const bad = await writeModelsDir({ 'x/s.tsp': tsp(body) });
      try {
        await expect(generate({ modelsDir: bad, generatedDir })).rejects.toThrow(pattern);
      } finally {
        await rm(bad, { recursive: true, force: true });
      }
    }
  });

  it('rejects a legacy *.model.ts file, naming it, rather than silently dropping its table', async () => {
    const legacyDir = await writeModelsDir({ 'old/thing.model.ts': 'export {};' });
    try {
      await expect(generate({ modelsDir: legacyDir, generatedDir })).rejects.toThrow(/no longer scanned[\s\S]*thing\.model\.ts/);
    } finally {
      await rm(legacyDir, { recursive: true, force: true });
    }
  });

  it('rejects a reference to an undeclared model before writing any files', async () => {
    const badModelsDir = await writeModelsDir({
      // a TypeSpec reference to an undeclared model fails to compile, naming the file and line
      'orphan.tsp': tsp(`
        @table("orphans")
        model Orphan { ownerId: Nonexistent; }
      `),
    });
    try {
      await expect(generate({ modelsDir: badModelsDir, generatedDir })).rejects.toThrow(
        /Unknown identifier Nonexistent/,
      );
    } finally {
      await rm(badModelsDir, { recursive: true, force: true });
    }
  });

  it("emits the builtin RoleForm entry to console-forms.ts when the app declares no *.form.tsx of its own", async () => {
    const { formCount } = await generate({ modelsDir, generatedDir });
    expect(formCount).toBe(1); // BUILTIN_FORMS' RoleForm (builtins.ts) — always present by default
    const formsSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'console-forms.ts'), 'utf8'),
    );
    expect(formsSrc).toContain('export const customForms: Record<string, ModelFormComponent> = {');
    expect(formsSrc).toContain("from '@egig/ratchet/console/client'");
    expect(formsSrc).toContain(`import { RoleForm as rolesForm } from '@egig/ratchet/auth/console-forms';`);
    expect(formsSrc).toContain(`"roles": rolesForm,`);
  });

  it("emits a customForms entry for a `<model.name>.form.tsx`, imported by relative path (not the file's own basename)", async () => {
    const formsModelsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      // CUSTOMER_MODEL's model name is 'customers' (`@table("customers")`) — the form
      // file is keyed off that, not off `customer.tsp`'s own basename.
      'customers.form.tsx': `export default function CustomersForm() { return null; }`,
    });
    try {
      const { formCount } = await generate({ modelsDir: formsModelsDir, generatedDir });
      expect(formCount).toBe(2); // the scanned customers form, plus the builtin RoleForm
      const formsSrc = await import('node:fs/promises').then((fs) =>
        fs.readFile(path.join(generatedDir, 'console-forms.ts'), 'utf8'),
      );
      expect(formsSrc).toContain(`import customersForm from '../`);
      expect(formsSrc).toContain(`customers.form.tsx';`);
      expect(formsSrc).toContain(`"customers": customersForm,`);
    } finally {
      await rm(formsModelsDir, { recursive: true, force: true });
    }
  });

  it("a scanned `roles.form.tsx` overrides the builtin RoleForm instead of colliding with it", async () => {
    const formsModelsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'roles.form.tsx': `export default function CustomRoleForm() { return null; }`,
    });
    try {
      const { formCount } = await generate({ modelsDir: formsModelsDir, generatedDir });
      expect(formCount).toBe(1); // the app's own roles.form.tsx replaces the builtin RoleForm
      const formsSrc = await import('node:fs/promises').then((fs) =>
        fs.readFile(path.join(generatedDir, 'console-forms.ts'), 'utf8'),
      );
      expect(formsSrc).not.toContain('@egig/ratchet/auth/console-forms');
      expect(formsSrc).toContain(`import rolesForm from '../`);
      expect(formsSrc).toContain(`"roles": rolesForm,`);
    } finally {
      await rm(formsModelsDir, { recursive: true, force: true });
    }
  });

  it('rejects a console form declared for a model that does not exist', async () => {
    const badFormsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'orphan.form.tsx': `export default function OrphanForm() { return null; }`,
    });
    try {
      await expect(generate({ modelsDir: badFormsDir, generatedDir })).rejects.toThrow(
        /declares a form for unknown model 'orphan'/,
      );
    } finally {
      await rm(badFormsDir, { recursive: true, force: true });
    }
  });

  it('rejects two console forms declared for the same model', async () => {
    const dupFormsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'customers.form.tsx': `export default function A() { return null; }`,
      'billing/customers.form.tsx': `export default function B() { return null; }`,
    });
    try {
      await expect(generate({ modelsDir: dupFormsDir, generatedDir })).rejects.toThrow(
        /duplicate console form for model 'customers'/,
      );
    } finally {
      await rm(dupFormsDir, { recursive: true, force: true });
    }
  });

  it('emits an empty fieldInputs map to console-field-inputs.ts when no *.input.tsx exists', async () => {
    const { fieldInputCount } = await generate({ modelsDir, generatedDir });
    expect(fieldInputCount).toBe(0);
    const fieldInputsSrc = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(generatedDir, 'console-field-inputs.ts'), 'utf8'),
    );
    expect(fieldInputsSrc).toContain('export const fieldInputs: Record<string, Record<string, FieldRenderer>> = {');
    expect(fieldInputsSrc).toContain("from '@egig/ratchet/console/client'");
  });

  it("emits a fieldInputs entry for a `<model>.<field>.input.tsx`, imported by relative path", async () => {
    const fieldInputsModelsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      // CUSTOMER_MODEL's model name is 'customers' (`@table("customers")`) with an
      // 'email' field.
      'customers.email.input.tsx': `export default function CustomersEmailInput() { return null; }`,
    });
    try {
      const { fieldInputCount } = await generate({ modelsDir: fieldInputsModelsDir, generatedDir });
      expect(fieldInputCount).toBe(1);
      const fieldInputsSrc = await import('node:fs/promises').then((fs) =>
        fs.readFile(path.join(generatedDir, 'console-field-inputs.ts'), 'utf8'),
      );
      expect(fieldInputsSrc).toContain(`import customers_emailInput from '../`);
      expect(fieldInputsSrc).toContain(`customers.email.input.tsx';`);
      expect(fieldInputsSrc).toContain(`"customers": {`);
      expect(fieldInputsSrc).toContain(`"email": customers_emailInput,`);
    } finally {
      await rm(fieldInputsModelsDir, { recursive: true, force: true });
    }
  });

  it('rejects a console field input declared for a model that does not exist', async () => {
    const badFieldInputsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'orphan.email.input.tsx': `export default function OrphanEmailInput() { return null; }`,
    });
    try {
      await expect(generate({ modelsDir: badFieldInputsDir, generatedDir })).rejects.toThrow(
        /declares an input for unknown model 'orphan'/,
      );
    } finally {
      await rm(badFieldInputsDir, { recursive: true, force: true });
    }
  });

  it('rejects a console field input declared for a field that does not exist on that model', async () => {
    const badFieldInputsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'customers.nickname.input.tsx': `export default function CustomersNicknameInput() { return null; }`,
    });
    try {
      await expect(generate({ modelsDir: badFieldInputsDir, generatedDir })).rejects.toThrow(
        /declares an input for unknown field 'nickname' on model 'customers'/,
      );
    } finally {
      await rm(badFieldInputsDir, { recursive: true, force: true });
    }
  });

  it('rejects two console field inputs declared for the same model+field', async () => {
    const dupFieldInputsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'customers.email.input.tsx': `export default function A() { return null; }`,
      'billing/customers.email.input.tsx': `export default function B() { return null; }`,
    });
    try {
      await expect(generate({ modelsDir: dupFieldInputsDir, generatedDir })).rejects.toThrow(
        /duplicate console field input for 'customers.email'/,
      );
    } finally {
      await rm(dupFieldInputsDir, { recursive: true, force: true });
    }
  });

  it("rejects a *.input.tsx not named '<model>.<field>.input.tsx'", async () => {
    const badFieldInputsDir = await writeModelsDir({
      'customer.tsp': CUSTOMER_MODEL,
      'customers.input.tsx': `export default function BadInput() { return null; }`,
    });
    try {
      await expect(generate({ modelsDir: badFieldInputsDir, generatedDir })).rejects.toThrow(
        /must be named '<model>\.<field>\.input\.tsx'/,
      );
    } finally {
      await rm(badFieldInputsDir, { recursive: true, force: true });
    }
  });
});
