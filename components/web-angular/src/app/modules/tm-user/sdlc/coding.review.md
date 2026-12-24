# Web-Angular/TM-User: Code Review Checklist

Review code changes touching the installed `tm-user` module for leftover starter/example-UI
content that should have been replaced or removed, per this module's `planning.tasks.draft.md`
guidance.

## Example-UI Leftovers (CRITICAL)

- [ ] **`pages/landing/**` no longer renders `tm-user`'s own generic "Users & Auth" showcase
  copy** in any phase that was meant to finalize the project's real navigation/branding — it's
  either genuinely restyled to the project's brand, or its route points somewhere the project
  actually uses.
- [ ] **No orphaned catalog registration**: if `example-ui/tm-user.example-ui.ts`'s
  `TM_USER_CATALOG_ENTRY` was removed from `bootstrap/tm-user.bootstrap.ts`'s
  `registerTmUserModule()`, the `example-ui/` file itself isn't left behind unimported (dead
  code masquerading as live config).
- [ ] **No new project-level "second home page"** left competing with a restyled
  `pages/landing/**` — if the project built its own separate landing page, `tm-user`'s own is
  either removed or verified unreachable, not both live.

**Flag as CRITICAL if:**
- A diff for a phase that finalizes the app's branding/navigation leaves
  `landingPath: '/tm-user'` still rendering the original unbranded showcase content with no
  change at all.
- `ExampleUiCatalogService.register(TM_USER_CATALOG_ENTRY)` is still called with no
  corresponding task/rationale for why the starter catalog screen is being kept.

## Behavior Preserved (CRITICAL)

- [ ] Any restyle of `pages/landing/**` is markup/CSS/content only — `AuthService` calls,
  guards, routing config, and any other logic the page reads from are unchanged by the diff.

**Flag as CRITICAL if:**
- The restyle diff also touches `AuthService`, `AuthGuard`/`GuestGuard`, or auth/profile service
  logic — that's a behavior change riding along with what should be a cosmetic-only swap.

## Real Module Code Untouched (IMPORTANT)

- [ ] `auth/**`, `entities/user/**`, `pages/profile/**` are unaffected by the example-ui
  cleanup — these are real, shipped module functionality, not starter content, and shouldn't be
  deleted or restructured as a side effect of removing `pages/landing/**`.

**Flag as IMPORTANT if:**
- A diff removes or restructures files outside `example-ui/`/`pages/landing/**` while claiming
  to be "example UI cleanup."

