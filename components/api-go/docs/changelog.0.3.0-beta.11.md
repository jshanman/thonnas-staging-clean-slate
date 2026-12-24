## 0.3.0-beta.11

- `scripts/setup.sh`'s first `go mod download` is now `go mod download all`. Plain `go mod download`
  only records `/go.mod` hashes for the module's build list; it does not add the full content hash
  for a package nothing has imported yet, such as `scripts/aggregate-go-deps.go`'s own
  `golang.org/x/mod/modfile` import. On a fresh checkout that left `go.sum` incomplete, and the very
  next step (`go run scripts/aggregate-go-deps.go`) failed with "missing go.sum entry for module
  providing package golang.org/x/mod/modfile". `go mod download all` resolves every package the
  module needs, tool scripts included, so the aggregator always has what it needs to run.

