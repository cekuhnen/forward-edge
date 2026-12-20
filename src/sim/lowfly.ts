// Low flying over the hills for the computer's helicopters (Hinds, the wingman, the scout):
// look along the way, hold height over the highest ground ahead, and slow down for a slope too
// steep to climb at speed, so none of them flies into a hill.

import { terrainHeight, type World } from './terrain';

/** It looks along its way every this many metres. */
const PATH_STEP = 40;

/**
 * The height to hold, `agl` over the highest ground (`over`: the ground, or solidHeight to clear
 * the trees too) within `reach` along `heading`, and the most speed that still lets one at height
 * `y` climb over each rise in time at `climb` m/s, never less than `slow`: slower toward a steep hill.
 */
export function clearPath(world: World, x: number, z: number, y: number, heading: number, agl: number, reach: number, climb: number, slow: number, over = terrainHeight): { wantY: number; maxSpeed: number } {
  const sx = Math.sin(heading), sz = -Math.cos(heading);
  let top = over(world, x, z);
  let maxSpeed = Infinity;
  for (let d = PATH_STEP; d <= reach; d += PATH_STEP) {
    const g = over(world, x + sx * d, z + sz * d);
    top = Math.max(top, g);
    const rise = g + agl - y;
    if (rise > 0) maxSpeed = Math.min(maxSpeed, Math.max(slow, (d * climb) / rise));
  }
  return { wantY: top + agl, maxSpeed };
}
