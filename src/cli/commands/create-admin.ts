import { createInterface } from 'node:readline/promises';
import { createDb } from '../../core/db-client.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, resolveDirs } from '../load-config.js';
import { resolveEnv } from '../../core/config.js';
import { assemblePlugins } from '../../plugin/assemble.js';
import type { RatchetBundle } from '../../server/index.js';
import { hasRootAdmin } from '../../auth/lookup.js';
import { provisionRootAdmin } from '../../auth/provisioning.js';
import { PipelineError } from '../../core/pipeline.js';

/**
 * Production's bootstrap path for the first root admin — `/api/auth/setup` 404s
 * unconditionally when `env` resolves to `'production'` (see `resolveEnv`, `core/config.ts`),
 * so this provisions the same user directly against the DB instead of over HTTP. Shares
 * `provisionRootAdmin` with `POST /setup` (`src/auth/router.ts`) so the two paths can't drift.
 * Refuses once a root admin already exists — same one-time guard `/setup` had; creating
 * additional admins afterward goes through the authenticated console instead.
 */
export async function runCreateAdmin(cwd: string, opts: { email?: string; password?: string } = {}): Promise<void> {
  const config = await loadConfig(cwd);
  const db = await createDb(config.db);
  // plugin `onSetup`/`onUserCreated` hooks need the same assembled context `ratchet serve` builds — read the
  // generated bundle for the model/domain maps (run `ratchet generate` first, as for `serve`).
  const { bundle } = (await import(pathToFileURL(path.join(resolveDirs(cwd, config).generatedDir, 'app.ts')).href)) as {
    bundle: RatchetBundle;
  };
  const plugins = await assemblePlugins({
    plugins: bundle.plugins ?? [],
    db,
    models: bundle.models,
    domains: bundle.domains,
    env: resolveEnv(config),
  });

  if (await hasRootAdmin(db)) {
    console.error('A root admin already exists.');
    process.exit(1);
  }

  let { email, password } = opts;
  if (!email || !password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      email ??= await rl.question('Admin email: ');
      password ??= await rl.question('Admin password: ');
    } finally {
      rl.close();
    }
  }

  try {
    await provisionRootAdmin(plugins.db, { email, password }, { onSetup: plugins.runSetup, hooks: plugins.hooks });
  } catch (err) {
    if (err instanceof PipelineError && err.fields) {
      for (const [field, message] of Object.entries(err.fields)) console.error(`${field}: ${message}`);
      process.exit(1);
    }
    throw err;
  }
  console.log(`Root admin ${email} created.`);
  // The postgres driver keeps a connection pool alive, which would otherwise hold the process
  // open indefinitely after a one-shot CLI command finishes.
  process.exit(0);
}
