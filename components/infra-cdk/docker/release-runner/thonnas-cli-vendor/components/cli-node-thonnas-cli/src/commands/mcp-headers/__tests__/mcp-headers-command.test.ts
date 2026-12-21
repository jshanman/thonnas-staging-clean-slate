jest.mock('../../../lib/auth-token-resolver', () => ({ AuthTokenResolver: { resolveToken: jest.fn() } }));

import { AuthTokenResolver } from '../../../lib/auth-token-resolver';
import { mcpHeaders } from '../mcp-headers-command';

const resolve = AuthTokenResolver.resolveToken as jest.Mock;

describe('thonnas mcp-headers', () => {
  it('sends the signed-in token as a bearer header', async () => {
    resolve.mockResolvedValue('jwt-abc');
    expect(await mcpHeaders()).toEqual({ Authorization: 'Bearer jwt-abc' });
  });
  it('is empty when signed out, and when the token cannot be read', async () => {
    resolve.mockResolvedValue(null);
    expect(await mcpHeaders()).toEqual({});
    resolve.mockRejectedValue(new Error('boom'));
    expect(await mcpHeaders()).toEqual({});
  });
});

