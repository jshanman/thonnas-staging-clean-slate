# infra-docker 0.2.0-beta.40

- Local derived URLs use the port this checkout's instance published, not the container default.
- Derived endpoint URLs include the deploy slug, matching the domains infra apply creates.
- Keeps the beta.39 fix: secrets declared by installed modules reach their containers (now in git).

