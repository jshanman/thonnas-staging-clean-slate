import { describe, expect, it } from '@jest/globals';
import { validateScheduledJobExtras } from './scheduled-job-extras';

const good = () => ({
  apiBaseUrl: 'https://api.example.test',
  handlerPath: 'dist/index.js',
  buildCommand: 'build',
  schedules: [{ name: 'revenue-close', cron: 'cron(0 4 2 * ? *)', method: 'POST', path: '/api/v1/internal/jobs/revenue-close', body: {}, timeoutSeconds: 600 }],
});

describe('validateScheduledJobExtras (a bad declaration must throw, never plan nothing)', () => {
  it('outside development the api url must be https and not localhost; development may use a local http url', () => {
    const local = { ...good(), apiBaseUrl: 'http://localhost:3051' };
    expect(() => validateScheduledJobExtras('jobs', local)).toThrow(/https/);
    expect(() => validateScheduledJobExtras('jobs', { ...good(), apiBaseUrl: 'http://api.example.test' })).toThrow(/https/);
    expect(() => validateScheduledJobExtras('jobs', { ...good(), apiBaseUrl: 'https://localhost' })).toThrow(/https/);
    expect(validateScheduledJobExtras('jobs', local, true).apiBaseUrl).toBe('http://localhost:3051');
  });

  it('accepts the declared revenue-close schedule', () => {
    const out = validateScheduledJobExtras('jobs', good());
    expect(out.schedules[0]).toMatchObject({ name: 'revenue-close', cron: 'cron(0 4 2 * ? *)', timeoutSeconds: 600 });
    expect(out.buildCommand).toBe('build');
  });

  const mutate = (change: (e: any) => void) => {
    const e = good();
    change(e);
    return e;
  };
  const bad: Array<[string, unknown, RegExp]> = [
    ['no extras', undefined, /no extras/],
    ['no api url', mutate((e) => delete e.apiBaseUrl), /apiBaseUrl/],
    ['a non-http api url', mutate((e) => (e.apiBaseUrl = 'ftp://x')), /apiBaseUrl/],
    ['an absolute handler path', mutate((e) => (e.handlerPath = '/etc/x.js')), /handlerPath/],
    ['a handler path with ..', mutate((e) => (e.handlerPath = '../x.js')), /handlerPath/],
    ['no schedules', mutate((e) => (e.schedules = [])), /at least one/],
    ['schedules missing', mutate((e) => delete e.schedules), /at least one/],
    ['a bad name', mutate((e) => (e.schedules[0].name = 'Bad Name')), /name/],
    ['a duplicate name', mutate((e) => e.schedules.push({ ...e.schedules[0] })), /twice/],
    ['a five-field cron', mutate((e) => (e.schedules[0].cron = 'cron(0 4 2 * ?)')), /six-field/],
    ['a rate expression', mutate((e) => (e.schedules[0].cron = 'rate(1 day)')), /six-field/],
    ['GET', mutate((e) => (e.schedules[0].method = 'GET')), /POST/],
    ['a path outside the job routes', mutate((e) => (e.schedules[0].path = '/api/v1/admin/users')), /job route/],
    ['a path with a query', mutate((e) => (e.schedules[0].path = '/api/v1/internal/jobs/x?y=1')), /job route/],
    ['a timeout above 840', mutate((e) => (e.schedules[0].timeoutSeconds = 900)), /timeoutSeconds/],
    ['a timeout below 10', mutate((e) => (e.schedules[0].timeoutSeconds = 5)), /timeoutSeconds/],
    ['an array body', mutate((e) => (e.schedules[0].body = [])), /body/],
    ['a bad alarm topic', mutate((e) => (e.alarmTopicArn = 'topic')), /SNS/],
  ];
  it.each(bad)('rejects %s', (_name, extras, message) => {
    expect(() => validateScheduledJobExtras('jobs', extras as never)).toThrow(message);
  });
});

