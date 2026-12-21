# Built-in provider "preferences"

The config resolver supports a built-in **preferences** provider that reads values from JSON files under `project/preferences/`.

## File location

For an import with provider `preferences`, the resolver looks at:

- `projectRoot/project/preferences/{key}.json`

The `{key}` is determined by the import context:

- **Module imports** (from a module's thonnas-config.json): `{module.key}` (e.g. `tm-session-lifecycle`)
- **Component imports** (from component root config): `{component.key}` (e.g. `api-nest`)
- **CLI preferences**: `thonnas-cli` (component key `cli-node-thonnas-cli` maps to `thonnas-cli.json`)

## Usage

Add an import with `provider: "preferences"` (or `provider: { key: "preferences" }`):

```json
{
  "imports": [
    {
      "name": "TM-SESSION-LIFECYCLE-LLM-PREFS",
      "provider": "preferences",
      "description": "LLM preferences for session lifecycle"
    }
  ]
}
```

The resolver reads `project/preferences/tm-session-lifecycle.json` (when the import is in the `tm-session-lifecycle` module's thonnas-config.json) and looks for a key `TM-SESSION-LIFECYCLE-LLM-PREFS`. The value must be a JSON object or primitive; it is serialized to JSON when written to the component's `.env` file.

## Value format

The value at the key in the preferences file can be:

- A **JavaScript object** — serialized to JSON string when resolving
- A **primitive** (string, number, boolean) — converted to string

Example `project/preferences/tm-session-lifecycle.json`:

```json
{
  "TM-SESSION-LIFECYCLE-LLM-PREFS": {
    "model": "claude-sonnet-4",
    "temperature": 0.7,
    "maxTokens": 4096
  }
}
```

## CLI default preferences

The CLI's own preferences file is at `project/preferences/thonnas-cli.json`. It is created by `thonnas init` with defaults. This replaces the previous `.thonnas/preferences.json` location.

