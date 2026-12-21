#!/usr/bin/env bash
# @intent Bootstrap api-go deps only; config generation runs during thonnas build
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "[api-go setup] go mod download (toolchain + baseline modules for aggregate-go-deps)…"
# @intent Plain "go mod download" only records /go.mod hashes for the build list; it does not add the
# full content hash for a package nothing has imported yet (e.g. aggregate-go-deps.go's own
# golang.org/x/mod/modfile import), so go.sum is left incomplete and the next step fails with
# "missing go.sum entry". "all" forces every package in the module, tool scripts included.
go mod download all

echo "[api-go setup] go run scripts/aggregate-go-deps.go (merge go.mod.fragment into root go.mod)…"
go run scripts/aggregate-go-deps.go

echo "[api-go setup] go mod tidy…"
go mod tidy

echo "[api-go setup] go mod download…"
go mod download

echo "[api-go setup] done."

