// @intent Any stack construct can register a named, idempotent action here during synth. CDK
// stack properties (like terminationProtection) take effect at deploy time, which can permanently
// lock a stack that never successfully deployed (e.g. a ROLLBACK_COMPLETE stack with protection
// on can never be deleted+recreated by a later `cdk deploy`). Registering a hook instead runs the
// equivalent AWS API call only after that stack's deploy has actually succeeded, in the parent
// apply process (which has AWS credentials; the synth-time child process does not need any).

// @intent enable-{rds,docdb}-deletion-protection share the identical reasoning as
// enable-termination-protection (see the file header), but for the resource's own
// DeletionProtection property instead of the stack's TerminationProtection attribute. Unlike
// TerminationProtection, DeletionProtection IS a CloudFormation-tracked resource property -- the
// synth-time template must therefore never set it true itself (always false/omitted), or the
// NEXT deploy's own UpdateStack call would re-apply "false" moments before this hook re-enables
// it anyway. Each successful apply has a brief unprotected window between those two steps, same
// as the existing termination-protection hook already accepts.
export type PostApplyHookType =
  | 'enable-termination-protection'
  | 'enable-rds-deletion-protection'
  | 'enable-docdb-deletion-protection'
  // Config no longer asks for protection: clear what an earlier apply's enable hook set, or the
  // database can never be deleted through its stack again.
  | 'disable-rds-deletion-protection'
  | 'disable-docdb-deletion-protection';

export interface PostApplyHookEntry {
  stackName: string;
  type: PostApplyHookType;
  description?: string;
  /** For resource-level hooks: the CfnOutput name on `stackName` holding the resource's
   * physical identifier (e.g. DB instance/cluster id), resolved by DescribeStacks at hook-run
   * time since it's only known after the resource has actually been created. */
  resourceIdOutputKey?: string;
}

let registry: PostApplyHookEntry[] = [];

export function registerPostApplyHook(entry: PostApplyHookEntry): void {
  registry.push(entry);
}

export function getRegisteredPostApplyHooks(): PostApplyHookEntry[] {
  return [...registry];
}

export function resetPostApplyHooksForTest(): void {
  registry = [];
}

