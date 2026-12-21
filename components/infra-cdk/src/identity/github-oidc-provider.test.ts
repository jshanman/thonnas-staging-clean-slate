import { describe, expect, it } from '@jest/globals';
import {
  githubOidcProviderArnForAccount,
  githubUsesImmutableSubject,
  pickGithubOidcProviderArn,
  lookupGithubOidcProviderArn,
} from './github-oidc-provider';

describe('github-oidc-provider', () => {
  it('builds the canonical GitHub OIDC provider ARN', () => {
    expect(githubOidcProviderArnForAccount('686354460141')).toBe(
      'arn:aws:iam::686354460141:oidc-provider/token.actions.githubusercontent.com',
    );
  });

  it('picks the GitHub Actions provider and ignores others', () => {
    expect(
      pickGithubOidcProviderArn([
        'arn:aws:iam::1:oidc-provider/accounts.google.com',
        'arn:aws:iam::1:oidc-provider/token.actions.githubusercontent.com',
      ]),
    ).toBe('arn:aws:iam::1:oidc-provider/token.actions.githubusercontent.com');
    expect(pickGithubOidcProviderArn(['arn:aws:iam::1:oidc-provider/accounts.google.com'])).toBeUndefined();
  });

  it('looks up via injected list so tests stay offline', async () => {
    const found = await lookupGithubOidcProviderArn({
      listProviderArns: async () => ['arn:aws:iam::9:oidc-provider/token.actions.githubusercontent.com'],
    });
    expect(found).toBe('arn:aws:iam::9:oidc-provider/token.actions.githubusercontent.com');
  });
  describe('githubUsesImmutableSubject', () => {
    it('reads the repo OIDC customization flag', async () => {
      const seen: string[] = [];
      const fetchApi = async (p: string) => (seen.push(p), { use_immutable_subject: false, sub_claim_prefix: 'repo:a/b' });
      expect(await githubUsesImmutableSubject('a', 'b', { fetchApi })).toBe(false);
      expect(seen).toEqual(['repos/a/b/actions/oidc/customization/sub']);
      expect(await githubUsesImmutableSubject('a', 'b', { fetchApi: async () => ({ use_immutable_subject: true }) })).toBe(true);
    });

    it('is undefined when the setting cannot be read', async () => {
      expect(await githubUsesImmutableSubject('a', 'b', { fetchApi: async () => { throw new Error('403'); } })).toBeUndefined();
      expect(await githubUsesImmutableSubject('a', 'b', { fetchApi: async () => ({}) })).toBeUndefined();
    });
  });
});

