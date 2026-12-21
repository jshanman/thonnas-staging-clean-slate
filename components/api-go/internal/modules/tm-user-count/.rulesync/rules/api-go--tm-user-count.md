---
root: false
targets: ["*"]
globs:
  - "components/api-go/**"
---

# api-go--tm-user-count

Real-time user count module for Go API. Tracks active users via MQTT last-will-testament pattern.

**Root:** `components/api-go/internal/modules/tm-user-count`

**Strategies:** `comms.mqtt`, `observe.realtime`

## Lifecycle Context
- **Requirements:** [review](../../../../../docs/thonnas-prompts/planning.requirements.review.md)
- **Coding:** [verify](../../../../../docs/thonnas-prompts/coding.verify.md)

