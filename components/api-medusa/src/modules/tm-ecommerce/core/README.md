# tm-ecommerce core (engine-free)

The plan, trial, subscription-view and entitlement-projection domain of `tm-ecommerce`, over `@thonnas/contracts` ports. It imports **no** commerce engine (`@medusajs/*`, `@reorderjs/*`, `stripe`), no GrowthBook, no sibling module (`tm-user*`, `tm-events-*`) and nothing outside `core/` (spec `__tests__/agnosticism.spec.ts`, rules a to f, one mutant per import form).

## What is in it

| File | What |
|---|---|
| `plan/plan-rules.ts` | `createPlanRules(config)`: tiers, offers, handles, skus, prices, trial-day bounds, **from a `PlanCatalogConfig` the project supplies** (the core holds no tier or price) |
| `plan/plan-view.ts` | `planOf`, `bestPlan` over neutral `PlanFacts` (eligibility: active, past due, ending; ended or absent is not) |
| `plan/plan-service.ts` | `PlanSubscriptionService`: `read`, `startTrial`, `cancelAtPeriodEnd` over `PlanCatalogPort` and `PlanSubscriptionPort`; `factsOfSubscription` maps the contract statuses |
| `plan/trial-gate.ts` | the first-trial gate through a `FeatureFlagPort` (flag key and default are configuration) |
| `subscription/subscription-view.ts` | pure subscription view and event builders |
| (moved) | the entitlement-to-user-attributes projection now lives in the **api-nest slice** of this module, `components/api-nest/src/modules/tm-ecommerce/` (it needs the event consumer and `UserAttributesPort`, which api-medusa does not have; Phase 13, Q-6) |
| `tokens.ts`, `wiring.ts` | `PLAN_CATALOG_PORT`, `PLAN_SUBSCRIPTION_PORT`, `FEATURE_FLAG_PORT`; `createTmEcommerceCore(resolve, config)` stops with `MissingPortError` when a port is missing (never optional) |

## How a project uses it

```ts
const core = createTmEcommerceCore((token) => container.resolve(token), {
  catalog: /* PlanCatalogConfig: tiers, offers, handlePrefix, skuPrefix, currency, yearMonths, trialDays */,
  trialGate: { flagKey: 'revenue_share', defaultEnabled: true },
})
```

The adapter module (Phase 12, `tm-ecommerce-medusa`) supplies the two plan ports over Medusa and Reorder; the project supplies the flag port and the configuration.

## The projection moved

The entitlement-to-user-attributes projection is the **api-nest slice** of the module (`components/api-nest/src/modules/tm-ecommerce/`): see its own `README` there. It is off until the host binds `TM_ECOMMERCE_PROJECTION_ACTIVE` to `true`, in the same change that removes `tm-user`'s legacy consumer; it writes only names the real provider accepts and treats a deleted or unknown user as a no-op.

## Running the specs

The specs run in the host project's Jest with `@thonnas/contracts` resolved through the project's install; `@swc/jest` and isolated ts-jest do not type-check, so the host's test script also runs `tsc --noEmit` over `core/` (the `satisfies` assertions in `wiring.spec.ts` fail it when a port type drifts).

## Known limits

- The contract `startTrial` carries no per-user trial length; the length is the offer's `trialDays`.
- The contract subscription has no period start; `periodId` is anchored on the period end when a source has neither a start nor a renewal date.
- `trialUsed` over the contract means the user has a subscription.

