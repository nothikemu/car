import { clamp } from '../core/math';
import { RoadPath, closeLoop, straight, turn } from './road-path';

/** A one-way highway carriageway: four lanes, a narrow shoulder on the left and a full one on the right. */
export const LANES = 4;
export const LANE_WIDTH = 3.65;
export const SHOULDER_LEFT = 1.5;
export const SHOULDER_RIGHT = 3;

/** Lateral position of the pavement edges. */
export const ROAD_LEFT = -(LANES * LANE_WIDTH) / 2 - SHOULDER_LEFT;
export const ROAD_RIGHT = (LANES * LANE_WIDTH) / 2 + SHOULDER_RIGHT;

/**
 * Length of one road piece. The 12 m lane-line pattern and the 2 m asphalt tile both divide it, so every piece starts
 * its pattern afresh and distances in the shader stay small and exact.
 */
export const CHUNK = 120;

/** Lane 0 is the leftmost. */
export function laneCenter(lane: number): number {
  return (lane - (LANES - 1) / 2) * LANE_WIDTH;
}

export function nearestLane(lateral: number): number {
  return clamp(Math.round(lateral / LANE_WIDTH + (LANES - 1) / 2), 0, LANES - 1);
}

/** About 13.7 km: a 3.6 km straight for top speed, then a run of sweeping bends back. */
export function createHighway(): RoadPath {
  return new RoadPath(
    closeLoop(
      [
        'free',
        turn(98, 520, 150),
        straight(340),
        turn(70, 420, 120),
        straight(220),
        turn(-60, 480, 130),
        'free',
        turn(90, 520, 150),
        straight(480),
        turn(-52, 680, 190),
        straight(320),
        turn(66, 620, 170),
        straight(580),
        turn(78, 800, 220),
        straight(820),
        turn(70, 520, 150),
      ],
      CHUNK,
    ),
  );
}

/** Where to put a car that is lost: the middle of the nearest lane, facing along the road. */
export function poseOnRoad(path: RoadPath, x: number, z: number): { x: number; z: number; heading: number } {
  const { s, lateral } = path.project(x, z);
  return path.offsetAt(s, laneCenter(nearestLane(lateral)));
}
