package user_count

import "testing"

func TestCoerceUserCountInput_AcceptsNilAndMaps(t *testing.T) {
	if got := coerceUserCountInput(nil); got != (UserCountActivityInput{}) {
		t.Fatalf("expected empty input for nil")
	}
	if got := coerceUserCountInput(map[string]interface{}{"x": 1}); got != (UserCountActivityInput{}) {
		t.Fatalf("expected empty input for generic map payload")
	}
	if got := coerceUserCountInput(UserCountActivityInput{}); got != (UserCountActivityInput{}) {
		t.Fatalf("expected empty struct round-trip")
	}
}

