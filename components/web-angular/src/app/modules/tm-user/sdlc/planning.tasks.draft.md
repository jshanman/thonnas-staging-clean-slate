# Web-Angular/TM-User: Task Draft Guidance

When a phase's scope touches the installed `tm-user` module (web-angular), include tasks that
replace this module's starter/example content with the installing project's own styling and
navigation — never ship `tm-user`'s own placeholder UI as-is in a real project.

## Example-UI Replacement (CRITICAL)

`tm-user` ships two things that are explicitly starter scaffolding, not finished product UI,
and both are wired in **unconditionally** on install (no opt-out flag exists):

- `example-ui/tm-user.example-ui.ts` — registers a `TM_USER_CATALOG_ENTRY` into the app-wide
  `ExampleUiCatalogService` (via `bootstrap/tm-user.bootstrap.ts`'s `registerTmUserModule()`),
  giving the module a generic tile in a cross-module "starter catalog" screen.
- `pages/landing/landing.component.{ts,html,scss}` — the page that catalog entry actually
  points to (`landingPath: '/tm-user'`): generic "Users & Auth" showcase chrome (eyebrow label,
  heading, description paragraph, sign-in/register or "Edit profile" block, wrapped in a shared
  `<app-module-list-link>` back-to-catalog link) — not the installing project's own brand.

`thonnas-package.json`'s `thonnas.example_ui` block already declares `"removable": true` — this
is the module's own, pre-existing signal that the above is meant to be stripped or replaced on
install, not a new requirement invented here.

- [ ] **A task exists to remove or restyle `pages/landing/**`** to the installing project's own
  branding/content, OR to redirect `landingPath` to a real page the project already has (e.g. a
  profile page, a dashboard, a branded home page) — never left rendering tm-user's own generic
  showcase copy in a shipped app.
- [ ] **A task exists to remove the `ExampleUiCatalogService.register(TM_USER_CATALOG_ENTRY)`
  call** in `bootstrap/tm-user.bootstrap.ts` (or to leave it only if the installing project has
  deliberately kept its own cross-module starter catalog screen — state which, explicitly, don't
  leave it unaddressed either way).
- [ ] **`example-ui/tm-user.example-ui.ts` itself is either deleted or kept only if still
  imported by a catalog registration the project intentionally retains** — an orphaned,
  unimported copy left in the tree is a sign this was missed, not resolved.
- [ ] Real module code — `auth/**`, `entities/user/**`, `pages/profile/**`, routing/guards/
  services — is **not** touched by this cleanup; only the catalog-entry/landing-page starter
  content above is in scope.

**Flag as CRITICAL if:**
- A phase that finalizes the project's own navigation/branding has no task addressing
  `pages/landing/**` or the catalog registration at all.
- A task proposes deleting/rewriting real auth or profile module code under the banner of
  "cleaning up example UI" — scope creep past the actual starter-content boundary.

## Scope of the Swap (IMPORTANT)

Restyling `pages/landing/**` in place (content/markup/CSS only, reusing the installed module's
own standalone component and routing) is the expected, normal customize-in-place pattern for
this ecosystem — the same approach already used for `tm-user`'s register/login pages elsewhere.
This is not a module-boundary violation; it's editing an installed module's own cosmetic
surface, not its behavior.

- [ ] The replacement task is scoped to content/markup/styling (or redirecting `landingPath`
  elsewhere) — it does **not** change `AuthService`, guards, routing logic, or any other
  behavioral code the landing page happens to read from (e.g. `currentUser$`-driven sign-in
  state).
- [ ] If the project instead builds a wholly separate, project-level landing/home page and wants
  `tm-user`'s own `pages/landing/**` simply unreachable, the task says so explicitly (dead-code
  removal or a redirect) rather than leaving two competing "home" pages installed silently.

**Flag as IMPORTANT if:**
- The example-ui cleanup task is missing from the task file for a phase that otherwise finalizes
  the project's primary navigation/branding.
- A task bundles the example-ui swap with an unrelated behavior change to auth/profile code,
  instead of keeping it a scoped, cosmetic-only change.

