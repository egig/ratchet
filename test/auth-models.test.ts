import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { AUTH_GENERATED_FILE, authModelsSource } from '../scripts/gen-auth-models.js';
import { Account, Role, Session, User, Verification } from '../src/auth/models/index.js';

describe('framework-owned auth models (src/auth/models/*.tsp)', () => {
  test('generated.ts is up to date — run `bun scripts/gen-auth-models.ts`', async () => {
    expect(readFileSync(AUTH_GENERATED_FILE, 'utf8')).toBe(await authModelsSource());
  });

  test('declare the tables better-auth and Ratchet rely on', () => {
    expect([User, Role, Session, Account, Verification].map((m) => m.name)).toEqual(['users', 'roles', 'sessions', 'accounts', 'verifications']);
  });

  test('User: operations, sensitive/optional columns', () => {
    expect(Object.keys(User.operations).sort()).toEqual(['create', 'remove', 'setPassword', 'update']);
    expect(User.fields.roleId).toMatchObject({ kind: 'reference', targetModel: 'roles', required: false, indexed: true });
    expect(Session.fields.token).toMatchObject({ unique: true, sensitive: true, maxLength: 255 });
    expect(Account.fields.password).toMatchObject({ kind: 'text', sensitive: true });
  });

  test('Role.permissions is a JSON column checked by its Zod schema, defaulting to no grants', () => {
    const permissions = Role.fields.permissions as { kind: string; default: unknown; schema?: { safeParse(v: unknown): { success: boolean } } };
    expect(permissions).toMatchObject({ kind: 'json', default: {} });
    expect(permissions.schema?.safeParse({ posts: { read: { fields: '*' } } }).success).toBe(true);
    expect(permissions.schema?.safeParse({ posts: { read: { scope: 'mine' } } }).success).toBe(false);
  });
});
