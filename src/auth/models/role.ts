import { z } from 'zod';
import { persist, pipe, validate } from '../../core/index.js';
import { requireValidPermissions } from '../pipeline.js';

// `permissions` is a tree, `resource -> action -> grant` — either key may be `'*'`. `fields` is
// required for a field-shaped action (`read`/`create`/`update`/`'*'`) and forbidden for `remove`
// or a custom operation; `scope` only makes sense on a resource whose model declares
// `api.ownerField`; sibling keys at either level can't mix `'*'` with specific keys — a
// cross-field rule `validateRolePermissions` (ratchet/auth) enforces all of this against the live
// registry at request time, not this schema.
const actionGrantSchema = z.object({
  fields: z.union([z.literal('*'), z.array(z.string())]).optional(),
  scope: z.enum(['own', 'any']).optional(),
});
export const permissionsSchema = z.record(z.string(), z.record(z.string(), actionGrantSchema));

export const create = pipe(validate, requireValidPermissions, persist);
export const update = pipe(validate, requireValidPermissions, persist);
