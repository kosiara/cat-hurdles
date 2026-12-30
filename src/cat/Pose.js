// Abstract cat pose: pure joint angles (radians) and body offsets (metres).
// CatAnimator writes poses; a rig (GLB or procedural) maps them onto its own
// bone hierarchy. Keeping this abstract lets both rigs share one animator.

export function makeLegPose() {
  return { hip: 0, knee: 0, ankle: 0 };
}

export function makePose() {
  return {
    bodyY: 0,        // vertical offset of the whole body (bounce / squash)
    bodyPitch: 0,    // + = nose down
    bodyRoll: 0,     // + = lean right (lane switching)
    spineCurl: 0,    // + = arch/hunch upward, - = stretched hollow back
    neckPitch: 0,
    headPitch: 0,
    headYaw: 0,
    tailCurl: 0,     // + = tail raised
    tailSway: 0,     // lateral tail offset
    tailWave: 0,     // phase of travelling wave along tail segments
    legs: {
      FL: makeLegPose(), FR: makeLegPose(),
      BL: makeLegPose(), BR: makeLegPose(),
    },
  };
}

const LEG_KEYS = ['FL', 'FR', 'BL', 'BR'];
const JOINT_KEYS = ['hip', 'knee', 'ankle'];
const SCALAR_KEYS = [
  'bodyY', 'bodyPitch', 'bodyRoll', 'spineCurl', 'neckPitch',
  'headPitch', 'headYaw', 'tailCurl', 'tailSway', 'tailWave',
];

/** out = out + (target - out) * t, per field. */
export function lerpPose(out, target, t) {
  for (const k of SCALAR_KEYS) out[k] += (target[k] - out[k]) * t;
  for (const leg of LEG_KEYS) {
    for (const j of JOINT_KEYS) {
      out.legs[leg][j] += (target.legs[leg][j] - out.legs[leg][j]) * t;
    }
  }
  return out;
}
