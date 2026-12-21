/**
 * Journey Schema — types and runtime validation for thonnas-journeys.json
 *
 * A journey is an actor-initiated flow a component/module/lib declares at the lowest level
 * that fully owns it (module-owned journeys never live in a parent component's manifest).
 *
 * @usecase JourneyDeclaration@1.0.0
 * @usecase JourneyStepLinkage@1.0.0
 * @usecase JourneyDomain@1.0.0
 */

import { z } from 'zod';

// @intent Mirror @thonnas/contracts `FEATURE_KEY_RE` (lib/modules/contracts/src/dynamic-params.names.ts) verbatim — the CLI
// does not depend on @thonnas/contracts; groups are non-capturing so the regex can be embedded (FEAT-001 1b L-15)
export const FEATURE_KEY_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
/** Fixed Zod message for feature keys; `thonnas journeys validate` classifies issues carrying it as `feature-key-grammar`. */
export const FEATURE_KEY_GRAMMAR_MESSAGE = 'feature key does not match the feature key grammar';
/** Zod message when a `features[]` entry is neither a key string nor a `{ key, … }` object (e.g. the key is missing). */
export const FEATURE_MEMBER_SHAPE_MESSAGE = 'feature member must be a feature key string or { key, default_enabled?, description? }';

/**
 * One member of a journey's `features[]` (FEAT-001 AC-7.1): a bare feature key, or an object carrying the key with an
 * optional `default_enabled` (the registry default when the provider is unreachable; `false` when never given for a key)
 * and `description`. A key may appear on any number of journeys and is the same feature everywhere (AC-7.2); the
 * object form is needed on at most one of them. Distinct from `feature_ref`, which is a `FEAT-{n}` requirements id.
 */
export type JourneyFeatureMember = string | { key: string; default_enabled?: boolean; description?: string };

// @intent Reject member objects with unknown fields (e.g. `defaultEnabled`) instead of silently stripping them
export const journeyFeatureMemberSchema = z.union([
  z.string().regex(FEATURE_KEY_RE, { message: FEATURE_KEY_GRAMMAR_MESSAGE }),
  z
    .object({
      key: z.string().regex(FEATURE_KEY_RE, { message: FEATURE_KEY_GRAMMAR_MESSAGE }),
      default_enabled: z.boolean().optional(),
      description: z.string().optional(),
    })
    .strict(),
], {
  // @intent A member matching neither form (missing `key`, wrong types) reads as a shape error, not Zod's bare "Invalid input"
  errorMap: (issue, ctx) => (issue.code === 'invalid_union' ? { message: FEATURE_MEMBER_SHAPE_MESSAGE } : { message: ctx.defaultError }),
});

// @intent Give both member forms one shape so validators and the registry loader treat them identically
export function normalizeFeatureMember(member: JourneyFeatureMember): {
  key: string;
  default_enabled?: boolean;
  description?: string;
} {
  return typeof member === 'string' ? { key: member } : { key: member.key, default_enabled: member.default_enabled, description: member.description };
}

// @intent Mirror thonnas-marketplace's PackageJourney entity enum values exactly (FEAT-004)
export const JOURNEY_ACTOR_TYPES = ['person', 'external-system', 'schedule', 'other'] as const;
// @intent 'lib' added (Phase 6, AC-14.1) — an installed library (e.g. an SDK) can declare its
// own journeys too, with the actor being the developer/consumer integrating it, not an end user
export const JOURNEY_SCOPES = ['module', 'component', 'project', 'lib'] as const;
export const JOURNEY_STATUSES = ['active', 'draft', 'deprecated'] as const;

export type JourneyActorType = (typeof JOURNEY_ACTOR_TYPES)[number];
export type JourneyScope = (typeof JOURNEY_SCOPES)[number];
export type JourneyStatus = (typeof JOURNEY_STATUSES)[number];

export interface JourneyActor {
  type: JourneyActorType;
  role?: string;
}

export interface JourneyStep {
  id: string;
  description: string;
  /** Feature key gating this step (FEAT-001 AC-11.1/AC-11.4): the step exists only when that feature is enabled in the
   * step's scope. Must be listed in the owning journey's `features[]`. */
  feature?: string;
  /** Bare architecture-thonnas UseCase Names this step exercises (FEAT-015 AC-1.1) — matched against `@usecase`
   * annotations exactly like journey-level `use_case_ids`. Must be a subset of the journey's `use_case_ids`
   * (finding `step-use-case-not-in-journey`). Optional; an empty list means "no linkage declared". */
  use_case_ids?: string[];
}

