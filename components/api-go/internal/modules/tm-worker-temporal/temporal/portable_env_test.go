package tmworkertemporal

import "testing"

func envOf(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestResolveTemporalEndpointPrefersPortableContract(t *testing.T) {
	endpoint := resolveTemporalEndpoint(envOf(map[string]string{
		"THONNAS_TEMPORAL_ENDPOINT": "worker-manager-temporal.tmp-e2e-clean8.staging.internal:7233",
	}), "localhost:7233")
	if endpoint != "worker-manager-temporal.tmp-e2e-clean8.staging.internal:7233" {
		t.Fatalf("got endpoint=%q, want the portable contract value", endpoint)
	}
}

func TestResolveTemporalEndpointFallsBackWhenUnset(t *testing.T) {
	endpoint := resolveTemporalEndpoint(envOf(nil), "localhost:7233")
	if endpoint != "localhost:7233" {
		t.Fatalf("got endpoint=%q, want the configured fallback", endpoint)
	}
}

