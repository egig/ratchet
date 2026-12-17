import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(import.meta.dirname, '../..');

/** Entry points a scaffolded project (models, generated files) imports by bare specifier. */
const ENTRY_POINTS: Record<string, string> = {
  core: 'src/core/index.ts',
  auth: 'src/auth/index.ts',
  router: 'src/router/index.ts',
};

/**
 * Makes `projectDir` look like an app with `@egig/ratchet` installed — but backed by the *source*
 * tree, so tests don't need a `dist/` build. `node_modules/@egig/ratchet` is a tiny package whose
 * `exports` map each subpath to a symlink into `src/`, and whose `tspMain` is the TypeSpec
 * library, so a `.tsp` file's `import "@egig/ratchet"` resolves exactly as it does for a real
 * install. Third-party packages the scaffold's own files import are linked in from the repo.
 */
export function linkRatchetPackage(projectDir: string, extraPackages: readonly string[] = ['drizzle-orm', 'sanitize-html']): void {
  const nodeModules = path.join(projectDir, 'node_modules');
  const pkgDir = path.join(nodeModules, '@egig', 'ratchet');
  mkdirSync(pkgDir, { recursive: true });

  // `"."` mirrors the real package.json (it points at core): TypeSpec resolves `import "@egig/ratchet"`
  // through `exports` first, and only a present `"."` entry lets it fall back to `tspMain`.
  const exports: Record<string, string> = { '.': './core.ts' };
  for (const [name, source] of Object.entries(ENTRY_POINTS)) {
    symlinkSync(path.join(REPO, source), path.join(pkgDir, `${name}.ts`));
    exports[`./${name}`] = `./${name}.ts`;
  }
  symlinkSync(path.join(REPO, 'src/typespec/main.tsp'), path.join(pkgDir, 'main.tsp'));
  writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@egig/ratchet', type: 'module', tspMain: 'main.tsp', exports }, null, 2));

  for (const name of extraPackages) symlinkSync(path.join(REPO, 'node_modules', name), path.join(nodeModules, name));
}