export interface Journey {
  id: string;
  actor: JourneyActor;
  /** The lowest level that fully owns this journey. 'lib' (Phase 6) is for an installed
   * library's own journeys, where the actor is typically the developer/consumer integrating it
   * rather than an end user. */
  scope: JourneyScope;
  /** `FEAT-{n}` requirements reference — a documentation link, not a runtime feature key (see `features`). */
  feature_ref?: string;
  steps?: JourneyStep[];
  /** Runtime features this journey belongs to (FEAT-001 AC-7.1/AC-11.1). The journey is dark when any listed feature's
   * global gate is off (AC-11.4). Additive and optional; carries no allocation, weighting or experiment-status field
   * (AC-11.3). */
  features?: JourneyFeatureMember[];
  /** Real architecture-thonnas UseCase Names this journey is composed of — the same Names
   * carried by `@usecase {Name}@{version} [{uuid}]` traceability annotations in the owned
   * code (see architecture-essentials.md). Matched by bare Name only; version/uuid are not
   * part of the reference, so a journey doesn't churn every time a UseCase bumps version.
   * Also mirrors thonnas-marketplace's PackageJourney entity field of the same name (FEAT-004),
   * which marketplace search matches a query's `useCaseIds` against. A single declaration can
   * carry more than one `@usecase` tag (Phase 7, AC-17.2) — any future telemetry contract built
   * on top of this field must emit `usecase_names`/`journey_ids` as arrays, never singular
   * fields, for the same reason (AC-17.3). */
  use_case_ids: string[];
  owned_paths: string[];
  impacts?: string[];
  downstream_of?: string[];
  /** Ids of journeys this one is a declared alternate/variant of (Phase 7, AC-17.1) — purely
   * descriptive, same graph-edge style as `impacts`/`downstream_of`. No allocation, weighting,
   * or experiment-status fields; A/B assignment logic is explicitly out of scope here. */
  variant_of?: string[];
  status: JourneyStatus;
}

/** Business-domain slug for a UseCase (FEAT-015 US-5): kebab-case, e.g. `user-management`, `ecommerce`. */
export const DOMAIN_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const DOMAIN_GRAMMAR_MESSAGE = 'domain must be a kebab-case slug (e.g. user-management)';

/** `use_cases` map entry: the business domain a UseCase (by bare Name) belongs to. */
export interface UseCaseDeclaration {
  domain: string;
}

export interface JourneysFile {
  journeys: Journey[];
  /** UseCase Name -> declaration; a UseCase belongs to at most one domain (FEAT-015 OQ-1). */
  use_cases?: Record<string, UseCaseDeclaration>;
  /** Optional allow-list of domain slugs; legal only in the project-scope file (checked by JourneyValidator). */
  domains?: string[];
}

const journeyActorSchema = z.object({
  type: z.enum(JOURNEY_ACTOR_TYPES),
  role: z.string().optional(),
});

export const journeyStepSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  feature: z.string().regex(FEATURE_KEY_RE, { message: FEATURE_KEY_GRAMMAR_MESSAGE }).optional(),
  // @intent FEAT-015 AC-1.1 — optional per-step UseCase linkage; absent/empty leaves existing files unchanged
  use_case_ids: z.array(z.string().min(1)).optional(),
});

// @intent A journey needs feature_ref OR inline steps to describe its flow, not neither
export const journeySchema = z
  .object({
    id: z.string().min(1),
    actor: journeyActorSchema,
    scope: z.enum(JOURNEY_SCOPES),
    feature_ref: z.string().optional(),
    steps: z.array(journeyStepSchema).optional(),
    features: z.array(journeyFeatureMemberSchema).optional(),
    use_case_ids: z.array(z.string()),
    owned_paths: z.array(z.string().min(1)).min(1, 'owned_paths is mandatory and must be non-empty'),
    impacts: z.array(z.string()).optional(),
    downstream_of: z.array(z.string()).optional(),
    variant_of: z.array(z.string()).optional(),
    status: z.enum(JOURNEY_STATUSES),
  })
  .refine((journey) => Boolean(journey.feature_ref) || Boolean(journey.steps?.length), {
    message: 'journey must declare either feature_ref or inline steps',
    path: ['feature_ref'],
  });

// @intent FEAT-015 US-5 — domain is a property of the UseCase; file object stays non-strict so older CLIs strip it
export const useCaseDeclarationSchema = z.object({ domain: z.string().regex(DOMAIN_RE, { message: DOMAIN_GRAMMAR_MESSAGE }) });

export const journeysFileSchema = z.object({
  journeys: z.array(journeySchema),
  use_cases: z.record(z.string().min(1), useCaseDeclarationSchema).optional(),
  domains: z.array(z.string().regex(DOMAIN_RE, { message: DOMAIN_GRAMMAR_MESSAGE })).optional(),
});

export interface JourneySchemaIssue {
  path: string;
  message: string;
}

export interface JourneySchemaParseResult {
  valid: boolean;
  journeys: Journey[];
  issues: JourneySchemaIssue[];
  /** File-level `use_cases` map (FEAT-015); empty when absent or when the file is invalid. */
  useCases: Record<string, UseCaseDeclaration>;
  /** File-level `domains` allow-list (FEAT-015); undefined when absent. */
  domains?: string[];
}

// @intent Parse and validate a thonnas-journeys.json file's raw contents against the schema
export function parseJourneysFile(raw: unknown): JourneySchemaParseResult {
  const result = journeysFileSchema.safeParse(raw);
  if (result.success) {
    return {
      valid: true,
      journeys: result.data.journeys as Journey[],
      issues: [],
      useCases: result.data.use_cases ?? {},
      domains: result.data.domains,
    };
  }
  const issues: JourneySchemaIssue[] = result.error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
  return { valid: false, journeys: [], issues, useCases: {} };
}

