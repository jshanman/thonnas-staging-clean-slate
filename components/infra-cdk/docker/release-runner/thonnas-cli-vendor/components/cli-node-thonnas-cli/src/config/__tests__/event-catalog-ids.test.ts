import * as fs from 'fs';
import * as path from 'path';

const catalog: string[] = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'schemas', 'event-catalog-ids.json'), 'utf8'));

describe('event-catalog-ids', () => {
  it('has no duplicate ids', () => {
    expect(new Set(catalog).size).toBe(catalog.length);
  });

  it('lists the commerce ids the marketplace publishes (config resolve rejects a reserved-domain id that is missing here)', () => {
    expect(catalog).toEqual(expect.arrayContaining(['commerce.order.paid', 'commerce.subscription.renewed', 'commerce.plan.renewed']));
  });
});

