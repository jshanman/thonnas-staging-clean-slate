# sdk-thonnas — Package guideline catalog

This is the single catalog behind the `sdk-thonnas-*` stage commands. Each stage command embeds the
subset relevant to it; this file is the full list with stable IDs so reviews, tasks and verification
results can cite `G-05`, `M-02`, etc.

**Audience:** developers building a thonnas **component**, **module**, **lib** or **strategy** to
publish. Every statement below is a hard **shall** for the package under development.

## Applicability tags

| Tag | Package kind | Naming prefix that the package shall use for its env vars and secrets |
|---|---|---|
| `[C]` | component | the **component key** |
| `[M]` | module | the **module key** |
| `[L]` | lib | the **lib name** |
| `[S]` | strategy (defined by any package, usually a lib) | n/a |

Where an item says `[C M L]`, the kind-specific wording (paths, prefixes) is spelled out in the item.
A statement tagged for one kind shall **not** be enforced on another kind. Items tagged `[x]` mark
a deliberate extension beyond the source guidelines (see the last section).

## Strategy guidelines `[S]`

- **S-01** A strategy shall have a name / key aligned with the thonnas strategy taxonomy.
- **S-02** A strategy shall define its injectable services as TypeScript interfaces / types where it
  has injectable services, fixing method naming and argument signatures. The TypeScript interface is
  the source of truth for the strategy's thonnas contract; every other language's implementation of
  that signature shall be code-generated from it.
- **S-03** A strategy shall declare the config and secret names, and the value formats, that any
  implementation must match.
- **S-04** A strategy shall carry AI-optimized notes on when to use it and when not to use it, written
  for architecture planning.

## Shared guidelines for component, module and lib

### Contracts, config and secrets

- **G-01** `[C M]` The package shall use thonnas contracts, injected via dependency injection, for
  every side effect and for every strategy it does not own. It shall not contain custom duplicate
  implementations of anything that has a thonnas strategy plus thonnas contract counterpart.
  - `[C]` The component shall ship noop implementations of the contracts it consumes.
  - `[M]` The module shall rely on the host component's built-in noop or a wired implementation, and
    shall not take a hard dependency on a provider component (e.g. a user module that sends email
    shall use the `notification.email` strategy and contract, not depend on an emailer component).
- **G-02** `[C]` The component shall import the thonnas contract lib for its language.
- **G-03** `[C M L]` The package shall have no dangling or orphaned env var references. Env vars
  shall be declared in `thonnas-config.json` with `imports`, `exports` and infra derivations. Env var
  names shall be prefixed with the component key `[C]`, module key `[M]` or lib name `[L]`. When a
  dependency requires a non-compliant name, the thonnas-formatted name shall be `clonedTo` the
  required name (e.g. a lib needing `PORT`: `{key}_PORT` clonedTo `PORT`, declared under internals,
  exports or imports as appropriate).
- **G-04** `[C M]` The package shall have no dangling or orphaned secrets. Secrets shall follow the
  `thonnas-secrets.json` standards and conventions, named with the component key `[C]` or module key
  `[M]` prefix. A non-compliant required name shall be fed by a thonnas-formatted secret name
  `clonedTo` it (e.g. `{key}_PASSWORD` clonedTo `PASSWORD`).
- **G-05** `[C M L]` The package shall export env vars and secrets according to the requirements of
  the `implemented_strategies` it declares.
- **G-06** `[C M L]` The package shall not hard code secrets.
- **G-07** `[C M L]` The package shall not require user-provided secrets that can be generated or
  reasonably retrieved by a script. A secret that genuinely cannot be generated (e.g. a third-party API
  key) shall be declared as a manual secret under the thonnas manual setup conventions (`[L]`
  plugin libs: with `secret`, `env_alias` and `validation`, L-12).

### Component-only structure rules `[C]`

- **C-01** The component shall be as component-agnostic as possible: it shall not hard code
  references to other components unless they are true dependencies, and shall prefer thonnas
  contracts and noop interfaces.
- **C-02** The component shall not depend on any thonnas module packages.
- **C-03** A component that is not meant to be modified inline when installed into a thonnas project
  or deployed as an app runtime shall be a thonnas **lib** instead. Decision test: if consumers are
  expected to edit its source, or modules plug into it, it is a component; otherwise it is a lib.
- **C-04** The component shall state whether it supports modules, and if so list the module path and
  the wiring file references.
- **C-05** The component's native package file (e.g. `package.json`) shall not contain dependencies
  for modules installed inside the component source. A module that needs a native dependency adds it
  when installed; the published component shall not carry it (unless the raw component code needs it
  with no modules installed). The component shall therefore provide a mechanism that extracts and
  aggregates native package dependencies from installed modules into its root native dependency file.
