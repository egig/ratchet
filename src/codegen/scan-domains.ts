import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { DomainDefinition } from '../core/domain.js';
import { folderDomainOf } from './domain-path.js';
import type { ExtractedDomain } from './extract-tsp.js';

export interface ScannedDomain {
  filePath: string;
  exportName: string;
  domain: DomainDefinition;
  /** set for the framework's own built-in Domains (src/codegen/builtins.ts) — e.g.
   * `'@egig/ratchet-automation'` for a plugin's Domain. When set, codegen imports the Domain
   * from this package specifier instead of a relative filesystem path, and `assertDomainMatchesFolder`
   * skips it (there's no on-disk folder for a builtin to live under). */
  builtinPackage?: string;
  /** set for a Domain declared with `@domainSettings` in a `.tsp` file (`scanTsp`): the declaration
   * data, which codegen prints into `.ratchet/models.ts`. */
  tsp?: ExtractedDomain;
}

/** `*.domain.ts` (`defineDomain`) files stopped being scanned when Domain Settings moved to TypeSpec
 * (`@domainSettings`): ignoring one silently would drop that Domain's settings page. */
export async function assertNoLegacyDomainFiles(modelsDir: string): Promise<void> {
  const entries = await readdir(modelsDir, { withFileTypes: true, recursive: true });
  const legacy = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.domain.ts'))
    .map((entry) => path.relative(process.cwd(), path.join(entry.parentPath, entry.name)))
    .sort();
  if (legacy.length === 0) return;
  throw new Error(
    `${legacy.length} legacy Domain file${legacy.length === 1 ? '' : 's'} found — \`*.domain.ts\` files are no longer scanned; declare the settings in a \`.tsp\` file with \`@domainSettings\` instead (see docs: Console):\n` +
      legacy.map((file) => `  ${file}`).join('\n'),
  );
}

export function assertNoDuplicateDomainNames(scanned: ScannedDomain[]): void {
  const seen = new Map<string, string>();
  for (const { domain, filePath } of scanned) {
    const existing = seen.get(domain.name);
    if (existing) {
      throw new Error(
        `duplicate Domain declaration for '${domain.name}' declared in both '${existing}' and '${filePath}' — a Domain has at most one \`defineDomain()\` definition.`,
      );
    }
    seen.set(domain.name, filePath);
  }
}

/** ADR 0001: a Model's Domain is inferred from folder structure, and a declared Domain must agree
 * with it — Domain settings for 'auth' declared outside `models/auth/` (or at `modelsDir`'s
 * root) would silently apply to a Domain no model actually belongs to. */
export function assertDomainMatchesFolder(modelsDir: string, scanned: ScannedDomain[]): void {
  for (const { domain, filePath, builtinPackage } of scanned) {
    if (builtinPackage) continue;
    const folderDomain = folderDomainOf(modelsDir, path.dirname(filePath));
    if (folderDomain !== domain.name) {
      const foundIn = folderDomain ? `models/${folderDomain}/` : 'modelsDir root';
      throw new Error(
        `Domain '${domain.name}' (declared in '${filePath}') must live under 'models/${domain.name}/' — found under '${foundIn}' instead.`,
      );
    }
  }
}
