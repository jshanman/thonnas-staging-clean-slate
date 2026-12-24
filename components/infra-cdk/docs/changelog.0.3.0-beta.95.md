## 0.3.0-beta.95

Changes in this version:

- feat(release): keep release receipts per deploy slug. A slugged deployment stores its receipts under `/thonnas/{project}/{env}/releases/{slug}/{id}`; receipts of the unslugged env stay at `/thonnas/{project}/{env}/releases/{id}`
- feat(release): `release history` lists only the receipts of the deployment it is asked about (the slug from `--deploy-slug` or `THONNAS_DEPLOY_SLUG`)
- feat(release): `rollback` refuses a release id that belongs to another deploy slug or to the unslugged env
- feat(destroy): a full `infra destroy --deploy-slug <slug>` removes that deployment's release receipts (`.../releases/{slug}/*`), so a later deployment that reuses the slug starts with an empty history. The unslugged env keeps its receipts; a filtered destroy and a dry run remove nothing; a failure only warns
- feat(identity): the GitHub deploy role may delete slugged release receipts of its own env (`ssm:DeleteParameters` on `/thonnas/*/{env}/releases/*/*`). Existing roles get it from the next `infra apply` of the env
- feat(secrets): a slugged deployment inherits the env's secrets. Each secret is read from `{project}/{env}/{slug}/{component}/{name}` first, then from `{project}/{env}/{component}/{name}`; writes and deletes under a slug still touch only the slug's own secret. Credentials of managed data stores (`postgres`, `docdb`, `redis`, `search`) are never inherited
- feat(compose-host): a slugged compose host reads the env's `GIT_CLONE_PASSWORD` when the slug has none of its own. This changes the user data of slugged compose hosts only, so the next `infra apply` of an existing one replaces its instance

