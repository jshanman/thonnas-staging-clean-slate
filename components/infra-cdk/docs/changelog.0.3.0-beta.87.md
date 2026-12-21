## 0.3.0-beta.87

Changes in this version:

- fix: the GitHub OIDC trust policies (deploy and validate roles) use the numeric-id subject (`repo:<owner>@<id>/<repo>@<id>:...`) only when the repository has "use immutable subject" enabled. Otherwise GitHub issues the plain `repo:<owner>/<repo>:...` subject and a trust policy with ids rejected every real token. If the setting cannot be read (it needs repo admin access), the previous behaviour is kept.

