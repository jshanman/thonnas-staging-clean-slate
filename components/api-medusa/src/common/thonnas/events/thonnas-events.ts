// @intent api-medusa compiles CommonJS (Node16); @thonnas/contracts is ESM, so
// a type-only import needs an explicit resolution-mode attribute (TS1541).
import type { ThonnasEvents } from '@thonnas/contracts' with { 'resolution-mode': 'import' }
import { createThonnasEventsImpl } from './thonnas-events.impl'

// @intent Local noop avoids importing an ESM-only runtime value into this CJS-compiled file
function createLocalNoopThonnasEvents(): ThonnasEvents {
  return {
    async publish() {
      return
    },
  }
}

let cached: Promise<ThonnasEvents> | undefined

/**
 * Resolve the installed `comms.events.pub-sub` transport (e.g. tm-events-sns's SNS adapter),
 * or a safe noop when no transport module is installed. Callers that need to publish domain
 * events must go through this instead of importing any transport-specific module directly.
 */
// @intent Single generic wiring point so api-medusa/tm-ecommerce stay transport-agnostic
export function getThonnasEvents(): Promise<ThonnasEvents> {
  if (!cached) {
    cached = createThonnasEventsImpl
      ? createThonnasEventsImpl()
      : Promise.resolve(createLocalNoopThonnasEvents())
  }
  return cached
}

