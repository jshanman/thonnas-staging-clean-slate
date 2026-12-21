/**
 * The production deploy gate and its client (FEAT-003 phase 4b, AC-35.4, AC-48.1, AC-49.1 to AC-49.5, AC-60.8). The authorization
 * answers come from the shared contract fixture, so a change of the server contract fails here.
 *
 * @usecase Project@1.0.0
 * @action authorize_deploy
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import contract from '../../../../test/fixtures/contracts/deploy-authorization.contract.json';
import { InstallationTracker, monetizationDigest } from '../../installation-tracker';
import { DeployGate, DeployGateError, isProductionEnv } from '../deploy-gate';
import { requestDeployAuthorization } from '../deploy-authorization-client';
import { PAYMENT_PENDING_EXIT_CODE } from '../registry-refusal';
import { ProjectLinkError } from '../project-link-client';
import { ProjectLinkStore } from '../project-link-store';

jest.mock('../../logger', () => ({ Logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), verbose: jest.fn() } }));

const REGISTRY = 'https://market.example.test';
const PROJECT_ID = 'd'.repeat(24);
const R = contract.responses;
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const err = (spec: { status: number; body: unknown }): Response => json(spec.status, { success: false, error: spec.body });
const asFetch = (fn: unknown) => fn as unknown as typeof fetch;

describe('requestDeployAuthorization (the contract fixture)', () => {
  const ask = (res: Response | (() => Response)) =>
    requestDeployAuthorization({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 't', env: 'production', fetchImpl: asFetch(async () => (typeof res === 'function' ? res() : res)) });

  it('reads an allow with its token and the licensed packages', async () => {
    expect(await ask(json(200, R.allowProduction.body))).toMatchObject({ kind: 'allow', gated: true, environment: 'production', licensed: ['@vendor/dep'], token: expect.stringMatching(/^tda1\./) });
  });

  it('reads an allow for another environment (not gated, no token)', async () => {
    expect(await ask(json(200, R.allowOtherEnvironment.body))).toMatchObject({ kind: 'allow', gated: false });
  });

  it('reads the pending plan with its link, the superseded plan and the decline', async () => {
    const o = await ask(err(R.paymentPending));
    expect(o).toMatchObject({ kind: 'payment_pending', plan: { planId: '6a1f00000000000000000099', totalMinor: 800, currency: 'USD', lines: [{ packageId: '@vendor/dep', amountMinor: 800 }], checkoutUrl: 'https://checkout.example/1', supersededPlanId: '6a1f00000000000000000098', autoCharge: { status: 'declined' } } });
  });

  it('reads the phase 6 answers: a plan is required (with the plan page link) and the plan could not be checked', async () => {
    expect(await ask(err(R.subscriptionRequired))).toEqual({
      kind: 'subscription_required',
      message: R.subscriptionRequired.body.message,
      packageIds: ['@vendor/rev'],
      planTabUrl: 'https://marketplace.example/profile?tab=subscription',
    });
    expect(await ask(err(R.planUnavailable))).toEqual({ kind: 'plan_unavailable', message: R.planUnavailable.body.message });
    // a link that is not http(s) is never printed as a link; missing packages are an empty list
    const odd = await ask(json(402, { error: { code: 'subscription_required', message: 'm', details: { planTabUrl: 'javascript:alert(1)' } } }));
    expect(odd).toEqual({ kind: 'subscription_required', message: 'm', packageIds: [] });
  });

  it('reads the confirming answer (no link) and the other refusals', async () => {
    expect(await ask(err(R.paymentConfirming))).toMatchObject({ kind: 'payment_confirming', plan: { autoCharge: { status: 'charged' } } });
    expect(await ask(err(R.overBudget))).toMatchObject({ kind: 'over_budget', budgetMinor: 1000, remainingMinor: 100, requestedMinor: 800, currency: 'USD' });
    expect(await ask(err(R.purchasesUnavailable))).toMatchObject({ kind: 'purchases_unavailable' });
    expect(await ask(err(R.ownerEmailRequired))).toMatchObject({ kind: 'owner_email_required' });
    expect(await ask(err(R.checkoutUnavailable))).toMatchObject({ kind: 'checkout_unavailable' });
    expect(await ask(json(401, { message: 'Unauthorized' }))).toEqual({ kind: 'not_authenticated' });
    expect(await ask(json(404, {}))).toEqual({ kind: 'project_not_found' });
  });

  it('never reads a malformed answer as an allow or as a payable order', async () => {
    expect((await ask(json(200, { decision: 'allow' }))).kind).toBe('failed');
    expect((await ask(json(200, { decision: 'allow', environment: 'production', gated: true }))).kind).toBe('failed'); // gated without a token
    expect((await ask(json(200, { decision: 'deny', environment: 'production', gated: true }))).kind).toBe('failed');
    expect((await ask(json(402, { error: { code: 'payment_pending', details: { planId: 'p' } } }))).kind).toBe('failed');
    const noLink = { ...R.paymentPending.body, details: { ...R.paymentPending.body.details, checkoutUrl: undefined } };
    expect((await ask(json(402, { error: noLink }))).kind).toBe('failed');
    expect((await ask(json(500, 'oops'))).kind).toBe('failed');
  });

  it('reports an unreachable marketplace and sends the environment and the confirmation', async () => {
    const f = jest.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    expect((await requestDeployAuthorization({ registryUrl: REGISTRY, projectId: PROJECT_ID, token: 't', env: 'prod', confirmOverBudget: true, fetchImpl: asFetch(f) })).kind).toBe('unreachable');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${REGISTRY}/api/v1/projects/${PROJECT_ID}/deploy-authorizations`);
    expect(JSON.parse(String(init.body))).toEqual({ env: 'prod', confirmOverBudget: true });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
  });
});

describe('isProductionEnv', () => {
  it('treats prod and any case as production, nothing else', () => {
    for (const e of ['production', 'Production', ' PROD ', 'prod']) expect(isProductionEnv(e)).toBe(true);
    for (const e of ['staging', 'development', 'beta', 'production-eu', '']) expect(isProductionEnv(e)).toBe(false);
  });
});

describe('DeployGate', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-deploy-gate-'));
    fs.mkdirSync(path.join(root, '.thonnas'));
    fs.mkdirSync(path.join(root, 'components'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const link = (registryUrl = REGISTRY) => ProjectLinkStore.write({ projectId: PROJECT_ID, projectName: 'P' }, root);
  // A package installed as paid-on-deploy, the way the install flow records it.
  const record = async (name = '@vendor/dep', over: { registry?: string; type?: string; digest?: string } = {}) => {
    const registry = over.registry ?? REGISTRY;
    const type = over.type ?? 'one_time_deploy';
    await new InstallationTracker(root).recordInstallation({ name, version: '1.0.0', installedAt: 'x', monetization: { type, registry, digest: over.digest ?? monetizationDigest(registry, name, '1.0.0', type) } });
  };
  const detail = (type = 'one_time_deploy') => json(200, { monetization: { type } });
  const world = (answer: () => Response, liveType = 'one_time_deploy') =>
    jest.fn(async (url: string | URL | Request) => (String(url).includes('/deploy-authorizations') ? answer() : detail(liveType)));
  const asks = (f: jest.Mock) => f.mock.calls.filter(([u]) => String(u).includes('/deploy-authorizations'));
  const make = (f: unknown, extra: Record<string, unknown> = {}) => {
    const lines: string[] = [];
    const gate = new DeployGate({
      env: 'production',
      root,
      interactive: false,
      resolveToken: async () => 'tok',
      fetchImpl: asFetch(f),
      sleep: async () => undefined,
      out: { info: (m) => lines.push(m), warn: (m) => lines.push(`WARN ${m}`) },
      ...extra,
    });
    return { gate, lines };
  };
  const stop = async (p: Promise<unknown>) => (await p.then(() => undefined, (e) => e)) as DeployGateError;

  it('does nothing and makes no call for any environment but production, for a rollback and for a dry run (AC-49.5)', async () => {
    await record();
    await link();
    const f = world(() => json(200, R.allowProduction.body));
    for (const env of ['staging', 'development', 'beta']) expect(await make(f, { env }).gate.authorize()).toEqual({ checked: false, reason: 'not_production' });
    expect(await make(f, { hook: 'rollback' }).gate.authorize()).toEqual({ checked: false, reason: 'rollback' });
    const dry = make(f, { dryRun: true });
    expect(await dry.gate.authorize()).toEqual({ checked: false, reason: 'dry_run' });
    expect(dry.lines.join(' ')).toMatch(/dry run.*@vendor\/dep.*would be asked/);
    expect(f).not.toHaveBeenCalled();
  });

  it('a project with no monetized record makes no call at all, linked or not (a marketplace that sells nothing just works)', async () => {
    const f = world(() => json(200, R.allowProduction.body));
    expect(await make(f).gate.authorize()).toEqual({ checked: false, reason: 'no_monetized_records' });
    await link();
    await new InstallationTracker(root).recordInstallation({ name: '@vendor/free', version: '1.0.0', installedAt: 'x' });
    expect(await make(f).gate.authorize()).toEqual({ checked: false, reason: 'no_monetized_records' });
    expect(f).not.toHaveBeenCalled();
  });

  it('a project with only a subscribe-on-install record makes no authorization call, linked or not (phase 5b); a deploy subscription does', async () => {
    await record('@vendor/sub', { type: 'subscription_install' });
    await link();
    const f = world(() => json(200, R.allowProduction.body));
    expect(await make(f).gate.authorize()).toEqual({ checked: false, reason: 'no_monetized_records' });
    expect(asks(f)).toHaveLength(0);
    await record('@vendor/subdep', { type: 'subscription_deploy' });
    expect(await make(f).gate.authorize()).toMatchObject({ checked: true });
    expect(asks(f)).toHaveLength(1);
  });

  const refuseLink = jest.fn(async () => {
    throw new ProjectLinkError('unreachable', 'Could not reach the marketplace at https://market.example.test (ECONNREFUSED).');
  });
  const acceptLink = jest.fn(async ({ name }: { name: string }) => ({ project: { id: PROJECT_ID, name, status: 'active', createdAt: '', lastActiveAt: '' }, created: true }));

  it('a monetized record with no cached project is found by name first (the id is cached), then the deploy is checked', async () => {
    await record();
    const f = world(() => json(200, R.allowProduction.body));
    expect(await make(f, { linkRequest: acceptLink }).gate.authorize()).toMatchObject({ checked: true });
    expect(acceptLink).toHaveBeenCalledTimes(1);
    expect(ProjectLinkStore.readSync(root)?.projectId).toBe(PROJECT_ID);
  });

  it('a project the marketplace cannot be asked about stops the deploy with the reason, with no authorization call', async () => {
    await record();
    const f = world(() => json(200, R.allowProduction.body));
    const e = await stop(make(f, { linkRequest: refuseLink }).gate.authorize());
    expect(e).toBeInstanceOf(DeployGateError);
    expect(e).toMatchObject({ kind: 'not_linked', exitCode: 1 });
    expect(e.message).toMatch(/paid-on-deploy packages \(@vendor\/dep\).*marketplace project could not be found.*Could not reach the marketplace/);
    expect(f).not.toHaveBeenCalled();
  });

  it('refuses when the user is not logged in', async () => {
    await record();
    await link();
    const e = await stop(make(world(() => json(200, R.allowProduction.body)), { resolveToken: async () => null }).gate.authorize());
    expect(e).toMatchObject({ kind: 'not_authenticated', exitCode: 1 });
  });

  it('without a login the message says a Thonnas account is needed, how to sign in and where to register, and never mentions linking the project', async () => {
    await record('@vendor/rev', { type: 'revenue_share' });
    const e = await stop(make(world(() => json(200, R.allowProduction.body)), { resolveToken: async () => null }).gate.authorize());
    expect(e.kind).toBe('not_authenticated');
    expect(e.message).toContain('packages that require a Thonnas subscription (@vendor/rev)');
    expect(e.message).toContain('requires you to be signed in to a Thonnas account');
    expect(e.message).toContain('`thonnas login`');
    expect(e.message).toContain(`Register at ${REGISTRY},`);
    expect(e.message).not.toMatch(/project link|included with/);
  });

  it('asks the marketplace, goes on with the token on an allow, and says so in one line (AC-50.1)', async () => {
    await record();
    await link();
    const f = world(() => json(200, R.allowProduction.body));
    const { gate, lines } = make(f);
    expect(await gate.authorize()).toMatchObject({ checked: true, token: expect.stringMatching(/^tda1\./), licensed: ['@vendor/dep'] });
    expect(asks(f)).toHaveLength(1);
    expect(JSON.parse(String(asks(f)[0][1].body))).toEqual({ env: 'production', confirmOverBudget: false });
    expect(lines.filter((l) => l.startsWith('Production deploy authorized'))).toHaveLength(1);
  });

  it('holds the deploy with the plan, the prices, the total and the link, exit code 3 (AC-49.1, AC-49.2, AC-49.6)', async () => {
    await record();
    await link();
    const { gate, lines } = make(world(() => err(R.paymentPending)));
    const e = await stop(gate.authorize());
    expect(e).toMatchObject({ kind: 'payment_pending', exitCode: PAYMENT_PENDING_EXIT_CODE });
    const out = lines.join('\n');
    expect(out).toContain('@vendor/dep  8.00 USD');
    expect(out).toContain('Total: 8.00 USD');
    expect(out).toContain('https://checkout.example/1');
    expect(out).toContain('the earlier link no longer applies');
    expect(out).toContain('declined');
    expect(out).toContain('Pay, then run the deploy again.');
    expect(e.jsonPayload).toMatchObject({ status: 'payment_pending', planId: '6a1f00000000000000000099', totalMinor: 800, checkoutUrl: 'https://checkout.example/1' });
  });

  it('waits while a saved-card charge is confirmed and goes on when it reads allowed (AC-60.8)', async () => {
    await record();
    await link();
    let n = 0;
    const f = world(() => (++n <= 2 ? err(R.paymentConfirming) : json(200, R.allowProduction.body)));
    const { gate, lines } = make(f);
    expect(await gate.authorize()).toMatchObject({ checked: true });
    expect(asks(f)).toHaveLength(3);
    expect(lines.join('\n')).toContain('Charged automatically: 8.00 USD');
  });

  it('an allow where the CLI expected confirming is a success, never a hold', async () => {
    await record();
    await link();
    expect(await make(world(() => json(200, R.allowProduction.body))).gate.authorize()).toMatchObject({ checked: true });
  });

  it('stops with exit code 3 when the charge is still not confirmed after the wait', async () => {
    await record();
    await link();
    const f = world(() => err(R.paymentConfirming));
    const e = await stop(make(f, { autoChargeWaitMs: 3000, autoChargePollMs: 1000 }).gate.authorize());
    expect(e).toMatchObject({ kind: 'payment_pending', exitCode: PAYMENT_PENDING_EXIT_CODE });
    expect(e.message).toContain('being confirmed');
    expect(asks(f).length).toBeGreaterThan(1);
  });

  it('a person pays after a confirming wait that turns into a pending plan: the link is printed', async () => {
    await record();
    await link();
    let n = 0;
    const f = world(() => (++n === 1 ? err(R.paymentConfirming) : err(R.paymentPending)));
    const { gate, lines } = make(f);
    expect(await stop(gate.authorize())).toMatchObject({ kind: 'payment_pending', exitCode: PAYMENT_PENDING_EXIT_CODE });
    expect(lines.join('\n')).toContain('https://checkout.example/1');
  });

  it('over budget: refused when not interactive (--yes never approves), asked once and repeated with the confirmation when interactive (AC-49.4)', async () => {
    await record();
    await link();
    const refused = await stop(make(world(() => err(R.overBudget))).gate.authorize());
    expect(refused).toMatchObject({ kind: 'over_budget', exitCode: 1 });
    expect(refused.message).toContain('budget 10.00 USD');

    let n = 0;
    const f = world(() => (++n === 1 ? err(R.overBudget) : json(200, R.allowProduction.body)));
    const confirm = jest.fn(async () => true);
    expect(await make(f, { interactive: true, confirmOverBudget: confirm }).gate.authorize()).toMatchObject({ checked: true });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(asks(f)[1][1].body)).confirmOverBudget).toBe(true);

    const no = await stop(make(world(() => err(R.overBudget)), { interactive: true, confirmOverBudget: async () => false }).gate.authorize());
    expect(no).toMatchObject({ kind: 'over_budget' });
  });

  it('the wait asks again with exactly the approval given: none unless the person approved the over-budget spend', async () => {
    await record();
    await link();
    let n = 0;
    const plain = world(() => (++n <= 2 ? err(R.paymentConfirming) : json(200, R.allowProduction.body)));
    await make(plain).gate.authorize();
    expect(asks(plain).map((c) => JSON.parse(String(c[1].body)).confirmOverBudget)).toEqual([false, false, false]);

    let m = 0;
    const approved = world(() => {
      m += 1;
      return m === 1 ? err(R.overBudget) : m === 2 ? err(R.paymentConfirming) : json(200, R.allowProduction.body);
    });
    await make(approved, { interactive: true, confirmOverBudget: async () => true }).gate.authorize();
    expect(asks(approved).map((c) => JSON.parse(String(c[1].body)).confirmOverBudget)).toEqual([false, true, true]);
  });

  it('refuses with the reason when purchases are off or the account has no email', async () => {
    await record();
    await link();
    expect(await stop(make(world(() => err(R.purchasesUnavailable))).gate.authorize())).toMatchObject({ kind: 'purchases_unavailable', exitCode: 1 });
    expect(await stop(make(world(() => err(R.ownerEmailRequired))).gate.authorize())).toMatchObject({ kind: 'owner_email_required' });
    expect(await stop(make(world(() => json(401, {}))).gate.authorize())).toMatchObject({ kind: 'not_authenticated' });
    expect(await stop(make(world(() => json(404, {}))).gate.authorize())).toMatchObject({ kind: 'project_not_found' });
  });

  // @usecase Project@1.0.0 @action authorize_deploy -- FEAT-003 phase 6 (T-6.12, US-55)
  describe('revenue-share packages (a Thonnas plan is needed on deploy)', () => {
    it('a revenue-share record makes the gate ask the marketplace, and an allow goes on', async () => {
      await record('@vendor/rev', { type: 'revenue_share' });
      await link();
      const f = world(() => json(200, R.allowProduction.body), 'revenue_share');
      expect(await make(f).gate.authorize()).toMatchObject({ checked: true });
      expect(asks(f)).toHaveLength(1);
    });

    it('subscription_required stops the deploy with the message, the plan page link and the package, exit code 1', async () => {
      await record('@vendor/rev', { type: 'revenue_share' });
      await link();
      const a = make(world(() => err(R.subscriptionRequired), 'revenue_share'));
      const e = await stop(a.gate.authorize());
      expect(e).toBeInstanceOf(DeployGateError);
      expect(e).toMatchObject({ kind: 'subscription_required', exitCode: 1 });
      expect(e.message).toContain('Choose a plan');
      expect(e.message).toContain('https://marketplace.example/profile?tab=subscription');
      expect(e.message).toContain('@vendor/rev');
      expect(e.message).toContain('Nothing was deployed');
      expect(e.jsonPayload).toEqual({ status: 'subscription_required', packageIds: ['@vendor/rev'], planTabUrl: 'https://marketplace.example/profile?tab=subscription' });
      expect(a.lines.filter((l) => !l.startsWith('WARN'))).toEqual([]); // nothing on stdout-bound lines: the refusal is the thrown error
    });

    it('plan_unavailable fails closed: the deploy stops (it is not "not checked, continuing")', async () => {
      await record('@vendor/rev', { type: 'revenue_share' });
      await link();
      const a = make(world(() => err(R.planUnavailable), 'revenue_share'));
      const e = await stop(a.gate.authorize());
      expect(e).toMatchObject({ kind: 'plan_unavailable', exitCode: 1 });
      expect(e.message).toContain('could not be checked right now');
      expect(e.message).toContain('Nothing was deployed');
      expect(a.lines.join('\n')).not.toContain('Continuing');
    });

    it('messages for a revenue-share-only project do not call the package paid on deploy', async () => {
      await record('@vendor/rev', { type: 'revenue_share' });
      const unlinked = await stop(make(world(() => json(200, R.allowProduction.body)), { linkRequest: refuseLink }).gate.authorize());
      expect(unlinked.message).toMatch(/packages that require a Thonnas subscription \(@vendor\/rev\).*marketplace project could not be found/);
      expect(unlinked.message).not.toContain('paid-on-deploy');
      await link();
      const dry = make(world(() => json(200, R.allowProduction.body)), { dryRun: true });
      await dry.gate.authorize();
      expect(dry.lines.join('\n')).toContain('package(s) that require a Thonnas subscription (@vendor/rev)');
    });
  });

  it('warns that the deploy was not checked and goes on when the marketplace is down or failing (user decision)', async () => {
    await record();
    await link();
    const down = jest.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    const a = make(down);
    expect(await a.gate.authorize()).toEqual({ checked: false, reason: 'marketplace_unavailable' });
    expect(a.lines.join('\n')).toMatch(/WARN This production deploy was NOT checked.*could not be reached.*Continuing/);
    for (const bad of [() => err(R.checkoutUnavailable), () => json(500, 'oops')]) {
      expect(await make(world(bad)).gate.authorize()).toEqual({ checked: false, reason: 'marketplace_unavailable' });
    }
  });

  it('warns about an edited record and about a declaration that changed since the install, and still asks (the server decides)', async () => {
    await record('@vendor/dep', { digest: 'f'.repeat(64) });
    await link();
    const f = world(() => json(200, R.allowProduction.body), 'one_time_install');
    const { gate, lines } = make(f);
    expect(await gate.authorize()).toMatchObject({ checked: true });
    const out = lines.join('\n');
    expect(out).toMatch(/WARN The install record of @vendor\/dep does not match its checksum/);
    expect(out).toMatch(/WARN @vendor\/dep@1\.0\.0 was installed as one_time_deploy but the marketplace now declares one_time_install/);
    expect(asks(f)).toHaveLength(1);
  });

  it('reads the records from the root it was given, not from the working directory', async () => {
    await record();
    await link();
    const f = world(() => json(200, R.allowProduction.body));
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'thonnas-elsewhere-'));
    try {
      expect(await make(f, { root: elsewhere }).gate.authorize()).toEqual({ checked: false, reason: 'no_monetized_records' });
      expect(await make(f, { root }).gate.authorize()).toMatchObject({ checked: true });
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});

