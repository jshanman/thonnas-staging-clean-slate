package user_count

import (
	"context"
	"time"

	"thonnas/api-go/internal/common/logger"
	"thonnas/api-go/internal/config"
	mqtt "thonnas/api-go/internal/modules/tm-mqtt"
	"thonnas/api-go/internal/thonnas/contracts"

	"github.com/patrickmn/go-cache"
)

// coerceUserCountInput accepts Temporal JSON round-trips where payload is not a typed struct.
func coerceUserCountInput(input contracts.ThonnasJobInput) UserCountActivityInput {
	if input == nil {
		return UserCountActivityInput{}
	}
	if typed, ok := input.(UserCountActivityInput); ok {
		return typed
	}
	return UserCountActivityInput{}
}

// UserCountJob implements contracts.ThonnasJob for publishing aggregate user counts.
type UserCountJob struct {
	mqttClient mqtt.MQTTClient
	cache      *cache.Cache
	logger     *logger.Logger
	config     *UserCountConfig
}

// NewUserCountJob creates a new user count job.
func NewUserCountJob(mqttClient mqtt.MQTTClient, cache *cache.Cache, log *logger.Logger, cfg *config.Config) *UserCountJob {
	return &UserCountJob{
		mqttClient: mqttClient,
		cache:      cache,
		logger:     log,
		config:     BuildUserCountConfig(cfg, log),
	}
}

func (j *UserCountJob) GetID() string { return "user-count" }

func (j *UserCountJob) GetName() string { return "User Count Job" }

func (j *UserCountJob) GetDescription() string {
	return "Counts active users and publishes the aggregate count to MQTT"
}

func (j *UserCountJob) DefaultInput() contracts.ThonnasJobInput {
	return UserCountActivityInput{}
}

func (j *UserCountJob) Execute(ctx context.Context, input contracts.ThonnasJobInput) (contracts.ThonnasJobResult, error) {
	j.logger.Info("Executing user count job")

	userCountInput := coerceUserCountInput(input)

	activity := NewUserCountActivity(j.mqttClient, j.cache, j.config)
	result, err := activity.Execute(ctx, userCountInput)
	if err != nil {
		j.logger.WithFields(map[string]interface{}{"error": err.Error()}).Error("User count job execution failed")
		return nil, err
	}

	j.logger.WithFields(map[string]interface{}{"user_count": result.UserCount}).Info("User count job completed successfully")
	return result, nil
}

func (j *UserCountJob) GetScheduleConfig() *contracts.ThonnasJobSchedule {
	return &contracts.ThonnasJobSchedule{
		CronExpression: "*/1 * * * *",
		Timezone:       "UTC",
		Enabled:        true,
		MaxRetries:     3,
		Timeout:        5 * time.Minute,
	}
}

var _ contracts.ThonnasJob = (*UserCountJob)(nil)