- **C-06** The component shall have a cicd lib or component so it can be published on merge.
- **C-07** The component shall ship a thonnas infra file (`thonnas-infra.json`) preconfigured for
  local, development, beta, stage and production, noting the minimal resources needed to run the
  service.
- **C-08** The component shall have docker-compose set up so it works with `infra-docker`.
- **C-09** The component shall work both as a folder matching its key and under a custom name
  (e.g. `api-nest` and `api-nest-custom-name` both work as the components path name).
- **C-10** The component shall work when multiple instances of it are installed into the same
  thonnas project, verified by an automated test.

### Component long-term value rules `[C]` (added after the component analysis; modules and libs follow in later passes)

Rules marked **(script)** are checked by `scripts/package-conformance.mjs` (see "Conformance script").
Authz is deliberately **not** required of components; use the authz contract where the component needs
it, but no rule enforces it.

**Upgrade safety (inline-installed code)**
- **C-11** The component shall declare its extension points (stable, documented) and which files are
  framework-owned and not meant to be edited. Renaming or removing an env var, secret, config key or
  strategy method shall be a semver-major change; the old name shall remain as a deprecated
  `clonedTo` alias for at least one minor release, with a migration note. The component shall ship a
  changelog per version (script) and pass an upgrade test: install the previous release, edit only
  declared extension points, upgrade, and expect no conflicts.

**Discovery and trust**
- **C-12** `thonnas-package.json` shall carry `description`, `implements_strategies`,
  `requires_strategies`, `provides`, `keywords`, `component_type`, language/framework and the min
  CLI version (script), plus short `when_to_use` / `when_not_to_use` fields. The component shall
  declare its journeys in `thonnas-journeys.json` with `use_case_ids` and package-scoped
  `owned_paths` so step-level coverage can be computed for consumers (script).
- **C-13** The component shall pass `package-conformance.mjs` through `scripts/test.conformance.sh`
  (`thonnas test --suite conformance`), configured under `thonnas.conformance` in
  `thonnas-package.json`; every waiver shall carry a reason.
- **C-14** The packed artifact (not repo source) shall pass a clean-slate test: pack, install into
  an empty thonnas project through the CLI, `config setup`, build, start, health check. Packed
  contents shall be allow-listed (no tests, caches, local paths or user-specific files) within a
  declared size budget.
- **C-15** Each consumed contract shall be tested with the noop and with a recording
  implementation. A component implementing a strategy shall ship that strategy's conformance tests
  so other implementers can reuse them. The noop-report script shall be tested against reality.
- **C-16** The component shall declare an SPDX license (script), pin dependencies with a lockfile,
  ship an SBOM, pass a license-compatibility scan, publish from cicd with provenance, have
  dependency update automation, publish a security contact (script) and a deprecation/sunset policy.
- **C-17** The component shall declare every outbound network destination it contacts
  (`thonnas.network_egress`, `[]` if none; script) and shall contain no undeclared telemetry.
- **C-18** The component shall be secure by default: containers run as non-root with pinned base
  images (script), no wildcard IAM in infra derivations, secure CORS and cookie defaults, no
  secrets or PII in logs or image layers, input validation at every boundary.

**Operability and observability**
- **C-19** The component shall use the health-checks contract with readiness and liveness, shut down
  gracefully, validate config at boot and fail fast with an error listing missing env vars, and
  expose timeouts, retries, backpressure limits, log level and kill switches as dynamic params with
  safe defaults.
- **C-20** The component shall ship a machine-readable manifest of the metrics it emits and the
  dynamic params it exposes (name, type, unit, default), and shall propagate trace/correlation ids.
- **C-21** Where `thonnas-db.json` applies, migrations shall be forward-compatible, seed data shall
  be separate from migrations, the component shall declare the data it owns, and it shall not read
  another component's tables.
- **C-22** Infra shall apply idempotently and destroy without orphans, tag and namespace resources
  per instance, take ports from config derivations so instances do not collide, and note per-env
  cost hints beside the minimal resources.

**Fit, tooling and docs**
- **C-23** Rules shall apply by `component_type` profile: infra components are exempt from
  runtime-only rules (start/stop scripts, runtime coverage); UI components shall add accessibility,
  i18n through the i18n contract, and bundle-size budgets.
- **C-24** Scripts shall run on Windows Git Bash/WSL, macOS and Linux with LF endings, a shebang, no
  GNU-only flags and no heredoc-quoting assumptions (script: line endings, shebang).
- **C-25** Setup scripts shall be idempotent (run twice, no diff); the generated dir shall be
  rebuildable from source alone; `thonnas ai sync` shall be idempotent.
- **C-26** README tables of env vars, secrets, strategies and metrics shall be generated from, or
  tested against, `thonnas-config.json`, `thonnas-secrets.json` and `thonnas-package.json`.
- **C-27** A component implementing a strategy that has per-stage rules shall ship them under
  `.rulesync/strategies/{key}/rules/`.
