package config

import (
	"os"
	"strconv"
	"time"
)

type Config struct {
	DatabaseURL   string
	Port          string
	DefaultUserID string

	S3Endpoint        string
	S3Region          string
	S3AccessKeyID     string
	S3SecretAccessKey string
	S3Bucket          string
	S3UsePathStyle    bool
	S3PublicBaseURL   string

	ImageCleanupInterval time.Duration
	ImageCleanupGrace    time.Duration
}

func Load() Config {
	s3Endpoint := getenv("S3_ENDPOINT", "http://127.0.0.1:9000")

	return Config{
		DatabaseURL:   getenv("DATABASE_URL", "postgres://excalibooks:excalibooks@localhost:5432/excalibooks?sslmode=disable"),
		Port:          getenv("PORT", "8080"),
		DefaultUserID: getenv("DEFAULT_USER_ID", "local"),

		S3Endpoint:        s3Endpoint,
		S3Region:          getenv("S3_REGION", "us-east-1"),
		S3AccessKeyID:     getenv("S3_ACCESS_KEY_ID", "excalibooks"),
		S3SecretAccessKey: getenv("S3_SECRET_ACCESS_KEY", "excalibooks"),
		S3Bucket:          getenv("S3_BUCKET", "excalibooks"),
		S3UsePathStyle:    getenvBool("S3_USE_PATH_STYLE", true),
		S3PublicBaseURL:   getenv("S3_PUBLIC_BASE_URL", s3Endpoint),

		ImageCleanupInterval: getenvDuration("IMAGE_CLEANUP_INTERVAL", 48*time.Hour),
		ImageCleanupGrace:    getenvDuration("IMAGE_CLEANUP_GRACE", 24*time.Hour),
	}
}

func getenv(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func getenvBool(key string, fallback bool) bool {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	parsed, err := strconv.ParseBool(value)
	if err != nil {
		return fallback
	}
	return parsed
}

func getenvDuration(key string, fallback time.Duration) time.Duration {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	parsed, err := time.ParseDuration(value)
	if err != nil {
		return fallback
	}
	return parsed
}
