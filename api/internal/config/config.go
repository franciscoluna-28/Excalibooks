package config

import "os"

type Config struct {
	DatabaseURL   string
	Port          string
	DefaultUserID string
}

func Load() Config {
	return Config{
		DatabaseURL:   getenv("DATABASE_URL", "postgres://excalibooks:excalibooks@localhost:5432/excalibooks?sslmode=disable"),
		Port:          getenv("PORT", "8080"),
		DefaultUserID: getenv("DEFAULT_USER_ID", "local"),
	}
}

func getenv(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
