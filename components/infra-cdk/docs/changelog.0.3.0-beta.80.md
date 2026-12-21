## 0.3.0-beta.80

- Rebuilt from the merged local beta (2026-11-28). Recent changes:
  - fix(infra-cdk): a failure whose resource cannot be read is a regression, not a known gap
  - docs(infra-cdk): fidelity report, committed 1.0.338 copy, notes on repeat runs
  - feat(infra-cdk): emulator-validate, known gaps registry, fidelity report and the RDS emulator workaround
  - chore: bump version to 0.3.0-beta.80 [skip cicd]
  - fix(cicd): correct the publish-pipeline fix -- single file, decoupled from the broken dogfood job
  - fix(cicd): add the missing marketplace build/pack/publish pipeline
  - fix(infra-cdk): the start hook also fails on a missing build when INFRA_CDK_TARGET=aws-emulator
  - fix(infra-cdk): start hook path handling on Windows, prepare tests independent of the selection variable

