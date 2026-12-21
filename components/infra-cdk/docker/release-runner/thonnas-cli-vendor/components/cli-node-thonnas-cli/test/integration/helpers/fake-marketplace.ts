/**
 * A real local HTTP server that plays the marketplace for the paid-install integration tests.
 * It serves, from the two shared contract fixtures:
 *   - the purchase-plan endpoint (`purchase-plan.contract.json`): many lines, lineStatus
 *     pay / licensed / free, totalMinor, supersededPlanId, over_budget, errors;
 *   - the registry (`/registry/...`): packument, version metadata with the additive
 *     `thonnas.dependencies` block, and REAL tarballs, gated with the refusals of
 *     `registry-refusal.contract.json` (402 / 401 / 404 / 503);
 *   - package detail (`/api/v1/marketplace/packages/...`) carrying `monetization.type`.
 * "Was a paid tarball downloaded" is measured on the wire (`hits`).
 */

import * as fs from 'fs-extra';
import * as http from 'http';
import { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';
import * as tar from 'tar';
import planContract from '../../fixtures/contracts/purchase-plan.contract.json';
import refusalContract from '../../fixtures/contracts/registry-refusal.contract.json';
import deployContract from '../../fixtures/contracts/deploy-authorization.contract.json';
import heartbeatContract from '../../fixtures/contracts/heartbeat.contract.json';

// 'subscription' is an unknown pricing model the CLI does not order; 'subscription_install' is the recurring package (phase 3b).
export type FakeMonetization = 'free' | 'revenue_share' | 'one_time_install' | 'subscription' | 'subscription_install' | 'one_time_deploy' | 'subscription_deploy';

/** How the fake answers a deploy authorization (phase 4b). */
export type DeployMode = 'feature_unavailable' | 'allow' | 'pending' | 'confirming_then_allow' | 'confirming_forever' | 'over_budget' | 'purchases_unavailable' | 'bad_gateway' | 'down' | 'subscription_required' | 'plan_unavailable';

/** How the fake answers a deployment post (FEAT-010 phase 2): recorded, an outage, a request that never gets an answer, a server error or a malformed answer. */
export type DeploymentMode = 'ok' | 'down' | 'slow' | 'error' | 'malformed';

/** How the fake answers a deploy heartbeat (phase 5b): the contract's production answer, its other-environment answer, a failure or an outage. */
export type HeartbeatMode = 'ending' | 'recorded' | 'bad_request' | 'too_many' | 'down' | 'error';

export interface FakePackage {
  type: FakeMonetization;
  /** Locked price in minor units (paid packages). */
  priceMinor?: number;
  currency?: string;
  /** The `thonnas.dependencies` block of the version metadata; null omits the block (no dependencies). */
  blockDeps?: Record<string, string> | null;
  /** The dependencies in the manifest inside the tarball (can differ from the block). */
  manifestDeps?: Record<string, string>;
  /** Already licensed for the project. */
  licensed?: boolean;
  /** subscription_install: the intervals the author offers (default both); the yearly price is ten monthly prices. */
  intervals?: Array<'month' | 'year'>;
  /** subscription_install: the subscription ended, so the registry gate answers subscription_lapsed. */
  lapsed?: boolean;
}

export interface Hit {
  method: string;
  url: string;
  auth?: string;
  project?: string;
  body?: any;
}

export type GateMode = 'normal' | 'payment_pending' | 'payment_confirming' | 'unavailable' | 'unauthenticated' | 'project_not_found';

/** How the fake marketplace answers a plan when the user has a saved card and authorization (Phase 2c). */
export type AutoChargeMode =
  | 'off'
  | 'charged'
  | 'charged_never_paid'
  | 'attempting'
  | 'unknown'
  | 'declined'
  | 'authentication_required'
  | 'failed'
  | 'over_budget'
  | 'no_authorization';

export const RECEIPT_URL = 'https://pay.stripe.com/receipts/example';
export const GOOD_TOKEN = 'good-token';
export const PROJECT_ID = 'f'.repeat(24);
export const OVER = { budgetMinor: 5000, currency: 'USD', committedMinor: 4500, remainingMinor: 500, requestedMinor: 1200 };
export const created = planContract.create.responses.created.body;

export type FakeFeature = 'revenue_share' | 'pay_on_install' | 'subscribe_on_install' | 'pay_on_deploy' | 'subscribe_on_deploy';
const ALL_ON: Record<FakeFeature, boolean> = { revenue_share: true, pay_on_install: true, subscribe_on_install: true, pay_on_deploy: true, subscribe_on_deploy: true };

// @intent The feature that gates a fake package type (the same mapping the marketplace uses); free has none
function featureOf(type: string | undefined): FakeFeature | undefined {
  switch (type) {
    case 'one_time_install':
      return 'pay_on_install';
    case 'subscription':
    case 'subscription_install':
      return 'subscribe_on_install';
    case 'one_time_deploy':
      return 'pay_on_deploy';
    case 'subscription_deploy':
      return 'subscribe_on_deploy';
    case 'revenue_share':
      return 'revenue_share';
    default:
      return undefined;
  }
}

export class FakeMarketplace {
  readonly hits: Hit[] = [];
  /** What the marketplace ENFORCES per feature (all on by default, so older tests keep their meaning); a gated-off feature answers 403 feature_unavailable. */
  gates: Record<FakeFeature, boolean> = { ...ALL_ON };
  /** What the PACKAGE DETAIL says (`purchasable`); null follows `gates`. Set it apart from `gates` to simulate a detail answered from a cache: only the server refusal then catches the CLI. The decisions route always follows `gates`. */
  decided: Record<FakeFeature, boolean> | null = null;
  decisionsMode: 'ok' | 'error' = 'ok';
  refreshAfterSeconds = 300;
  readonly packages = new Map<string, FakePackage>();
  /** Packages whose payment is complete: their tarball is served. */
  readonly paid = new Set<string>();
  apiDown = false;
  overBudget = false;
  gateMode: GateMode = 'normal';
  /** The registry gate refuses a paid tarball even when the plan said licensed (a race). */
  refuseLicensed = false;
  /** Forces the status of the version-metadata route (e.g. 503). */
  metadataStatus: number | null = null;
  planMode: 'normal' | 'purchases_unavailable' | 'checkout_unavailable' | 'mixed_currencies' | 'plan_down' = 'normal';
  /** Automatic charge behaviour of the plan call; the plan turns paid after `getsBeforePaid` status reads. */
  autoCharge: AutoChargeMode = 'off';
  getsBeforePaid = 1;
  /** Deploy authorization behaviour; `confirming_then_allow` answers confirming `deployConfirmingAsks` times first. */
  deployMode: DeployMode = 'allow';
  deployConfirmingAsks = 2;
  /** Heartbeat behaviour (phase 5b). */
  heartbeatMode: HeartbeatMode = 'ending';
  /** Deployment post behaviour (FEAT-010 phase 2). */
  deploymentMode: DeploymentMode = 'ok';
  private deployAsked = 0;
  private polls = 0;
  private autoNames: string[] = [];
  url = '';
  private server!: http.Server;
  private lastPlan: { id: string; names: string[] } | null = null;
  private planCounter = 0;
  private readonly tarballs = new Map<string, Buffer>();

  add(name: string, pkg: FakePackage): void {
    this.packages.set(name, { priceMinor: 1200, currency: 'USD', blockDeps: null, manifestDeps: {}, ...pkg });
    this.tarballs.clear();
  }

  reset(): void {
    this.hits.length = 0;
    this.gates = { ...ALL_ON };
    this.decided = null;
    this.decisionsMode = 'ok';
    this.refreshAfterSeconds = 300;
    this.packages.clear();
    this.paid.clear();
    this.tarballs.clear();
    this.apiDown = false;
    this.overBudget = false;
    this.gateMode = 'normal';
    this.refuseLicensed = false;
    this.metadataStatus = null;
    this.planMode = 'normal';
    this.lastPlan = null;
    this.planCounter = 0;
    this.autoCharge = 'off';
    this.getsBeforePaid = 1;
    this.deployMode = 'allow';
    this.deployConfirmingAsks = 2;
    this.heartbeatMode = 'ending';
    this.deploymentMode = 'ok';
    this.deployAsked = 0;
    this.polls = 0;
    this.autoNames = [];
  }

  /** The reads of the decisions route the CLI made. */
  decisionsGets(): Hit[] {
    return this.hits.filter((h) => h.method === 'GET' && h.url.startsWith('/api/v1/dynamic-params/decisions'));
  }

  /** The payload of the decisions route, as the marketplace sends it (gate states only). */
  decisionsPayload(): Record<string, unknown> {
    const said = this.gates;
    return {
      decidedAt: new Date().toISOString(),
      refreshAfterSeconds: this.refreshAfterSeconds,
      source: 'provider',
      features: Object.fromEntries((Object.keys(ALL_ON) as FakeFeature[]).map((f) => [f, { enabled: said[f] }])),
    };
  }

  private said(feature: FakeFeature): boolean {
    return (this.decided ?? this.gates)[feature];
  }

  planGets(): Hit[] {
    return this.hits.filter((h) => h.method === 'GET' && h.url.includes('/purchase-plans/'));
  }

  tarballHits(name?: string): Hit[] {
    return this.hits.filter((h) => h.url.includes('/-/') && (!name || h.url.includes(`/${name}/`)));
  }

  /** The deploy-authorization requests the CLI made. */
  deployPosts(): Hit[] {
    return this.hits.filter((h) => h.method === 'POST' && h.url.endsWith('/deploy-authorizations'));
  }

  /** The deployment posts the CLI made (FEAT-010 phase 2). */
  deploymentPosts(): Hit[] {
    return this.hits.filter((h) => h.method === 'POST' && h.url.endsWith('/deployments'));
  }

  /** The heartbeat requests the CLI made (phase 5b). */
  heartbeatPosts(): Hit[] {
    return this.hits.filter((h) => h.method === 'POST' && h.url.endsWith('/heartbeats'));
  }

  /** The calls the fake infra provider made when the CLI ran it (marks the provider work in the order of `hits`). */
  providerHits(): Hit[] {
    return this.hits.filter((h) => h.url.startsWith('/__provider'));
  }

  planPosts(): Hit[] {
    return this.hits.filter((h) => h.method === 'POST' && h.url.includes('/purchase-plans'));
  }

  planLines(index: number): string[] {
    return this.planPosts()[index].body.lines.map((l: { packageId: string }) => l.packageId.replace('@vendor/', ''));
  }

  async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        void this.handle(req, res, Buffer.concat(chunks).toString());
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    (this.server as http.Server & { closeAllConnections?: () => void }).closeAllConnections?.();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private async tarballFor(name: string): Promise<Buffer> {
    const cached = this.tarballs.get(name);
    if (cached) return cached;
    const pkg = this.packages.get(name)!;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fake-tgz-'));
    try {
      const root = path.join(dir, 'package');
      await fs.ensureDir(path.join(root, 'patches'));
      await fs.writeJson(path.join(root, 'thonnas-package.json'), {
        name: `@vendor/${name}`,
        version: '1.0.0',
        dependencies: pkg.manifestDeps ?? {},
        thonnas: { package_type: 'component', key: name },
      });
      await fs.writeJson(path.join(root, 'patches', 'manifest.json'), {
        version: '1.0',
        package: `@vendor/${name}`,
        package_version: '1.0.0',
        patches: [],
      });
      await fs.writeFile(path.join(root, 'patches', 'intent.md'), '# intent\n');
      const file = path.join(dir, 'out.tgz');
      await tar.create({ gzip: true, file, cwd: dir }, ['package']);
      const buf = await fs.readFile(file);
      this.tarballs.set(name, buf);
      return buf;
    } finally {
      await fs.remove(dir);
    }
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse, raw: string): Promise<void> {
    const url = req.url ?? '';
    const hit: Hit = {
      method: req.method ?? '',
      url,
      auth: req.headers.authorization,
      project: req.headers['x-thonnas-project'] as string | undefined,
      body: raw ? JSON.parse(raw) : undefined,
    };
    this.hits.push(hit);
    const send = (status: number, payload: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    // The real service adds timestamp, path and method to error details: the client must ignore them.
    const refuse = (code: keyof typeof refusalContract.refusals, details: Record<string, unknown>) => {
      const spec = refusalContract.refusals[code];
      send(spec.status, { error: { code, message: `${code} (fake)`, details: { ...details, timestamp: 'now', path: url, method: req.method } } });
    };

    const reg = url.match(/^\/registry\/vendor\/([^/]+)(?:\/(-\/[^/]+|[^/]+))?$/);
    if (reg) {
      const name = reg[1];
      const pkg = this.packages.get(name);
      if (!pkg) return send(404, { error: 'not found' });
      const dist = { tarball: `${this.url}/registry/vendor/${name}/-/${name}-1.0.0.tgz`, shasum: 'x', size: 1 };
      const meta = { name: `@vendor/${name}`, version: '1.0.0', dist };
      if (reg[2]?.startsWith('-/')) return this.serveTarball(name, pkg, res, refuse);
      if (reg[2]) {
        if (this.metadataStatus) return send(this.metadataStatus, { error: { code: 'gate_unavailable' } });
        const block = pkg.blockDeps && Object.keys(pkg.blockDeps).length > 0 ? { dependencies: pkg.blockDeps } : {};
        return send(200, { ...meta, thonnas: { ...block } });
      }
      return send(200, { name: `@vendor/${name}`, 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': meta } });
    }

    if (url.startsWith('/__provider')) return send(200, { ok: true });

    // marketplace API; an outage kills the connection
    if (url.startsWith('/api/v1/') && this.apiDown) {
      req.socket.destroy();
      return;
    }

    // A project that is not cached is looked up by name before a gate runs; here that lookup always fails, so tests that need a project cache one
    if (req.method === 'POST' && url.startsWith('/api/v1/project-links')) {
      return send(500, { error: { code: 'internal' } });
    }
    if (req.method === 'GET' && url.startsWith('/api/v1/dynamic-params/decisions')) {
      return this.decisionsMode === 'error' ? send(500, { error: { code: 'internal' } }) : send(200, this.decisionsPayload());
    }

    const detail = url.match(/^\/api\/v1\/marketplace\/packages\/vendor\/([^/]+)\//);
    if (detail) {
      const pkg = this.packages.get(detail[1]);
      const feature = featureOf(pkg?.type);
      const availability = feature && !this.said(feature) ? { purchasable: false, unavailableFeature: feature } : {};
      const subscriptionPrice =
        pkg?.type === 'subscription_deploy'
          ? { currency: pkg.currency ?? 'USD', monthlyAmountMinorUnits: pkg.priceMinor ?? 500, yearlyAmountMinorUnits: (pkg.priceMinor ?? 500) * 10 }
          : undefined;
      return send(200, pkg ? { scope: 'vendor', monetization: { type: pkg.type, ...(subscriptionPrice ? { subscriptionPrice } : {}), ...availability } } : { scope: 'vendor' });
    }

    if (req.method === 'POST' && url === planContract.create.path.replace(':projectId', PROJECT_ID)) {
      if (this.planMode === 'plan_down') {
        req.socket.destroy();
        return;
      }
      return this.handlePlan(hit, send);
    }
    if (req.method === 'POST' && /^\/api\/v1\/projects\/[^/]+\/deploy-authorizations$/.test(url)) return this.handleDeploy(hit, req, send);
    if (req.method === 'POST' && /^\/api\/v1\/projects\/[^/]+\/heartbeats$/.test(url)) return this.handleHeartbeat(hit, req, send);
    if (req.method === 'POST' && /^\/api\/v1\/projects\/[^/]+\/deployments$/.test(url)) return this.handleDeployment(hit, req, send);
    const poll = url.match(/^\/api\/v1\/projects\/[^/]+\/purchase-plans\/([^/]+)$/);
    if (req.method === 'GET' && poll) return this.handlePlanRead(poll[1], hit, send);
    return send(404, {});
  }

  // @intent The one refusal of a gated-off feature, in the shape the marketplace sends it (details also carry timestamp, path and method)
  private sendFeatureUnavailable(send: (status: number, payload: unknown) => void, feature: FakeFeature, packageId: string): void {
    send(403, { error: { code: 'feature_unavailable', message: `${packageId}: This path is not available right now. (fake)`, details: { feature, packageId, timestamp: 'now', path: '/x', method: 'POST' } } });
  }

  // @intent The deployment post (FEAT-010 phase 2), answered from the shared contract fixture or as an outage
  private handleDeployment(hit: Hit, req: http.IncomingMessage, send: (status: number, payload: unknown) => void): void {
    if (hit.auth !== `Bearer ${GOOD_TOKEN}`) return send(401, { message: 'Unauthorized' });
    switch (this.deploymentMode) {
      case 'down':
        req.socket.destroy();
        return;
      case 'slow':
        return; // never answers: the CLI must give up by itself
      case 'error':
        return send(500, { error: { code: 'internal', message: 'boom' } });
      case 'malformed':
        return send(200, { hello: 'world' });
      default:
        return send(201, { deploymentId: String(hit.body?.deploymentId ?? ''), status: 'current', created: true, env: String(hit.body?.env ?? 'production') });
    }
  }

  // @intent The deploy heartbeat, answered from the shared contract fixture
  private handleHeartbeat(hit: Hit, req: http.IncomingMessage, send: (status: number, payload: unknown) => void): void {
    if (hit.auth !== `Bearer ${GOOD_TOKEN}`) return send(401, { message: 'Unauthorized' });
    const R = heartbeatContract.responses;
    const J = heartbeatContract.rejections;
    switch (this.heartbeatMode) {
      case 'down':
        req.socket.destroy();
        return;
      case 'error':
        return send(500, { error: { code: 'internal', message: 'boom' } });
      case 'bad_request':
        return send(J.emptyProductionManifest.status, { error: { code: J.emptyProductionManifest.code, message: 'refused' } });
      case 'too_many':
        return send(J.tooManyPackages.status, { error: { code: J.tooManyPackages.code, message: 'too many' } });
      default: {
        const env = String(hit.body?.env ?? '').toLowerCase();
        if (env !== 'production') return send(200, R.otherEnvironment.body);
        return send(200, this.heartbeatMode === 'recorded' ? { ...R.production.body, results: [] } : R.production.body);
      }
    }
  }

  // @intent The production-deploy authorization, answered from the shared contract fixture
  private handleDeploy(hit: Hit, req: http.IncomingMessage, send: (status: number, payload: unknown) => void): void {
    if (hit.auth !== `Bearer ${GOOD_TOKEN}`) return send(401, { message: 'Unauthorized' });
    const R = deployContract.responses;
    const fail = (spec: { status: number; body: unknown }) => send(spec.status, { success: false, error: spec.body });
    this.deployAsked += 1;
    const env = String(hit.body?.env ?? '').toLowerCase();
    const production = env === 'production' || env === 'prod';
    if (!production) return send(200, R.allowOtherEnvironment.body);
    switch (this.deployMode) {
      case 'down':
        req.socket.destroy();
        return;
      case 'feature_unavailable':
        return send(403, { error: { code: 'feature_unavailable', message: 'Paying for a package at the first production deploy is not available right now. (fake)', details: { feature: 'pay_on_deploy' } } });
      case 'bad_gateway':
        return fail(R.checkoutUnavailable);
      case 'pending':
        return fail(R.paymentPending);
      case 'purchases_unavailable':
        return fail(R.purchasesUnavailable);
      case 'subscription_required':
        return fail(R.subscriptionRequired);
      case 'plan_unavailable':
        return fail(R.planUnavailable);
      case 'over_budget':
        return hit.body?.confirmOverBudget === true ? send(200, R.allowProduction.body) : fail(R.overBudget);
      case 'confirming_forever':
        return fail(R.paymentConfirming);
      case 'confirming_then_allow':
        return this.deployAsked <= this.deployConfirmingAsks ? fail(R.paymentConfirming) : send(200, R.allowProduction.body);
      default:
        return send(200, R.allowProduction.body);
    }
  }

  // @intent Status read while the CLI waits for an automatic charge: paid after `getsBeforePaid` reads unless the charge never settles
  private handlePlanRead(planId: string, hit: Hit, send: (status: number, payload: unknown) => void): void {
    if (hit.auth !== `Bearer ${GOOD_TOKEN}`) return send(401, { message: 'Unauthorized' });
    this.polls += 1;
    const settles = this.autoCharge === 'charged' || this.autoCharge === 'attempting' || this.autoCharge === 'unknown';
    if (settles && this.polls >= this.getsBeforePaid) {
      for (const n of this.autoNames) this.paid.add(n);
      return send(200, { ...created, planId, status: 'paid', checkoutUrl: null, autoCharge: { status: 'charged', receiptUrl: RECEIPT_URL } });
    }
    return send(200, { ...created, planId, status: 'confirming', checkoutUrl: null, autoCharge: this.autoChargeBlock() });
  }

  private autoChargeBlock(): Record<string, unknown> | undefined {
    switch (this.autoCharge) {
      case 'charged':
      case 'charged_never_paid':
        return { status: 'charged', receiptUrl: RECEIPT_URL };
      case 'attempting':
        return { status: 'attempting' };
      case 'unknown':
        return { status: 'failed', reason: 'unknown_result' };
      case 'declined':
        return { status: 'declined', declineCode: 'generic_decline' };
      case 'authentication_required':
        return { status: 'authentication_required' };
      case 'failed':
        return { status: 'failed' };
      case 'over_budget':
        return { status: 'not_attempted', reason: 'over_budget' };
      case 'no_authorization':
        return { status: 'not_attempted', reason: 'no_authorization' };
      default:
        return undefined;
    }
  }

  private serveTarball(
    name: string,
    pkg: FakePackage,
    res: http.ServerResponse,
    refuse: (code: keyof typeof refusalContract.refusals, details: Record<string, unknown>) => void,
  ): void {
    const packageId = `@vendor/${name}`;
    const figures = { packageId, amountMinor: pkg.priceMinor, currency: pkg.currency };
    const gated = featureOf(pkg.type);
    if (gated && !this.gates[gated]) {
      return this.sendFeatureUnavailable(
        (status, payload) => {
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(payload));
        },
        gated,
        packageId,
      );
    }
    if (pkg.type === 'subscription_install' && pkg.lapsed) return refuse('subscription_lapsed', figures);
    if ((pkg.type === 'one_time_install' || pkg.type === 'subscription_install') && (this.refuseLicensed || (!this.paid.has(name) && !pkg.licensed))) {
      switch (this.gateMode) {
        case 'unavailable':
          return refuse('gate_unavailable', {});
        case 'unauthenticated':
          return refuse('authentication_required', { packageId });
        case 'project_not_found':
          return refuse('project_not_found', { packageId });
        case 'payment_pending':
          return refuse('payment_pending', { ...figures, planId: created.planId, checkoutUrl: created.checkoutUrl });
        case 'payment_confirming':
          return refuse('payment_confirming', { ...figures, planId: created.planId });
        default:
          return refuse('license_required', figures);
      }
    }
    void this.tarballFor(name).then((buf) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(buf);
    });
  }

  private handlePlan(hit: Hit, send: (status: number, payload: unknown) => void): void {
    if (hit.auth !== `Bearer ${GOOD_TOKEN}`) return send(401, { message: 'Unauthorized' });
    const r = planContract.create.responses;
    if (this.planMode === 'purchases_unavailable') return send(r.unavailable.status, { error: { code: r.unavailable.code, message: 'off' } });
    if (this.planMode === 'checkout_unavailable') return send(r.checkoutUnavailable.status, { error: { code: r.checkoutUnavailable.code, message: 'off' } });
    if (this.planMode === 'mixed_currencies') return send(r.mixedCurrencies.status, { error: { code: r.mixedCurrencies.code, message: 'mixed' } });

    const names: string[] = (hit.body?.lines ?? []).map((l: { packageId: string }) => String(l.packageId).replace('@vendor/', ''));
    // The set is refused as a whole when any line is gated off, a dependency included (AC-15.3)
    const gatedOff = names.find((n) => {
      const f = featureOf(this.packages.get(n)?.type);
      return f && !this.gates[f];
    });
    if (gatedOff) return this.sendFeatureUnavailable(send, featureOf(this.packages.get(gatedOff)?.type)!, `@vendor/${gatedOff}`);
    if (names.length === 0 || names.length > 20) return send(400, { error: { code: 'validation_failed', message: 'lines' } });
    const subscriptionNames = names.filter((n) => this.packages.get(n)?.type === 'subscription_install' && !this.packages.get(n)?.licensed && !this.paid.has(n));
    const otherPaid = names.filter((n) => this.packages.get(n)?.type === 'one_time_install' && !this.packages.get(n)?.licensed && !this.paid.has(n));
    if (subscriptionNames.length > 0 && otherPaid.length > 0) {
      return send(r.mixedPaymentTypes.status, { error: { code: r.mixedPaymentTypes.code, message: 'a subscription is ordered on its own' } });
    }
    let interval: 'month' | 'year' | undefined;
    for (const n of subscriptionNames) {
      const offered = this.packages.get(n)!.intervals ?? ['month', 'year'];
      const asked = (hit.body.lines as Array<{ packageId: string; interval?: 'month' | 'year' }>).find((l) => l.packageId.replace('@vendor/', '') === n)?.interval ?? offered[0];
      if (!offered.includes(asked)) {
        return send(r.intervalUnavailable.status, { error: { code: r.intervalUnavailable.code, message: 'not offered', details: { packageId: `@vendor/${n}`, offered } } });
      }
      interval = asked;
    }
    const lines = names.map((name) => {
      const pkg = this.packages.get(name);
      if (!pkg) return null;
      if (pkg.type === 'subscription_install') {
        const licensed = pkg.licensed || this.paid.has(name);
        const amountMinor = interval === 'year' ? (pkg.priceMinor ?? 500) * 10 : (pkg.priceMinor ?? 500);
        return licensed
          ? { packageId: `@vendor/${name}`, monetizationType: pkg.type, amountMinor: 0, currency: null, lineStatus: 'licensed' }
          : { packageId: `@vendor/${name}`, monetizationType: pkg.type, amountMinor, currency: pkg.currency, lineStatus: 'pay', interval };
      }
      if (pkg.type === 'one_time_install') {
        const licensed = pkg.licensed || this.paid.has(name);
        return licensed
          ? { packageId: `@vendor/${name}`, monetizationType: pkg.type, amountMinor: 0, currency: null, lineStatus: 'licensed' }
          : { packageId: `@vendor/${name}`, monetizationType: pkg.type, amountMinor: pkg.priceMinor, currency: pkg.currency, lineStatus: 'pay' };
      }
      if (pkg.type === 'subscription') return 'unsupported';
      return { packageId: `@vendor/${name}`, monetizationType: pkg.type, amountMinor: 0, currency: null, lineStatus: 'free' };
    });
    if (lines.includes(null)) return send(r.packageNotFound.status, { error: { code: r.packageNotFound.code, message: 'no' } });
    if (lines.includes('unsupported')) return send(r.monetizationNotSupported.status, { error: { code: r.monetizationNotSupported.code, message: 'no' } });

    const pay = (lines as any[]).filter((l) => l.lineStatus === 'pay');
    if (pay.length === 0) {
      const licensed = (lines as any[]).filter((l) => l.lineStatus === 'licensed').map((l) => l.packageId);
      return licensed.length > 0
        ? send(200, { status: 'licensed', packageId: licensed[0], packageIds: licensed })
        : send(200, r.notRequired.body);
    }
    if (this.overBudget && !hit.body.confirmOverBudget) {
      return send(r.overBudget.status, { error: { code: r.overBudget.code, message: 'Over budget', details: OVER } });
    }
    const totalMinor = pay.reduce((sum, l) => sum + l.amountMinor, 0);
    const payNames = pay.map((l) => l.packageId.replace('@vendor/', '')).sort();
    const superseded =
      this.lastPlan && this.lastPlan.names.join(',') !== payNames.join(',') ? { supersededPlanId: this.lastPlan.id } : {};
    const planId = `6b2e${String(++this.planCounter).padStart(20, '0')}`;
    this.lastPlan = { id: planId, names: payNames };
    const auto = this.autoChargeBlock();
    const charging = ['charged', 'charged_never_paid', 'attempting', 'unknown'].includes(this.autoCharge);
    if (auto) {
      this.autoNames = payNames;
      this.polls = 0;
    }
    return send(201, {
      ...created,
      planId,
      packageId: pay[0].packageId,
      monetizationType: pay[0].monetizationType,
      amountMinor: totalMinor,
      totalMinor,
      currency: pay[0].currency,
      lines,
      ...superseded,
      ...(interval && pay[0].monetizationType === 'subscription_install' ? { interval, recurringMinor: pay[0].amountMinor } : {}),
      ...(auto ? { autoCharge: auto } : {}),
      ...(charging ? { status: 'confirming', checkoutUrl: null } : {}),
    });
  }
}

