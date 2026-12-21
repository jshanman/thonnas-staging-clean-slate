import { NoopEmailThonnasAdapter } from './noop-email-thonnas.adapter';

describe('NoopEmailThonnasAdapter', () => {
  it('should resolve sendEmail without throwing', async () => {
    const adapter = new NoopEmailThonnasAdapter();
    await expect(
      adapter.sendEmail({
        to: 'a@b.com',
        subject: 's',
        template: '/t',
        context: {},
      }),
    ).resolves.toBeUndefined();
  });
});

