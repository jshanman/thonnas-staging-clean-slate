/**
 * The plain refusal of a gated-off path, per feature (FEAT-005 AC-15.2). These are the same words the marketplace uses
 * (`monetization-gates/feature-unavailable.error.ts`), kept here so the CLI can refuse before it calls the server. When the refusal comes
 * from the server its own message is shown instead.
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import type { MonetizationFeature } from './decisions';

export const FEATURE_MESSAGES: Readonly<Record<MonetizationFeature, string>> = {
  revenue_share: 'The Thonnas subscription path is not available right now. Choose a free package or try again later.',
  pay_on_install: 'Paying for a package at install is not available right now. Choose a free or included package, or ask the publisher for another option.',
  subscribe_on_install: 'Subscribing to a package at install is not available right now. Choose a free or included package, or ask the publisher for another option.',
  pay_on_deploy: 'Paying for a package at the first production deploy is not available right now. Choose a free or included package, or ask the publisher for another option.',
  subscribe_on_deploy: 'Subscribing to a package for production use is not available right now. Choose a free or included package, or ask the publisher for another option.',
};

export const GENERIC_UNAVAILABLE_MESSAGE = 'This path is not available right now. Choose a free package or try again later.';

