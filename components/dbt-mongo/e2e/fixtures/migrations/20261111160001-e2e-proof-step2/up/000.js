// @intent FEAT-015 Phase 1 (T-1.6, AC-1.2) -- disposable fixture migration 2 of 3 for the
// live sequencing proof. Never copied into the real db-migrate/migrations/ directory.
var step2 = db.getCollection('e2e_proof_step2');
step2.updateOne({ _id: 'seed' }, { $set: { value: 1 } }, { upsert: true });

