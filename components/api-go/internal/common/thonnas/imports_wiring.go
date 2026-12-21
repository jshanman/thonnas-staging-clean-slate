package thonnas

import (
	// Register observe.logging.structured-style ThonnasLogger wiring (LoggerBuild).
	_ "thonnas/api-go/internal/common/logger"
	// Register cache.redis ThonnasCache provider wiring.
	_ "thonnas/api-go/internal/modules/tm-cache-redis"
)
