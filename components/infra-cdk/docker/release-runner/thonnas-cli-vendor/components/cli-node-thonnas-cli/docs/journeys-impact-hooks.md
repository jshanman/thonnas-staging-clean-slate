# Authoring a `journeys-impact` hook

A marketplace package or component maintainer can contribute additional impact-detection logic
to `thonnas journeys impact` beyond the built-in AST/`owned_paths` baseline, without any core
CLI code changes.

## Declaring a hook

Add a `journeys-impact` entry to `thonnas["config.thonnas.handlers"]` in your
`thonnas-package.json`:

```json
{
  "thonnas": {
    "config.thonnas.handlers": {
      "journeys-impact": {
        "scope": "component-local",
        "technique": "lexical",
        "speed_hint": "fast",
        "handler": "journeys-impact-hook.js#check"
      }
    }
  }
}
```

- **`scope`**: `"component-local"` — your hook only runs when the diff touches a file inside
  your own component/module/lib directory. `"project-wide"` — your hook always runs when
  eligible (see `--include-hooks` below), regardless of what the diff touches.
- **`technique`**: `"lexical"` | `"syntactic"` | `"semantic"` — descriptive only, never used to
  gate execution.
- **`speed_hint`**: `"fast"` | `"moderate"` | `"slow"` — descriptive only today; informs future
  UX warnings and inclusion defaults.
- **`handler`**: `"path/to/file#exportName"`, resolved relative to your unit's own directory —
  same spec format `dbmigrate-thonnas`'s handler declaration uses.

## Writing the handler

```javascript
exports.check = (payload) => {
  // payload: { projectRoot, unitPath, changedFiles, allJourneys }
  const touched = payload.changedFiles.some((f) => f.includes('billing'));
  return { touchedJourneyIds: touched ? ['billing.checkout'] : [] };
};
```

- **`payload.changedFiles`**: file paths touched by the diff (already scoped to your own
  directory when `scope: "component-local"`).
- **`payload.allJourneys`**: the full list of declared journeys already discovered — use this
  instead of re-scanning `thonnas-journeys.json` files yourself.
- Return `{ touchedJourneyIds: string[] }` — journey ids your hook flags as impacted. These
  merge into the report's `detected_by` map, attributed to your unit's own key.
- Optionally return `coveredFiles: string[]` (a subset of `payload.changedFiles`) — files your
  hook accounts for. The baseline scan runs before hooks and cannot know a hook will claim a
  file, so without this a file covered only by your hook still appears in the report's
  `undeclared` list. Listed files are removed from `undeclared`. Omit it to leave `undeclared`
  untouched.

## Execution semantics

- Each hook runs with a **10-second timeout** and an independent try/catch — a failing or
  timed-out hook degrades to "no contribution from this hook" and is recorded in the (internal)
  failed-hooks list; it never crashes the overall command, unless `--strict` is passed.
- Hooks run in parallel.

## `--include-hooks`

- **`all`**: every declared hook is eligible. `component-local` hooks still only execute if
  the diff touches their own directory; `project-wide` hooks always execute when eligible.
- **`component-scoped`**: only `component-local` hooks are eligible at all — `project-wide`
  hooks are skipped entirely, regardless of footprint. This is `thonnas test impacted`'s
  default, limiting exposure to cheap, local hooks on the fast-iteration path.
- **`none`**: no hooks run; baseline-only (AST containment + `owned_paths`).

`thonnas journeys impact` defaults to `all`; `thonnas test impacted` defaults to
`component-scoped`.

## `--strict`

By default, a failing or timed-out hook silently degrades (the rest of the report is
unaffected). Pass `--strict` to `thonnas journeys impact` to make any hook failure/timeout
propagate as a command failure (nonzero exit) instead.

