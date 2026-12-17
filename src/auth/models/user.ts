import { persist, pipe, validate } from '../../core/index.js';
import { runUserCreatedHooks } from '../../core/pipeline.js';

export { setPassword } from '../pipeline.js';

// Post-commit `runUserCreatedHooks`: a plugin's hook failing can't roll back the user itself.
export const create = pipe(validate, persist, runUserCreatedHooks);