- **C-28** Prompts shall be versioned, with at least one scripted golden-path scenario showing that
  AI following them produces compliant code; `sdk-thonnas-apply-learnings` is the feedback path.

### Discovery metadata `[C M L]` (convention: `docs/package-metadata-convention.md`)

These items apply to every package kind; kind-specific emphasis is noted. They are fully specified
for components now and shall be carried into the module and lib passes (modules: many use cases,
journeys and actors, `installable_into`, extension points; libs: the technical need and strategies
they satisfy). Templates: `templates/package-metadata/`. Checked by `CF-DISCOVERY` (script).

- **D-01** The package shall ship `project/docs/package-meta/` with `overview.md`, `use-cases.md`,
  `when-to-use.md` and `search-queries.md`, plus `journeys.md` and `actors.md` whenever
  `thonnas-journeys.json` declares journeys (components usually have few). The pack step shall
  include these files in the published artifact.
- **D-02** `overview.md` shall carry a plain one-sentence `summary` (≤ 200 chars), ≥ 3 `aliases`
  (alternate names for the package) and ≥ 3 `keywords`, with no unfilled template placeholders.
- **D-03** Every use case shall have a stable id, a name, an honest `Coverage` (full / partial /
  planned), ≥ 2 alternate wordings phrased as a planner would state the need, synonyms, and what it
  does **not** cover.
- **D-04** Every journey in `thonnas-journeys.json` shall have a `journeys.md` block with ≥ 2
  alternate wordings and covered / not-covered steps; every `use_case_ids` entry shall resolve to a
  use case, and `journeys.md` shall not describe journeys the package does not declare. Journeys
  describe the published package only.
- **D-05** Every actor shall have an id, type, name and ≥ 2 alternate names, and journeys shall
  reference only defined actors.
- **D-06** `when-to-use.md` shall contain non-empty sections: use when; do not use when (each
  bullet naming the alternative as `→ use \`key\`` where one exists); prerequisites and host
  requirements; combines well with; common confusions; questions a planner should answer; and
  extension points (component, module).
- **D-07** `search-queries.md` shall list ≥ 3 queries the package should match and ≥ 2 near-miss
  queries it should not (with the right package where known), usable as golden relevance tests.
- **D-08** All aliases and wordings shall be genuine paraphrases of the same intent, ≤ 80 characters
  each, free of duplicates, and ≤ 60 in total (no keyword stuffing, no baiting with other packages'
  names).
- **D-09** `thonnas-package.json` ids, `thonnas-journeys.json` ids, `@usecase` annotations and the
  metadata files shall stay consistent; changing any id is a breaking metadata change (C-11).
- **D-10** The package shall re-review its metadata whenever its strategies, use cases or journeys
  change, and `sdk-thonnas-apply-learnings` shall treat a mis-match found during real use (the right
  package not surfaced, or a wrong one surfaced) as a lesson that updates these files.
- **D-11** `--preview-search` output (aliases, tags, attributes, body size) shall be reviewed before
  each release; shall package search later add actor or alternative filters, this metadata is
  already the source.
- **D-12** The search-index-side mapping (read the files; fill `aliases`, extend `body`, add
  `use_cases`/`actors`/`alternatives`/`combines_with` attributes; run `search-queries.md` as golden
  tests) is a dependency outside this lib and is tracked as an open item.

### Conformance script

`scripts/package-conformance.mjs` (Node ≥ 20, no dependencies) performs the static checks marked
**(script)** plus env/secret reference integrity (G-03, G-06), prefix checks, infra environments
(C-07), strategy/prompt/overview docs presence (G-08..G-10), noop script presence (G-20), contract
strategy declarations (G-26), module-package dependencies (C-02), project-scoped journeys (G-23),
Docker hygiene, and lib layout, profile, assets, surface, namespacing, dependencies, plugin and strategy checks
(L-01..L-13). It is invoked by the package's own `scripts/test.sh` or
`scripts/test.conformance.sh` (template: `templates/package-test/test.conformance.sh`), so
`thonnas test` / `thonnas test --suite conformance` runs it. Configuration (`strict`, `skip`,
`allow_env`, `waivers[{id, reason}]`) lives in `thonnas-package.json` under `thonnas.conformance`.
It is a sdk-thonnas tool, not a project-user CLI command. Runtime gates (coverage, per-env deploy,
multi-instance, custom name, clean-slate install, security/malware scans, upgrade test) remain in
`sdk-thonnas-verify`.

### Module-only structure rules `[M]`

- **M-01** The module shall be able to contain code in multiple languages targeting multiple
  components.
- **M-02** If the module has native package dependencies, a fragment native package dependency file
  shall exist in the place and format the containing component expects.
- **M-03** The module shall be installable into multiple instances of the same component name in one
  project (e.g. a `tm-metrics-signoz` module with an `api-nest` module code path installed into
  several `api-nest` instances) with no conflicts, verified by an automated test.

