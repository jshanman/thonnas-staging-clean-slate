package tmworkertemporal

import (
	"context"
	"fmt"

	"thonnas/api-go/internal/thonnas/contracts"
)

// JobDispatchActivity executes registered Thonnas jobs from the generic Temporal workflow.
type JobDispatchActivity struct {
	jobs func() map[string]contracts.ThonnasJob
}

// NewJobDispatchActivity creates an activity bound to the runner job lookup function.
func NewJobDispatchActivity(jobs func() map[string]contracts.ThonnasJob) *JobDispatchActivity {
	return &JobDispatchActivity{jobs: jobs}
}

// ExecuteRegisteredJob runs the job referenced by GenericJobInput.JobID.
func (a *JobDispatchActivity) ExecuteRegisteredJob(ctx context.Context, input GenericJobInput) (interface{}, error) {
	lookup := a.jobs()
	job, ok := lookup[input.JobID]
	if !ok {
		return nil, fmt.Errorf("job not found: %s", input.JobID)
	}
	payload := input.Payload
	if payload == nil {
		payload = job.DefaultInput()
	}
	return job.Execute(ctx, payload)
}

