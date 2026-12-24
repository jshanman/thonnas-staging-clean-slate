## 0.3.0-beta.27

- Fixed the `@thonnas/contracts` `file:` dependency path (in `package.json`, `src/common/package.json` and the lockfile): it pointed at `dist/node/0.1.0`, a version directory that no longer exists under the installed `arch-thonnas` lib (now ships its CJS contracts pack at `dist/node/0.2.2`). A fresh `thonnas install` + Docker build failed outright with `Cannot find module '@thonnas/contracts'` (26 TS2307 errors) because npm silently couldn't resolve the stale path.

