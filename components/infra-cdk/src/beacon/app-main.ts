import { createBeaconApp, type BeaconAppConfig } from './app';

// @intent Entry point of `cdk --app "node dist/beacon/app-main.js"`; config arrives as JSON in THONNAS_BEACON_APP_CONFIG (no secret).
const raw = process.env.THONNAS_BEACON_APP_CONFIG;
if (!raw) {
  console.error('THONNAS_BEACON_APP_CONFIG is required');
  process.exit(1);
}
const config = JSON.parse(raw) as BeaconAppConfig;
createBeaconApp(config, process.env.CDK_OUTDIR).app.synth();