### Module long-term value rules `[M]` (added after the module analysis)

A module's **units** are its per-component code paths
`components/{component-key}/{module-path}/{module-name}/`. Unit-level rules (config, secrets,
prompts, scripts, native fragment) apply to each unit; package-level rules (manifest, journeys,
discovery metadata, cicd) apply once. The env-var / secret prefix is the module key **without** the reserved
`tm-` marketplace prefix (module `tm-user-count` → `USER_COUNT_`).

- **M-04** **Host compatibility.** The module shall declare `supported_components`,
  `installs_into_component_types` and a host version range per supported component
  (`optionalDependencies`/`peerDependencies`) (script), and shall be tested against the minimum
  supported and the latest host version. Patch validation (`scripts/validate-module-dist-patches.sh`)
  is a release gate.
- **M-05** **Wiring and install round trip.** Wiring shall be minimal, declarative and idempotent,
  confined to declared wiring files (script: a wiring file per unit). The module shall declare the
  allow-list of host paths it touches (its blast radius) and a test shall verify nothing else
  changes. Install → uninstall → reinstall shall leave the host byte-identical; uninstall shall not
  silently drop module data; two modules wiring the same hook shall be detected.
- **M-06** **Instance and namespace isolation.** DI tokens, route prefixes, queue/topic names, cache
  key prefixes, table/collection names, log fields and metric names shall be namespaced by module key
  (and instance where instances can differ), so M-03 holds.
- **M-07** **Module gate.** The module shall expose an enable/disable gate through dynamic params
  (a scope gate per the dynamic-params strategy: `{feature}__module_{key}__gate`) with a safe
  default, as a per-module kill switch and A/B control.
- **M-08** **Data ownership and portability.** The module shall own its data namespaced by module key,
  not write to other modules' data, access storage only through the storage strategy contracts and
  declare supported engines; migrations shall be reversible or forward-compatible; seed data shall be
  separate and labeled.
- **M-09** **Config and dependency collisions.** Config fragments shall live under the module key and
  never override host keys. Native dependency fragments shall be checked for version conflicts with
  the host, shall not leak dev dependencies and shall pass the license scan. A test shall merge two
  modules' fragments and expect no collision.
- **M-10** **Module-to-module dependencies.** The module shall prefer strategy contracts over module
  dependencies. A real module dependency shall be declared with a version range, be acyclic, and have
  a documented load order and a test (script warns on any `tm-*` dependency).
- **M-11** **Degradation matrix.** The docs shall state module behaviour under a noop versus a real
  contract, and install shall verify the host provides (or noops) every required strategy.
- **M-12** **Public surface.** Exported interfaces, API routes (versioned, OpenAPI fragment) and
  events emitted/consumed shall be declared with schemas. UI modules shall also use the i18n
  contract, ship route fragments and meet accessibility requirements.
- **M-13** **Business metrics catalog.** The module shall define its business events and metrics
  (e.g. `user.signup.start`) with names and definitions in the manifest alongside the technical
  metrics manifest (C-20).
- **M-14** **Footprint and blast-radius declaration.** The module shall declare startup cost, memory,
  added indexes, new endpoints and new network egress.
- **M-15** **Naming.** The `tm-` prefix is reserved for marketplace modules; the module key shall
  match its directory names and `thonnas-package.json` at every unit and shall not collide with
  project-local module names (script).
- **M-16** **Multi-language parity.** Code paths for different languages shall share test vectors,
  with the TypeScript contract as the source of truth.
- **M-17** **Reference host.** The module repo shall define how it obtains a host to run and test in
  (a pinned minimum-supported host component installed as a dev dependency). A storage strategy
  contract is the only permitted infrastructure dependency (clarifies G-01).
- **M-18** **Extension points.** The module shall declare its extension points and likely
  customizations and ship `sdlc/planning.architecture.review.md` describing the real
  extension mechanisms (custom attributes, hooks, config); consumer plan-arch reads it to write the
  extension plan (script). C-11's upgrade-safety rules apply, with the upgrade test run against a
  modified host.
- **M-19** **Carried over from components**, with "module unit" substituted for "component":
  C-11 (upgrade safety), C-13 (conformance script), C-14 (clean-slate install from the packed
  artifact into the reference host), C-15 (noop/recording contract tests), C-16 (supply chain),
  C-17 (egress), C-18 (secure by default), C-19 (operability and tunable resilience params), C-20
  (metrics/params manifest), C-24 to C-28. C-21 is covered by M-08; C-22 and C-23's infra parts do not
  apply, but C-23's UI profile does (M-12).
- **M-20** **Module discovery emphasis.** Modules are found by business capability. The module shall
  describe many use cases with alternate wordings, declare journeys with honest covered/not-covered
  steps and actors with alternate names, derive `installable_into` from `supported_components`, and
  name the extension points consumers will customize (D-01..D-12).

