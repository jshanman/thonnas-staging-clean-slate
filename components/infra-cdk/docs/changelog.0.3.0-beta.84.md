## 0.3.0-beta.84

Changes in this version:

- chore: remove noVerifyReason (FEAT-018)
- fix: git clone verify treats 403 as could-not-verify (FEAT-018 phase 7, P19)
- fix: AccessDenied on legacy secret ids reads as absent (FEAT-018 phase 5 review)
- feat: aws-secrets-manager provider degrades on failed reads and works against loopback emulators (FEAT-018 phase 5)
- docs(infra-cdk): guides use thonnas config set-secret
- test(infra-cdk): make verify-script tests stable under parallel load
- fix(infra-cdk): narrow git auth-failure detection in verify script
- feat(infra-cdk): declare guide/verify on user-provided config and secrets
- feat(infra-cdk): guides and verify scripts for user-provided config (FEAT-018)
- ci: drop deploy stage from infra-cdk's own beta pipeline; skip identity.assume with a warning when no role ARN

Published to the local marketplace for the 0.7.0 workshop test; no other changes.

