# `thonnas journeys coverage` (FEAT-015)

Reports how much of the code is linked to at least one `@usecase` and to at least one journey, per unit and project-wide, like a test-coverage report: percentages, thresholds, a baseline ratchet, JSON output and CI exit codes.

```bash
thonnas journeys coverage [--json] [--top <n>] [--component <key>] [--module <key>] [--lib <key>] [--include-libs]
  [--direct-only] [--threshold-use-case <pct>] [--threshold-journey <pct>]
  [--baseline [file]] [--write-baseline [file]] [--config <file>] [--waive] [-q]
```

## What is measured

The unit of measure is the **item**:

- every indexed declaration: functions, class methods and classes (the AST index), plus variable-bound arrow/function expressions (`const h = () => ...`, `export const h = function () {}`, `var f = ...`) and class property arrows;
- one **file-level item** for a file with no indexed declaration (for example only constants) and for languages the AST cannot parse (Go, Dart; they are listed as `unparsed_files`).

An item is **use-case-linked** when its leading comment carries `@usecase`, or, unless `--direct-only`, when an enclosing declaration does (a tagged class covers its methods; reported separately as `inherited_use_case`). A file-level item is linked when the file text contains a `@usecase`.

An item is **journey-linked** when a linked Name is in the journey-level or step-level `use_case_ids` of an **active** journey whose `owned_paths` (relative to that journey's own unit directory) match the file; a journey only claims files inside its own unit directory. Draft and deprecated journeys do not count.

Line figures are secondary: per file, the union of linked item ranges over the file's lines (file-level items cover the whole file).

Every source file belongs to its **nearest owning unit** (module before component before project). Files outside every unit form the `(unowned)` row, counted project-wide only. Installed libs are excluded unless `--include-libs` (or `--lib`). The `--component/--module/--lib` flags only choose which rows are reported; assignment always uses the full unit list.

Source selection is the same listing the validator's `@usecase` scan uses: `.ts .tsx .js .jsx .go .dart`; directories `test`, `tests`, `__tests__`, `node_modules`, `dist`, dot-directories and `*.test.* / *.spec.*` files are skipped. Defaults also exclude the directories `generated build out coverage test-workspace vendor` and the suffixes `.d.ts _test.go _test.dart`.

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | pass (or `--waive`) |
| 10 | a threshold was breached or coverage regressed against the baseline (breach `actual` values are reported with two decimals) |
| 11 | tool error: bad config, bad baseline, invalid journeys file, bad option value |

(1, 2, 3 and 124 are used by other commands.)

## Thresholds and baseline

`--threshold-use-case <pct>` / `--threshold-journey <pct>` apply to the project-wide figure. Per-unit thresholds come from the config. Rows with 0 items are skipped.

`--write-baseline [file]` records the current (unrounded) figures from an **unscoped** run (combining it with `--component/--module/--lib` is a tool error) and takes precedence over `--baseline`; `--baseline [file]` fails when any metric drops more than 0.05 percentage points below the baseline, project-wide or for a unit present in both. In a scoped run only the reported units are compared (the project-wide comparison is skipped with a note). A baseline records `direct_only` and `include_libs`; a run with a different mode skips the comparison with a note. Default file: the config `baseline`, else `project/journeys-coverage.baseline.json`. New and removed units are notes, not regressions; a baseline written with a different `--direct-only` is skipped with a note.

## Config: `thonnas-coverage.json` (project root, optional)

```json
{
  "exclude": ["fixtures", ".gen.ts", "src/*/legacy"],
  "thresholds": { "use_case_pct": 60, "journey_pct": 40, "per_unit": { "api": { "journey_pct": 50 } } },
  "baseline": "project/journeys-coverage.baseline.json"
}
```

`exclude` entries: a plain name is a directory name, an entry starting with `.` or `_` is a file suffix, an entry containing `*` or `/` is a glob against the path relative to the project root (`*` = any run of characters, so a directory such as `_generated` or `.cache` must be written as a glob like `src/_generated/*`, and a single file as its path). Flags override the file. Unit keys in `per_unit` are the folder names (`project` for the project unit); when two units would share a key (two modules named `auth` in different components) the modules are keyed `<component>/<module>`. A `per_unit` key that matches no unit is a tool error (exit 11), so a typo cannot silently disable a gate.

## JSON output (`schema_version: 1`)

Top-level keys, in order: `schema_version`, `generated_at`, `mode`, `summary`, `units`, `thresholds`, `baseline`, `breaches`. `summary` and each `units[]` row have: `key`, `name`, `kind`, `path`, `items`, `declaration_items`, `file_items`, `use_case_linked`, `direct_use_case`, `inherited_use_case`, `journey_linked`, `use_case_pct`, `journey_pct` (one decimal), `owned_paths_only_files` (files matching an active journey's `owned_paths` that hold no journey-linked item), `lines {total, use_case_linked, journey_linked, use_case_pct, journey_pct}`, `domains`, `uncovered_files` (top N by items, lines, path), `unparsed_files`. Rows and keys are sorted; two runs differ only in `generated_at`.

`domains` (AC-5.4): items linked to a Name that has a declared domain, grouped by domain with `items`, `journey_linked`, `journey_pct`; `(uncategorized)` for tagged items whose Name has no domain; `(untagged)` (items only) for items with no tag. An item touching Names of several domains counts once in each.

## Limits

- Only TypeScript/JavaScript declarations are AST-indexed; inline route callbacks and `export default () =>` are not items (the file falls back to a file-level item when it has no other declaration). Go and Dart are file-level.
- A comment above a member's decorators leads that member; `const x = 1, y = () => 2` shares one tag.
- Percentages mix declaration items and file-level items; `declaration_items` and `file_items` are reported separately, and the line figures give a size-weighted view.

