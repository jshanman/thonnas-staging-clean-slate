/**
 * The decided monetization gates the marketplace sends to the CLI (FEAT-005 US-9): gate states only. The CLI never talks to the decision
 * provider; it keeps what the marketplace decided for the signed-in user and refreshes it when it is older than its window.
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

export const MONETIZATION_FEATURES = ['revenue_share', 'pay_on_install', 'subscribe_on_install', 'pay_on_deploy', 'subscribe_on_deploy'] as const;
export type MonetizationFeature = (typeof MONETIZATION_FEATURES)[number];

/** What the CLI uses with nothing stored (AC-9.3): the Thonnas subscriber path on, the four paid paths off. Same as the server's launch defaults. */
export const BUILT_IN_GATES: Readonly<Record<MonetizationFeature, boolean>> = {
  revenue_share: true,
  pay_on_install: false,
  subscribe_on_install: false,
  pay_on_deploy: false,
  subscribe_on_deploy: false,
};

export const DEFAULT_REFRESH_SECONDS = 300;
export const MIN_REFRESH_SECONDS = 60;
export const MAX_REFRESH_SECONDS = 3600;

export interface GateDecisions {
  decidedAt: string;
  /** The local time the CLI read these from the marketplace; the window is measured from it, so a wrong clock cannot make every run refetch. */
  storedAt?: string;
  refreshAfterSeconds: number;
  source: 'provider' | 'defaults';
  features: Record<MonetizationFeature, boolean>;
}

export const isMonetizationFeature = (value: unknown): value is MonetizationFeature => typeof value === 'string' && (MONETIZATION_FEATURES as readonly string[]).includes(value);

function windowOf(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_REFRESH_SECONDS;
  return Math.min(MAX_REFRESH_SECONDS, Math.max(MIN_REFRESH_SECONDS, Math.round(raw)));
}

// Unknown keys, params, ids and every other field are dropped (AC-9.6); a wrong shape is null
// @intent Parse the decisions payload down to its documented shape
export function parseDecisions(body: unknown): GateDecisions | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { decidedAt?: unknown; refreshAfterSeconds?: unknown; source?: unknown; features?: unknown };
  if (typeof b.decidedAt !== 'string' || Number.isNaN(Date.parse(b.decidedAt))) return null;
  if (!b.features || typeof b.features !== 'object') return null;
  const given = b.features as Record<string, { enabled?: unknown } | undefined>;
  const features = { ...BUILT_IN_GATES };
  for (const key of MONETIZATION_FEATURES) {
    const enabled = given[key]?.enabled;
    if (typeof enabled === 'boolean') features[key] = enabled;
  }
  return { decidedAt: b.decidedAt, refreshAfterSeconds: windowOf(b.refreshAfterSeconds), source: b.source === 'provider' ? 'provider' : 'defaults', features };
}

// The window runs from the local read time (`storedAt`); a copy dated far in the future (an edited file) is stale too
// @intent Say whether a stored decision is older than its window
export function isStale(decisions: GateDecisions, now: number = Date.now()): boolean {
  const age = now - Date.parse(decisions.storedAt ?? decisions.decidedAt);
  const windowMs = decisions.refreshAfterSeconds * 1000;
  return age > windowMs || age < -windowMs;
}

/** The name of the section of `~/.thonnas/params.json` that holds the gate decisions. */
export const GATES_SECTION = 'monetization_gates';

// Anything that is not the stored shape (booleans, not the payload shape) is "nothing stored"
// @intent Read the stored gates section back
export function parseStoredDecisions(value: unknown): GateDecisions | null {
  const v = value as Partial<GateDecisions> | null;
  if (!v || typeof v !== 'object') return null;
  if (typeof v.decidedAt !== 'string' || Number.isNaN(Date.parse(v.decidedAt))) return null;
  if (typeof v.refreshAfterSeconds !== 'number' || !Number.isFinite(v.refreshAfterSeconds)) return null;
  if (v.source !== 'provider' && v.source !== 'defaults') return null;
  const given = v.features as Record<string, unknown> | undefined;
  if (!given || typeof given !== 'object' || !MONETIZATION_FEATURES.every((k) => typeof given[k] === 'boolean')) return null;
  const storedAt = typeof v.storedAt === 'string' && !Number.isNaN(Date.parse(v.storedAt)) ? v.storedAt : undefined;
  return { decidedAt: v.decidedAt, ...(storedAt ? { storedAt } : {}), refreshAfterSeconds: windowOf(v.refreshAfterSeconds), source: v.source, features: Object.fromEntries(MONETIZATION_FEATURES.map((k) => [k, given[k] as boolean])) as GateDecisions['features'] };
}

// The five booleans, the times, the window and the source, nothing else
// @intent Build what goes into the stored gates section
export function toStoredDecisions(d: GateDecisions, storedAt: string = new Date().toISOString()): GateDecisions {
  return { decidedAt: d.decidedAt, storedAt, refreshAfterSeconds: d.refreshAfterSeconds, source: d.source, features: { ...d.features } };
}

