// @intent Pull the failing stack, resource and message out of CDK/CloudFormation deploy output

export interface DeployFailure {
  stack?: string;
  status: string;
  resourceType: string;
  logicalId: string;
  message: string;
}

// Matches e.g. "XRds | CREATE_FAILED | AWS::RDS::DBInstance | Db (Db5D02A0A9) Resource handler returned message: ..."
// optionally prefixed by a timestamp column ("12:01:01 PM | ").
const FAILURE_LINE =
  /^(?:\d{1,2}:\d{2}:\d{2}\s*[AP]M\s*\|\s*)?(?:([A-Za-z0-9-]+)\s*\|\s*)?(CREATE_FAILED|UPDATE_FAILED|DELETE_FAILED)\s*\|\s*((?:AWS|Custom)::[A-Za-z0-9:]+)\s*\|\s*([A-Za-z0-9_.-]+)(?:\s*\(([^)]*)\))?\s*(.*)$/;

export function parseDeployFailures(output: string): DeployFailure[] {
  const failures: DeployFailure[] = [];
  const seen = new Set<string>();
  for (const raw of output.split(/\r?\n/)) {
    const match = FAILURE_LINE.exec(raw.trim());
    if (!match) continue;
    const [, stack, status, resourceType, logicalId, , message] = match;
    const key = `${stack ?? ''}|${resourceType}|${logicalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    failures.push({ stack, status, resourceType, logicalId, message: message.trim() });
  }
  return failures;
}

/** One-line description used in the matrix table, e.g. "XRds / AWS::RDS::DBInstance / Db: <message>". */
export function describeFailure(failure: DeployFailure): string {
  const where = [failure.stack, failure.resourceType, failure.logicalId].filter(Boolean).join(' / ');
  return failure.message ? `${where}: ${failure.message}` : where;
}

/** Fallback when no resource-level failure line exists: the last line that says something failed. */
export function fallbackFailureMessage(output: string): string {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/failed|error/i.test(lines[i])) return lines[i];
  }
  return lines[lines.length - 1] ?? 'deploy failed with no output';
}

