// @intent api-medusa compiles CommonJS (Node16); @thonnas/contracts is ESM, so
// a type-only import needs an explicit resolution-mode attribute (TS1541).
import type { ThonnasEvents } from '@thonnas/contracts' with { 'resolution-mode': 'import' }

/**
 * Default IMPL hook: `undefined` so `getThonnasEvents()` falls back to a local noop.
 * Component-owned (not an installer patch target itself, but installers patch THIS file).
 * A `comms.events.pub-sub` module (e.g. `@thonnas/tm-events-sns`) overwrites this exact file
 * at install time to export a concrete factory instead of `undefined`.
 */
// @intent Stable undefined IMPL until an installer wires a real transport
export const createThonnasEventsImpl: (() => Promise<ThonnasEvents>) | undefined = undefined

