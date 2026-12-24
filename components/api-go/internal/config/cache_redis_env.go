package config

// CacheEnvFromTmRedis maps the installable cache module config block into cfg.Cache shape.
// Added with @thonnas/tm-cache-redis install; noop baseline uses cfg.Cache directly in provider.go.
func CacheEnvFromTmRedis(c *Config) CacheConfig {
	r := c.TmCacheRedis
	return CacheConfig{
		Dialtimeout:     r.Dialtimeout,
		Enabled:         r.Enabled,
		Host:            r.Host,
		Maxretries:      r.Maxretries,
		Maxretrybackoff: r.Maxretrybackoff,
		Minidleconns:    r.Minidleconns,
		Minretrybackoff: r.Minretrybackoff,
		Poolsize:        r.Poolsize,
		Pooltimeout:     r.Pooltimeout,
		Port:            r.Port,
		Provider:        r.Provider,
		Readtimeout:     r.Readtimeout,
		Writetimeout:    r.Writetimeout,
		Password:        r.Password,
	}
}

