LOCAL_DATABASE_URL ?= postgres://excalibooks:excalibooks@localhost:5432/excalibooks?sslmode=disable

.PHONY: generate migrate-up migrate-down run build test

generate:
	go tool oapi-codegen -config oapi-codegen.yaml openapi/openapi.yaml

migrate-up:
	go tool goose -dir migrations postgres "$(LOCAL_DATABASE_URL)" up

migrate-down:
	go tool goose -dir migrations postgres "$(LOCAL_DATABASE_URL)" down

run:
	go run .

build:
	go build ./...

test:
	go test ./...
