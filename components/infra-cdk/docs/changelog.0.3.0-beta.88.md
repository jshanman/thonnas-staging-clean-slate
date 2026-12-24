## 0.3.0-beta.88

Changes in this version:

- fix: the packaged `thonnas-cicd.json` no longer carries this repository's own release steps (`build.version`, `compile`, `package`, `publish`) or its own `test` steps. Projects that install infra-cdk inherited them, so their generated pull-request and beta pipelines tried to build and publish `@thonnas/infra-cdk`. Those steps now live in a repo-root `thonnas-cicd.json` (the project file selects `contributions: root`); the packaged file keeps only the `validate` and `deploy` contributions consumers use. Consuming projects that copied the old steps should delete them.

