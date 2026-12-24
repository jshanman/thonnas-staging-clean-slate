import { runUserLifecycleConformance } from '@thonnas/contracts/testing';
import type { ConformanceTestApi } from '@thonnas/contracts/testing';
import { stubLifecycleHarness } from './user-soft-delete.test-support';

/**
 * Runs the shared `runUserLifecycleConformance` suite (identity.user.lifecycle) against the labelled implementation
 * `[tm-user, stub collection]`: the real `UsersService` over the in-process users collection.
 *
 * What this proves: the module gives the contract's answers: no personal value left in the record, the id kept with a
 * `deletedAt`, exactly `{ userId, deletedAt }` published once, a repeat delete is a no-op, no event holds a personal value.
 * What this does NOT prove: that MongoDB evaluates the delete pipeline (`$replaceWith`, `$cond`, `$concat`, `$toString`,
 * `$type`, `$eq`, `$filter`, `$objectToArray`, `$arrayToObject`, `$add`, `$$REMOVE`) the way the stub does, nor real
 * concurrency. `user-soft-delete.mongo.spec.ts` (flag TM_USER_MONGO=1) runs the same suite on a real collection under
 * the label `[tm-user, mongo]`.
 */

// Compile-time check: jest's describe/it/expect satisfy the shared suite's minimal runner API.
const api: ConformanceTestApi = { describe, it, expect };

describe('[tm-user, stub collection]', () => {
  runUserLifecycleConformance(api, () => stubLifecycleHarness());
});

