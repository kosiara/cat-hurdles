// Global gameplay / world constants shared across modules.

export const LANE_COUNT = 5;
export const LANE_WIDTH = 1.5;          // metres between lane centres
export const TRACK_HALF_WIDTH = (LANE_COUNT * LANE_WIDTH) / 2;

// X position of a lane centre (lane 0 = leftmost).
export function laneX(lane) {
  return (lane - (LANE_COUNT - 1) / 2) * LANE_WIDTH;
}

export const TILE_LENGTH = 50;          // environment tile length (m)
export const TILES_BEHIND = 2;          // tiles kept behind the cat
export const TILES_AHEAD = 6;           // tiles kept ahead of the cat

// The world is shifted back by WORLD_SHIFT whenever the cat passes it,
// keeping float precision high during endless runs.
export const WORLD_SHIFT = 500;

/** Modes that run as a 400m race against AI opponents. */
export const isRaceMode = (mode) => mode === 'race' || mode === 'meteor';

export const GRAVITY = -22;             // gameplay gravity for the cat (snappy)
export const PHYS_GRAVITY = -9.81;      // physics gravity for debris (natural)

export const COYOTE_TIME = 0.12;        // s after leaving ground jump still allowed
export const JUMP_BUFFER = 0.18;        // s before landing a jump press is stored

export const HURDLE_BAR_HEIGHT = 0.62;  // top bar height (m)

export const STORAGE_KEY = 'hurdle-cats-save-v1';
