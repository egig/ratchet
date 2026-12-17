import { readFileSync } from 'node:fs';
import ts from 'typescript';

export interface ModuleExports {
  /** names exported as values (types are not runtime exports and are ignored) */
  names: Set<string>;
  /** the file has `export * from '...'` — names that can't be seen from here may still resolve */
  hasStarReExport: boolean;
}

function bindingNames(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) {
    out.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) bindingNames(element.name, out);
  }
}

function isExported(node: ts.Node): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false);
}

/**
 * The value exports of a TypeScript file, found by *parsing* it — never importing it. A model's
 * implementation file imports `@egig/ratchet/core`, drizzle, the app's own code; evaluating that
 * inside the TypeSpec compiler just to check a name exists would be slow and could fail for
 * reasons unrelated to the `.tsp` file. The cost is that this sees syntax, not values: it can tell
 * `export const cancel = ...` exists, not that it is a pipeline function (the generated `ops.d.ts`
 * and `tsc` check that part).
 */
export function readExports(filePath: string): ModuleExports {
  const source = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  let hasStarReExport = false;

  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      if (isExported(statement)) for (const d of statement.declarationList.declarations) bindingNames(d.name, names);
    } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) {
      if (isExported(statement)) {
        const isDefault = ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
        if (isDefault) names.add('default');
        else if (statement.name) names.add(statement.name.text);
      }
    } else if (ts.isExportAssignment(statement)) {
      if (!statement.isExportEquals) names.add('default');
    } else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      const clause = statement.exportClause;
      if (!clause) {
        hasStarReExport = true;
      } else if (ts.isNamespaceExport(clause)) {
        names.add(clause.name.text);
      } else {
        for (const element of clause.elements) if (!element.isTypeOnly) names.add(element.name.text);
      }
    }
  }
  return { names, hasStarReExport };
}
