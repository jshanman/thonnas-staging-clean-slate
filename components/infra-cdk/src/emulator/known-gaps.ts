// @intent The single list of emulator gaps that make an infra-cdk stack fail locally for a known reason (US-6, US-9).
// A family that fails on a listed gap is an "expected failure", not a regression; a listed family that now passes is a regression
// ("expected failure now passes") so the entry is removed deliberately. The Phase 2 runner's notAttemptedReason in families.ts
// only decides what the low-level matrix attempts by default; known-gaps.test.ts keeps the two consistent.
import fs from 'node:fs';
import { listFamilies } from './families';

export interface KnownGap {
  /** Matrix family the gap makes fail; omitted for a limitation no family exercises (it is listed in the report, never classified). */
  family?: string;
  /** CloudFormation resource type of the failing resource, for example AWS::EC2::Instance. The failure must name this type to count as this gap. */
  resourceType: string;
  /** What the emulator does wrong, in one sentence. */
  reason: string;
  /** Emulator version the gap was last confirmed on. */
  observedIn: string;
  /** Link to the upstream issue once one is filed (US-11); empty until then. */
  upstreamIssue?: string;
}

/** The gaps confirmed so far. Rebuilt from the Phase 5 re-check on each emulator version (see docs/emulator-fidelity/). */
export const KNOWN_GAPS: KnownGap[] = [
  {
    family: 'ecs-alb-dns',
    resourceType: 'AWS::Route53::RecordSet',
    reason: 'Route 53 rejects the alias record CDK writes for the ALB: the alias target arrives with evaluateTargetHealth null ("Value null at changeBatch...aliasTarget.evaluateTargetHealth"). The ALB itself now reports its canonical hosted zone id.',
    observedIn: '1.0.338',
  },
  {
    family: 'website',
    resourceType: 'AWS::Route53::RecordSet',
    reason: 'Route 53 rejects the alias record CDK writes for the CloudFront distribution: the alias target arrives with evaluateTargetHealth null.',
    observedIn: '1.0.338',
  },
  {
    family: 'compose-host',
    resourceType: 'AWS::EC2::Instance',
    reason: 'The emulator does not apply the BlockDeviceMappings property of AWS::EC2::Instance and fails the create ("does not apply the BlockDeviceMappings property"), which the compose host always sets.',
    observedIn: '1.0.338',
  },
  {
    resourceType: 'AWS::CertificateManager::Certificate',
    reason: 'DNS-validated certificates end in status FAILED (for .local names too) instead of being issued or staying pending, so a stack that requests one cannot complete; imported certificates are issued at once, which is what the matrix uses.',
    observedIn: '1.0.338',
  },
];

const isGap = (value: unknown): value is KnownGap => {
  const v = value as Partial<KnownGap> | null;
  return !!v && typeof v.resourceType === 'string' && v.resourceType !== '' && typeof v.reason === 'string' && v.reason !== '' && typeof v.observedIn === 'string' && v.observedIn !== '';
};

/** @intent The built-in list, or a replacement read from a JSON file (the validate command's --known-gaps, used to prove regressions are caught) */
export function loadKnownGaps(file?: string): KnownGap[] {
  if (!file) return KNOWN_GAPS.slice();
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed) || !parsed.every(isGap)) {
    throw new Error(`${file} must be a JSON array of known gaps with resourceType, reason and observedIn.`);
  }
  return parsed;
}

export const gapsForFamily = (gaps: KnownGap[], family: string): KnownGap[] => gaps.filter((gap) => gap.family === family);

/** Problems that make the registry and the family list disagree; empty when consistent. */
export function registryProblems(gaps: KnownGap[] = KNOWN_GAPS): string[] {
  const problems: string[] = [];
  const families = listFamilies();
  const names = new Set(families.map((f) => f.name as string));
  for (const gap of gaps) {
    if (gap.family !== undefined && !names.has(gap.family)) problems.push(`known gap names the unknown family "${gap.family}"`);
  }
  for (const family of families) {
    if (!family.attemptedByDefault && gapsForFamily(gaps, family.name).length === 0) {
      problems.push(`family "${family.name}" is not attempted by default but has no known-gap entry`);
    }
  }
  return problems;
}

