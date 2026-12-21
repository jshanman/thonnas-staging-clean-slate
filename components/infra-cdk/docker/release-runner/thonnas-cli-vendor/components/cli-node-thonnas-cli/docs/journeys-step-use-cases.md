# Journey step-level use cases and domains (FEAT-015)

Reference for the optional fields added to `thonnas-journeys.json` in FEAT-015, and the CLI behavior around them.
User-facing command docs live in the docusaurus `cli/commands/journeys.md`.

## Fields

| Field | Where | Meaning |
|-------|-------|---------|
| `steps[].use_case_ids` | journey step | Bare UseCase Names this step exercises. Subset of the journey's `use_case_ids`. |
| `use_cases` | top level | `{ "<Name>": { "domain": "<slug>" } }`: business domain of a UseCase (one domain per Name). |
| `domains` | top level, project-scope file only | Allow-list of domain slugs; unknown domains in `use_cases` warn. |

Domain slugs match `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`. Domain is a property of the UseCase (declare it in the
architecture use-case table and mirror it in `use_cases`); it is not stored on journeys or in `@usecase` tags.

## Validation (`thonnas journeys validate`)

| Category | Severity | Rule |
|----------|----------|------|
| `step-use-case-not-in-journey` | error | step id missing from the journey's `use_case_ids` |
| `duplicate-step-use-case` | error | same id twice in one step |
| `dead-step` | error | active journey, step id has zero `@usecase` references project-wide (replaces `dead-journey` for that name in that journey when one of its steps declares the name) |
| `use-case-domain-conflict` | error | one Name declared with different domains across loaded files |
| `domains-outside-project-scope` | error | `domains` declared in a non-project file |
| `unknown-domain` | warning | domain not in the project allow-list (only when one exists) |
| `journey-use-case-unused-by-steps` | warning | every step declares ids but a journey-level id is used by none |

Warnings are reported separately (`warnings` in `--json`) and never affect `ok` or the exit code.
`draft`/`deprecated` journeys skip the dead-step check, as they skip dead-journey.

Scoping: under `--component/--module/--lib`, `use_cases` domain conflicts are checked among the in-scope units only (a conflict with an out-of-scope file is not reported); the project `domains` allow-list is always read.

## Impact (`thonnas journeys impact`)

`touched_steps` and `touched_domains` are additive JSON keys, omitted when empty. Steps are reported only when the
change was detected through a `@usecase` tag on a touched declaration; `owned_paths`, hook and indirect detection never
report steps. `touched_domains` covers every tagged Name on touched declarations that has a declared domain, whether or
not a journey links it.

## Compatibility

Existing files are unaffected: output for files without these fields is byte-identical (guarded by
`test/integration/journeys-golden.test.ts`). Older CLIs strip the unknown keys silently (including extra keys inside a `use_cases` entry).

## Decorated members

A `@usecase` comment placed above a member's decorators (NestJS `@Post()` handlers, Angular members) is recognized as that member's leading comment (FEAT-015). A comment between the decorators and the member also works. Changes inside the decorator lines alone are still not attributed at declaration level (the declaration range starts at the member), so they fall back to `owned_paths`.

