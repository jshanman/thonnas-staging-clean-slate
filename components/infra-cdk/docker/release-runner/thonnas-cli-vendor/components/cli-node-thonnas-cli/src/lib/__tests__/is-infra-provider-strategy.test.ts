import { isInfraProviderStrategy } from '../is-infra-provider-strategy';

describe('isInfraProviderStrategy', () => {
  it.each([
    ['infra.cdk', true],
    ['infra.terraform', true],
    ['infra.gcp', true],
    ['infra.azure', true],
    ['infra.db.relational', false],
    ['infra.container.cluster', false],
    ['infra.container.compose-host', false],
    ['infra.containers.docker-compose', false],
    ['infra.cache.keyvalue', false],
    ['infra.api.storage-temp-url', false],
    ['infra.iac.cdk', false],
  ])('%s → %s', (strategy, expected) => {
    expect(isInfraProviderStrategy(strategy)).toBe(expected);
  });
});