### Lib-only structure rules `[L]`

A lib is installed read-only under `.thonnas/libs/{lib-key}`: consumers cannot patch it, so its
public surface (exported assets, commands, rules, scripts and their flags, generated file names,
strategy keys, contract exports) is its API, and anything consumers need to vary must be a
documented hook or config. A lib's **profile** (L-02) decides which rules and gates apply.

- **L-01** **Layout.** The repo root shall be a thonnas **project** package (G-15: root
  `thonnas-package.json` with `package_type: "project"`, `thonnas-cicd.project.json`, `project/`,
  `.github/`, README) and the lib package shall live in `{repo}/lib/` with its own
  `thonnas-package.json` (`package_type: "lib"`), `thonnas-cicd.json`, and every shipped asset
  (`.rulesync`, `docs`, `scripts`, `templates`, `spec`, code). Nothing shipped lives outside `lib/`;
  publisher helper scripts that are not shipped live in `{repo}/scripts` (script).
- **L-02** **Profile.** The lib shall declare its profile in `thonnas.lib_profile` (default derived
  from `lib_type`: `architecture`→architecture, `sdk`/`sdlc`→process, `cicd`/`mobile-dist`→tooling,
  `ai-provider`→plugin, anything else→runtime). New `lib_type` values need a documented profile.
  Profiles and the gates that replace line coverage (G-21):
  - **architecture** (contracts, specs, strategies): L-08.
  - **process** (rules, commands, prompts): asset validation (L-07), golden path (L-15).
  - **tooling** (scripts, generators run in pipelines): L-09, L-10, golden fixtures.
  - **plugin** (loaded by the CLI at runtime): L-12.
  - **runtime** (shared code imported by components/modules): coverage > 90%, G-26 injection.
- **L-03** **Exported-asset integrity.** Every path in `exported_assets` shall exist and be
  non-empty, nothing shall ship that is not listed (pack allow-list, C-14), and each asset group shall
  state who consumes it (rulesync, docs, scripts, templates, spec, runtime entry) (script).
- **L-04** **Public-surface semver.** The lib shall commit a public-surface snapshot
  (`docs/public-surface.json`: command, skill and rule names, script files, strategy keys, contract
  exports, generated file names). Removing or renaming anything in it is a **major** change; changes
  within a major are additive only; a deprecation (documented, still working) shall last at least one
  minor before removal. CI shall diff the snapshot against the previously published version (script
  checks that the snapshot exists and has no drift with `--write-surface` to refresh it).
- **L-05** **Namespacing.** Command, skill, rule and script names shall carry the lib key as a prefix
  unless the lib owns a canonical name declared in `thonnas.canonical_names`. A test shall install the
  lib next to the other installed libs, run `thonnas ai sync` for every AI target, and expect no
  collisions and valid output (script checks command, skill and rule prefixes).
- **L-06** **Dependency discipline.** Lib dependencies shall use version ranges (never `latest`, `*`
  or empty), be acyclic, and shall not include components or modules. The lib shall keep a small
  install size and dependency footprint and document why each dependency exists (script).
- **L-07** **Asset validation.** Rule and command files shall have valid frontmatter (name,
  description, targets), relative links shall resolve, JSON assets shall parse and validate against
  their schema, command names shall be unique, shell scripts shall use LF and a shebang, and
  `thonnas ai sync` shall succeed on a fixture project (script covers all but the sync).
- **L-08** **Architecture and strategy libs.** Every `spec/strategies/*.json` shall parse and be keyed
  per the taxonomy (unique, dotted, lowercase) with a doc in `spec/strategies/docs/{key}.md`
  (S-04) (script). Per-language contract packages shall be generated from the TypeScript source with a
  drift check (S-02). Every contract shall ship a noop, a recording test double and a conformance kit,
  contract changes shall pass the L-04 snapshot diff, and the supported contract-to-component version
  window shall be documented.
- **L-09** **Tooling libs.** Scripts and generators run in pipelines with secrets, so: no
  network-fetching postinstall and no `curl | bash`; downloaded binaries verified by checksum;
  generated workflows use a least-privilege `permissions` block and pinned action SHAs; scripts fail
  loudly with documented exit codes, are idempotent, support `--help`, `--dry-run` and `--json`, and
  never log secrets; generators are deterministic with a `--check` drift mode and fixture-based golden
  tests.
- **L-10** **Declared outputs.** A lib that writes outside `/.thonnas/libs/{lib-key}/generated` shall
  list the paths in `thonnas.writes[]` (for example `.github/workflows`), shall write only inside
  marker blocks or files it owns, and shall provide a `--check` mode that fails on drift.
