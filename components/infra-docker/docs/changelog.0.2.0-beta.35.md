## 0.2.0-beta.35

Changes in this version:

- feat: inject secrets from the active secret manager at start (FEAT-018 phases 4-5)
- fix(compose): drop depends_on edges to templates that define no service named after the instance
- fix(compose): a template that names its own services renders unchanged instead of failing depends_on injection

Published to the local marketplace for the 0.7.0 workshop test; no other changes.

