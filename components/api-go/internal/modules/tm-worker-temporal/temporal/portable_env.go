package tmworkertemporal

import (
	"os"
	"strings"
)

// resolveTemporalEndpoint prefers the portable THONNAS_TEMPORAL_ENDPOINT contract (injected by
// infra-cdk's TemporalToEcsStack with the real, deployment-specific Cloud Map DNS name) over the
// generated config's static default, which can only ever hardcode a guess at the project-scoped
// namespace (see temporal-to-ecs-stack.ts for why that guess breaks for any project not literally
// named the same as the hardcoded value).
func resolveTemporalEndpoint(getenv func(string) string, configuredEndpoint string) string {
	if portable := strings.TrimSpace(getenv("THONNAS_TEMPORAL_ENDPOINT")); portable != "" {
		return portable
	}
	return configuredEndpoint
}

var osGetenv = os.Getenv