- **L-11** **Doctor and platform support.** The lib shall declare a complete `thonnas.doctor`
  (engines, env vars, fixes) and a minimum CLI version, state the platforms it supports, and have CI
  verify them (Windows with Git Bash, macOS, Linux) whenever it ships scripts (script: scripts imply
  `engines` and doctor).
- **L-12** **Plugin libs.** A plugin lib (for example `ai-provider`) shall declare the plugin API
  version it is compatible with, validate the exports of its runtime entry against that API, declare
  secret inputs with `secret`, `env_alias` and `validation` (this is the pattern for G-07 manual
  secrets), make its init hook idempotent, and pass the shared conformance suite of its plugin kind
  (script checks that the declared runtime entry exists).
- **L-13** **AI-context budget.** Rules a lib marks always-applied cost tokens in every consumer
  session: each shall carry a justification, the lib's always-applied total shall stay within a
  declared budget (default 8 KB, script warns), each stage-scoped rule shall carry its stage tags, and
  the lib shall state precedence against other libs' rules where they overlap.
- **L-14** **Tested recipes.** Usage recipes and examples in docs shall be runnable and covered by a
  doc test, and labelled as examples (G-11).
- **L-15** **Prompt golden path.** A process lib shall prove with a scripted fixture (`thonnas ai
  sync` plus one sample feature through its stages) that its commands and rules produce the expected
  artifacts (C-28).
- **L-16** **Lib discovery emphasis.** Libs are found by the technical need and by the strategies
  they implement. `implements_strategies` is the primary match key (plan-arch resolves a strategy to a
  component or lib); `provides`, `domain` and `lib_type` shall be filterable facets; use-case
  wordings shall describe the need in pipeline and tooling terms ("publish a mobile beta build",
  "validate CI workflows", "sync AI rules for several tools") (D-01..D-12).
- **L-17** **Lifecycle.** The lib shall document its deprecation and sunset policy and the minimum
  CLI version per release line.
- **L-18** **Carried over from components and modules**, with "lib asset" substituted for
  "component": C-11 (upgrade safety, stricter here per L-04), C-13 (conformance script), C-14
  (clean-slate install of the packed artifact), C-15 (noop and recording tests where the lib has
  contracts), C-16 to C-18 (supply chain, egress, secure defaults), C-20 (metrics manifest for
  runtime libs), C-24 to C-28. C-21 to C-23 do not apply to libs.

### Docs, prompts and AI context

- **G-08** `[C M L]` The package shall have a very concise, AI-optimized overview doc in root AI
  context, under the `.rulesync` thonnas standards, explaining its responsibilities and capabilities
  (`[C]` of this component; `[M]` of this component + module path; `[L]` of this lib) with an index
  list of every strategy doc it implements.
- **G-09** `[C M L]` The package shall have one AI-optimized doc per implemented strategy, giving
  concise examples of how AI can interact with, extend or evolve that strategy within the package
  (`[M]` within the component + module path); location, name and format shall follow the thonnas
  standard for strategy implementation docs.
- **G-10** `[C M L]` The package shall ship thonnas prompts with minimal but very important notes on
  how AI should interact with it during each sdlc-thonnas lifecycle phase. The files live in the
  top-level `sdlc/` folder (`sdlc/{stage}.{phase}.md`, phases `draft`, `review`, `verify`; role guidance in
  `sdlc/roles/{role}/{stage}.{phase}.md` with an optional `ROLE.md`), declared as
  `thonnas.exported_assets.sdlc: ["sdlc"]`. The legacy `docs/thonnas-prompts/` location is read as an alias
  and reported by `CF-SDLC`. `sdlc/publish.md` is the final stage (after every phase of a feature is done) and
  `sdlc/learnings.prompt-improvements.md` a stage-level file. Conformance
  checks shape only (names, role ids, stubs); the marketplace shows stage and role coverage against the
  reference set `docs/sdlc-guidance-set.v1.json` (`--sdlc-coverage` prints it). Spec:
  `thonnas-cli/project/docs/sdlc-guidance-convention.md`.
  - `[C]` e.g. during plan-arch.draft or plan-tasks: how to implement a controller or service, inject
    config, etc. Also: code review rules by language and framework, and notes on running service,
    unit, integration and e2e tests.
  - `[M]` one set per component + module path, with the same content (phase notes, code review rules
    by language/framework, how to run service/unit/integration/e2e tests).
  - `[L]` thonnas sdlc guideline files that clue AI on the rules relevant to each stage.
- **G-11** `[C M]` Example code or data shall be clearly labeled. The package's thonnas prompts for
  plan-req etc. shall state that examples are only a reference for how to write code for the package
  and shall be disabled or removed once the real project scope is provided by the thonnas project
  user.
- **G-12** `[C M L]` The package shall have a useful but concise README, optimized for AI and usable
  by humans.
- **G-13** `[C M L]` The package shall have manual setup steps documented according to thonnas manual
  setup conventions.

