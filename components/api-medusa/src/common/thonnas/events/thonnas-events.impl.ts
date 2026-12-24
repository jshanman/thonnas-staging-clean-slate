// @intent api-medusa compiles CommonJS (Node16); @thonnas/contracts is ESM, so
// a type-only import needs an explicit resolution-mode attribute (TS1541).
import type { ThonnasEvents } from '@thonnas/contracts' with { 'resolution-mode': 'import' }
import { createAwsSnsPublishClient } from '../../../modules/tm-events-sns/aws-clients'
import { readTmEventsSnsConfig } from '../../../modules/tm-events-sns/config'
import { createSnsThonnasEvents } from '../../../modules/tm-events-sns/adapter'

/**
 * tm-events-sns implements comms.events.pub-sub for this project (SNS transport).
 */
// @intent Construct the SNS publisher once per process; reused by every getThonnasEvents() caller
let cached: Promise<ThonnasEvents> | undefined

export function createThonnasEventsImpl(): Promise<ThonnasEvents> {
  if (!cached) {
    cached = (async () => {
      const config = readTmEventsSnsConfig({ get: (key) => process.env[key] as never })
      const client = await createAwsSnsPublishClient(config)
      if (!client) {
        return {
          async publish() {
            return
          },
        }
      }
      return createSnsThonnasEvents(client, config)
    })()
  }
  return cached
}
