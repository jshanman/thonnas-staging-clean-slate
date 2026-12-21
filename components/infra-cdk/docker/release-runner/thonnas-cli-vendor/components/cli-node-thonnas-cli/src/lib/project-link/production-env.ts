/**
 * Which environment names count as production for the deploy gate and for the gates refresh.
 *
 * @usecase Project@1.0.0
 * @action authorize_deploy
 */

// @intent Say whether an environment name is production (`prod` too, any case)
export function isProductionEnv(env: string): boolean {
  const e = env.trim().toLowerCase();
  return e === 'production' || e === 'prod';
}

