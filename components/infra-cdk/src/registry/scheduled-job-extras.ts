// @usecase InfraCdk@1.0.0
// @intent FEAT-010 phase 5b: validate the extras of an `infra.scheduled-job` slot. A bad declaration THROWS at plan time (it is never silently ignored: a plan that created nothing would let `apply`
// succeed with no schedule). Pure, so it is tested without CDK.
import type { ScheduledJobDefinition } from '../stacks/scheduled-job-stack';

export interface ScheduledJobExtras {
  schedules: ScheduledJobDefinition[];
  apiBaseUrl: string;
  handlerPath: string;
  buildCommand?: string;
  alarmTopicArn?: string;
}

// Scheduler cron: six fields, `?` in one of the two day fields, e.g. cron(0 4 2 * ? *)
const CRON = /^cron\(\s*\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s*\)$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
const JOB_PREFIX = '/api/v1/internal/jobs/';

const fail = (component: string, message: string): never => {
  throw new Error(`infra.scheduled-job in "${component}": ${message}`);
};

/** localOk: development environments may call a local API over http; every deployed environment needs https and a real host (the bearer token must not travel in clear, nor point at the Lambda's own localhost) */
export function validateScheduledJobExtras(component: string, extras: Record<string, unknown> | undefined, localOk = false): ScheduledJobExtras {
  if (!extras) return fail(component, 'the slot has no extras');
  const apiBaseUrl = typeof extras.apiBaseUrl === 'string' ? extras.apiBaseUrl.trim() : '';
  if (!/^https?:\/\/[^\s/]+/.test(apiBaseUrl)) fail(component, 'extras.apiBaseUrl must be an http(s) URL');
  if (!localOk && (!apiBaseUrl.startsWith('https://') || /^https:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(apiBaseUrl))) fail(component, `extras.apiBaseUrl must be an https URL of a real host outside development (got ${apiBaseUrl.replace(/\/\/[^@/]*@/, '//')}); set it in this environment's block`);
  const handlerPath = typeof extras.handlerPath === 'string' ? extras.handlerPath.trim() : '';
  if (!handlerPath || handlerPath.startsWith('/') || handlerPath.includes('..')) fail(component, 'extras.handlerPath must be a relative path inside the component (for example dist/index.js)');
  if (!Array.isArray(extras.schedules) || extras.schedules.length === 0) fail(component, 'extras.schedules must list at least one schedule');
  const seen = new Set<string>();
  const schedules = (extras.schedules as unknown[]).map((raw, i): ScheduledJobDefinition => {
    const s = raw as Partial<ScheduledJobDefinition> | null;
    const at = `schedules[${i}]`;
    if (!s || typeof s !== 'object') return fail(component, `${at} is not an object`);
    if (typeof s.name !== 'string' || !NAME.test(s.name)) fail(component, `${at}.name must be lowercase letters, digits and dashes (max 41)`);
    if (seen.has(s.name as string)) fail(component, `${at}.name "${s.name}" is declared twice`);
    seen.add(s.name as string);
    if (typeof s.cron !== 'string' || !CRON.test(s.cron.trim())) fail(component, `${at}.cron must be a six-field EventBridge Scheduler cron such as cron(0 4 2 * ? *)`);
    if (s.method !== 'POST') fail(component, `${at}.method must be POST`);
    if (typeof s.path !== 'string' || !s.path.startsWith(JOB_PREFIX) || s.path.includes('..') || s.path.includes('?')) fail(component, `${at}.path must be a job route under ${JOB_PREFIX}`);
    if (s.body !== undefined && (typeof s.body !== 'object' || s.body === null || Array.isArray(s.body))) fail(component, `${at}.body must be an object`);
    if (!Number.isInteger(s.timeoutSeconds) || (s.timeoutSeconds as number) < 10 || (s.timeoutSeconds as number) > 840) fail(component, `${at}.timeoutSeconds must be a whole number from 10 to 840`);
    return { name: s.name as string, description: typeof s.description === 'string' ? s.description : undefined, cron: (s.cron as string).trim(), method: 'POST', path: s.path as string, body: s.body, timeoutSeconds: s.timeoutSeconds as number };
  });
  const alarmTopicArn = typeof extras.alarmTopicArn === 'string' && extras.alarmTopicArn.trim() ? extras.alarmTopicArn.trim() : undefined;
  if (alarmTopicArn && !/^arn:aws[a-z-]*:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]+$/.test(alarmTopicArn)) fail(component, 'extras.alarmTopicArn is not an SNS topic ARN');
  const buildCommand = typeof extras.buildCommand === 'string' && extras.buildCommand.trim() ? extras.buildCommand.trim() : undefined;
  return { schedules, apiBaseUrl, handlerPath, ...(buildCommand ? { buildCommand } : {}), ...(alarmTopicArn ? { alarmTopicArn } : {}) };
}

