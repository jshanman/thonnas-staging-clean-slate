package tmworkertemporal

import (
	"context"
	"testing"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	types "thonnas/api-go/internal/modules/tm-worker-temporal/types"
	"thonnas/api-go/internal/thonnas/contracts"

	"github.com/stretchr/testify/mock"
	"go.temporal.io/sdk/client"
	"go.temporal.io/sdk/mocks"
)

type fakeScheduledJob struct {
	enabled bool
}

func (f fakeScheduledJob) GetID() string          { return "fake-job" }
func (f fakeScheduledJob) GetName() string        { return "Fake Job" }
func (f fakeScheduledJob) GetDescription() string { return "" }
func (f fakeScheduledJob) GetScheduleConfig() *contracts.ThonnasJobSchedule {
	return &contracts.ThonnasJobSchedule{
		CronExpression: "*/1 * * * *",
		Enabled:        f.enabled,
		MaxRetries:     1,
		Timeout:        time.Minute,
	}
}
func (f fakeScheduledJob) DefaultInput() contracts.ThonnasJobInput { return nil }
func (f fakeScheduledJob) Execute(ctx context.Context, input contracts.ThonnasJobInput) (contracts.ThonnasJobResult, error) {
	return nil, nil
}

func newTestRunner(t *testing.T, scheduleClient *mocks.ScheduleClient) (*TemporalJobRunner, *mocks.Client) {
	t.Helper()
	mockClient := &mocks.Client{}
	mockClient.On("ScheduleClient").Return(scheduleClient)
	return &TemporalJobRunner{
		logger:          logger.New("info", "json"),
		config:          &config.Config{TmWorkerTemporal: config.TmWorkerTemporalConfig{Taskqueue: "test-tq"}},
		temporalClient:  mockClient,
		jobs:            make(map[string]contracts.ThonnasJob),
		jobStatuses:     make(map[string]*types.JobStatus),
		jobRunnerConfig: &types.JobRunnerConfig{MaxConcurrentJobs: 1},
	}, mockClient
}

// @intent Regression test for the bug this fix closes: RegisterJob used to be pure
// bookkeeping -- nothing in the real startup path ever called ScheduleJob/CreateSchedule,
// so an enabled cron job (e.g. tm-user-count) never actually got scheduled with Temporal.
func TestRegisterJob_CreatesScheduleWhenEnabled(t *testing.T) {
	scheduleClient := &mocks.ScheduleClient{}
	scheduleClient.On("Create", mock.Anything, mock.MatchedBy(func(opts client.ScheduleOptions) bool {
		return opts.ID == "fake-job-schedule" && opts.Spec.CronExpressions[0] == "*/1 * * * *"
	})).Return(nil, nil)

	runner, mockClient := newTestRunner(t, scheduleClient)

	if err := runner.RegisterJob(fakeScheduledJob{enabled: true}); err != nil {
		t.Fatalf("RegisterJob: %v", err)
	}

	scheduleClient.AssertCalled(t, "Create", mock.Anything, mock.Anything)
	mockClient.AssertExpectations(t)
}

func TestRegisterJob_SkipsScheduleWhenDisabled(t *testing.T) {
	scheduleClient := &mocks.ScheduleClient{}
	runner, _ := newTestRunner(t, scheduleClient)

	if err := runner.RegisterJob(fakeScheduledJob{enabled: false}); err != nil {
		t.Fatalf("RegisterJob: %v", err)
	}

	scheduleClient.AssertNotCalled(t, "Create", mock.Anything, mock.Anything)
}

