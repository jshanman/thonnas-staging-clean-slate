package tmworkertemporal

import (
	"time"

	"go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/workflow"
)

// GenericJobInput routes a scheduled workflow execution to a registered Thonnas job id.
type GenericJobInput struct {
	JobID   string      `json:"job_id"`
	Payload interface{} `json:"payload"`
}

// ThonnasJobWorkflow executes a registered Thonnas job through the generic activity dispatcher.
func ThonnasJobWorkflow(ctx workflow.Context, input GenericJobInput) (interface{}, error) {
	ao := workflow.ActivityOptions{
		StartToCloseTimeout:    30 * time.Second,
		ScheduleToCloseTimeout: 35 * time.Second,
		RetryPolicy: &temporal.RetryPolicy{
			InitialInterval:    5 * time.Second,
			BackoffCoefficient: 2.0,
			MaximumInterval:    30 * time.Second,
			MaximumAttempts:    3,
		},
	}
	ctx = workflow.WithActivityOptions(ctx, ao)

	logger := workflow.GetLogger(ctx)
	logger.Info("Starting ThonnasJobWorkflow", "job_id", input.JobID)

	var activity JobDispatchActivity
	var result interface{}
	err := workflow.ExecuteActivity(ctx, activity.ExecuteRegisteredJob, input).Get(ctx, &result)
	if err != nil {
		logger.Error("ThonnasJobWorkflow failed", "job_id", input.JobID, "error", err)
		return nil, err
	}

	logger.Info("ThonnasJobWorkflow completed", "job_id", input.JobID)
	return result, nil
}