### thonnas-* files, repo layout and scripts

- **G-14** `[C M L]` All `thonnas-*` files shall comply with the file shapes / schemas of the
  referenced thonnas min CLI version: `[C]` `thonnas-cicd.json`, `thonnas-infra.json`,
  `thonnas-config.json`, `thonnas-secrets.json`, `thonnas-package.json` (and its lock),
  `thonnas-db.json` if relevant, `thonnas-ai.json` if relevant. `[M L]` the same set as applicable.
- **G-15** `[C M L]` The root of the repo shall be a thonnas project for the package, with cicd root
  and project files that publish the package to the thonnas marketplace.
- **G-16** `[C M L]` Generated files shall go under, and be gitignored at:
  - `[C]` `/components/{component-name}/generated`
  - `[M]` `/components/{component-key}/{module-path}/{module-name}/generated`
  - `[L]` `/.thonnas/libs/{lib-name}/generated`
- **G-17** `[C M L]` The package shall have appropriate setup, build, start and stop scripts by env,
  only when needed.
- **G-18** `[C M L]` Helper scripts for the package project shall go under `/scripts`. Scripts included
  in the installed package for thonnas project users shall go under:
  - `[C]` `components/{component-name}/scripts`
  - `[M]` `/components/{component-key}/{module-path}/{module-name}/scripts`, for each component key
    that needs the helper
  - `[L]` `{libs-path}/{lib-name}/scripts`
- **G-19** `[C M]` The package shall have a gitignore that ignores vendor or lib files that shall not
  be committed (`node_modules` or the language equivalent).
- **G-20** `[C M]` The package shall provide a standard thonnas script that reports which thonnas
  strategies are not implemented and still use the noop.

### Quality gates

- **G-21** `[C M L]` The package shall have > 90% test coverage, scoped by `component_type` profile
  (C-23), together with failure-injection and noop/recording contract tests (C-15). `[L]` Libs
  without runtime code (architecture, process profiles) meet the profile's asset-validation gates
  (L-02, L-07, L-08) instead of line coverage; tooling libs cover their scripts and golden fixtures.
- **G-22** `[C M L]` The package shall be able to run fully locally, with example seeded data if
  needed (`[M]` within its respective host components). Cloud-only dependencies shall be replaced by a
  named local substitute (e.g. `infra-localstack` or an emulator component). `[L]` Rules-only libs
  shall validate locally (asset validation plus a `thonnas ai sync` fixture).
- **G-23** `[C M L]` The package shall have high code coverage for its defined journeys, and `[C M]`
  for its related `@usecase` annotations, if any. Journeys shall be scoped to the published package
  code only (see "Journeys scope" in the stage commands).
- **G-24** `[C M L]` The package shall pass an automated test proving that its cicd script works and
  that it deploys to each environment in isolation.
- **G-25** `[C M L]` The package shall pass security review and open source malware scans.

### Observability and tuning contracts

- **G-26** `[C M L*]` **Core injectables.** The package shall inject the thonnas **logger,
  metrics, dynamic-params and operation-context** contracts at its boundaries (services, handlers,
  consumers, jobs, adapters at side-effect boundaries, strategy methods; pure functions are exempt),
  produce extensive logging and metrics, expose relevant parameters through dynamic params (to
  support A/B testing), and restore the operation context on every async boundary (event envelope,
  job run, pipeline run, outbound call), without concern for how the contracts are satisfied. Logs
  and metrics shall carry the correlation id from the context. (`*` Libs: only libs with runtime or
  tooling code. Runtime libs accept all four through parameters rather than importing globals;
  tooling and plugin libs make logger (stderr, or structured with `--json`) and operation context
  (run id from the environment) default and treat metrics and dynamic params as situational;
  architecture and process libs are exempt except for their generator scripts.)
- **G-27** `[C M]` **Archetype injectables.** In addition to G-26, the package shall inject the
  contracts its **injection profile** requires (table below), selected by `component_type` (modules:
  by the host's type of each unit).
- **G-28** `[C M L]` **Flags versus params.** A decision shall not be injected through both
  `FeatureFlagPort` and dynamic params. Gates and targeted values go through dynamic params;
  `FeatureFlagPort` is allowed only for OpenFeature-style legacy needs, with a stated reason. When a
  param resolves through an experiment, the package shall log or emit the exposure.
- **G-29** `[C M]` **Typed config.** Server-side runtimes shall read configuration only through one
  typed, boot-validated config object, never scattered environment reads (C-19).
- **G-30** `[C M L]` **Proposed contracts.** Where a profile lists a **gap** contract (clock /
  logical time, lock / lease, error reporter, analytics + consent, idempotency / dedupe, mobile device
  ports, HTTP client boundary) the package shall use the thonnas contract if it exists in the
  installed contract lib, and otherwise isolate the capability behind a small local interface named
  for the proposed contract and record the gap under open questions so it can be promoted.

### Injection profiles

Legend: **U** universal (G-26), **D** default for the archetype (G-27, required unless justified),
**S** situational (use when relevant), **–** not applicable. "gap" = no contract in the installed
`@thonnas/contracts` yet (G-30). Authz is situational everywhere and never enforced.

| Injectable | API | Subscriber / worker | Scheduled job | Web | Mobile / native | Reporting / ETL | DB / migration | Infra | Lib (runtime code) |
|---|---|---|---|---|---|---|---|---|---|
| Logger | U | U | U | U | U | U | U | D (scripts) | U |
| Metrics | U | U | U | U (client telemetry) | U | U | U | – | U |
| Dynamic params | U | U | U | U | U | U | S | – | U |
| Operation context | U | U | U | U | U | U | U | – | U |
| Health (`ThonnasHealth`) | D | D | D (last-success probe) | – | – | D (freshness) | D | – | – |
| Typed validated config | D | D | D | D | D | D | D | D | S |
| Events publish | D | D | S | – | – | S | – | – | S |
| Events consume | – | U (entry point) | – | – | – | S | – | – | – |
| Clock / logical time (gap) | D | D | U | S | S | U | D | – | S |
| Lock / lease (gap) | S | D | D | – | – | D | U (migration lock) | – | – |
| Idempotency / dedupe (gap) | D (unsafe ops) | U | D | – | – | D | D | – | – |
| Error reporter (gap) | via logger | via logger | via logger | U | U | via logger | via logger | – | – |
| Localization | S | S | – | U | U | S | – | – | – |
| UI notifications | – | – | – | D | D | – | – | – | – |
| Analytics + consent (gap) | – | – | – | D | D | – | – | – | – |
| Mobile device ports (gap) | – | – | – | – | D | – | – | – | – |
| Authz | S | S | S | S (UI gating only) | S | S | – | – | – |
| Cache, email, search, commerce | S | S | S | – | – | S | – | – | S |

Archetype notes: **Subscribers** shall restore context per message, dedupe (at-least-once), and
expose retry/backoff/dead-letter/batch size as params, with lag/age/ack/retry/dead-letter metrics.
**Jobs** shall give each run its own context (run id, logical date), protect against overlap, expose
`enabled`/batch size/dry-run as params and emit duration, outcome and last-success metrics.
**Web and mobile** shall send trace parent to the backend, log experiment exposures, and (mobile)
expose a minimum-supported-version gate as a param. **Reporting/ETL** shall run on a logical date so
backfills are idempotent. **DB/migration** shall use a migration lock and separate plan from apply.
**Infra** shall plan before apply, apply idempotently and tag resources.

## Which stage enforces what

| Group | plan-req | plan-req-review | plan-arch | plan-arch-review | code-review | verify |
|---|---|---|---|---|---|---|
| S-01..S-04 | capture the strategy need | check captured | design / define | check design | check code + docs | check docs/codegen |
| G-01..G-05, C-01..C-05, M-01..M-02, L-01..L-03 | goals only | check goals | design | check design | check code | check by tooling |
| L-04..L-18 | deliverable reqs + profile | check | design (profile, surface, outputs) | check design | check files/code | conformance script + runtime gates |
| G-06, G-07 | non-functional req | check | design | check design | check code | secret scan |
| G-08..G-13 | deliverable reqs | check | design | check design | check files exist/accurate | check present |
| G-14..G-20, C-06..C-10, M-03 | deliverable reqs | check | design | check design | check files | check by tooling |
| C-11..C-28 | deliverable reqs | check | design | check design | check files/code | conformance script + runtime gates |
| G-21..G-25 | success criteria | check | test strategy | check test strategy | check tests | run gates |
| G-26..G-30 | requirement + metrics | check | design (injection map) | check injection map | check code | check by tooling |

## Open points (flagged, not blocking)

- The guidelines do not say how a **strategy** package is published; sdk stages treat a strategy as
  content of a lib (spec + contract doc) and apply L-* rules to that lib.
- G-26 reaches libs only where they have runtime or tooling code (see its wording).
- Lib discovery metadata (D-01) lives in `{lib}/project/docs/package-meta/` so it is packed; arch-thonnas
  keeps `project/` at the repo root, so the pack step and extractor must agree on which one ships.
- `thonnas.lib_profile`, `thonnas.canonical_names`, `thonnas.writes` and `docs/public-surface.json`
  are proposed manifest/file names that the CLI schema has to accept.
- The lib dependency on `@thonnas/cicd-github-actions` moved from the lib package to the repo-root
  project package (as in arch-thonnas); confirm consumers do not rely on it being installed with the lib.
- G-30 gap contracts are proposals to `arch-thonnas`; the profile table is the target, not yet fully
  satisfiable.
