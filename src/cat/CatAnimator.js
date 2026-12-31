import { makePose, lerpPose } from './Pose.js';

// Procedural feline motion. Builds a target pose each frame from the cat's
// movement context (state, speed, air velocity, lean) and smooths the live
// pose toward it. States: idle | crouch | run | air | land.
//
// The run cycle is a rotary gallop: back pair strikes first, spine flexes
// with the stride, front pair reaches during the suspension phase, and the
// tail trails with a travelling wave for balance.

export class CatAnimator {
  constructor(rig) {
    this.rig = rig;
    this.pose = makePose();
    this.target = makePose();
    this.phase = 0;          // gallop phase (radians)
    this.idleTime = 0;
    this.landTimer = 0;      // squash timer after touchdown
    this.stumbleTimer = 0;
    this.gaitAmp = 1;        // breed gait: big cats swing their legs further
    this.strideScale = 1;    // ...and take longer, slower strides
  }

  /** Per-breed gait scale (Maine Coon ~1.4, small sleek cats ~0.95). */
  setGait(amp = 1) {
    this.gaitAmp = amp;
    this.strideScale = Math.sqrt(amp);
  }

  triggerLand(hardness) {
    this.landTimer = 0.12 + hardness * 0.1;
    this._landHard = hardness;
  }

  triggerStumble(strength) {
    this.stumbleTimer = Math.min(0.6, 0.25 + strength * 0.35);
  }

  /**
   * ctx: {
   *   state: 'idle'|'crouch'|'run'|'air',
   *   speed: m/s, vy: vertical velocity (air), lean: -1..1 lane lean,
   *   strideLen: metres per gallop cycle,
   * }
   */
  update(dt, ctx) {
    const t = this.target;
    this.idleTime += dt;
    if (this.landTimer > 0) this.landTimer -= dt;
    if (this.stumbleTimer > 0) this.stumbleTimer -= dt;

    switch (ctx.state) {
      case 'crouch': this._poseCrouch(t); break;
      case 'run':    this._poseRun(t, ctx, dt); break;
      case 'air':    this._poseAir(t, ctx); break;
      default:       this._poseIdle(t); break;
    }

    // Lane-switch banking on top of any state.
    t.bodyRoll += (ctx.lean ?? 0) * 0.3;
    t.headYaw += (ctx.lean ?? 0) * 0.25;
    t.tailSway += (ctx.lean ?? 0) * -0.8; // tail counterbalances the lean

    // Landing squash & recovery.
    if (this.landTimer > 0) {
      const k = this.landTimer / 0.2;
      t.bodyY -= 0.08 * k * (1 + (this._landHard ?? 0));
      t.spineCurl += 0.35 * k;
      t.legs.FL.knee += 0.7 * k; t.legs.FR.knee += 0.7 * k;
      t.legs.BL.knee += 0.5 * k; t.legs.BR.knee += 0.5 * k;
    }

    // Stumble wobble after clipping a hurdle.
    if (this.stumbleTimer > 0) {
      const w = Math.sin(this.idleTime * 34) * this.stumbleTimer;
      t.bodyRoll += w * 0.5;
      t.headPitch += 0.4 * this.stumbleTimer;
      t.bodyPitch += 0.25 * this.stumbleTimer;
    }

    // Blend speed: fast enough to feel responsive, slow enough to look soft.
    const blend = Math.min(1, dt * (ctx.state === 'air' ? 10 : 14));
    lerpPose(this.pose, t, blend);
    this.rig.applyPose(this.pose);
  }

  _reset(t) {
    const fresh = makePose();
    Object.assign(t, {
      bodyY: 0, bodyPitch: 0, bodyRoll: 0, spineCurl: 0, neckPitch: 0,
      headPitch: 0, headYaw: 0, tailCurl: 0, tailSway: 0, tailWave: 0,
    });
    for (const leg of ['FL', 'FR', 'BL', 'BR']) Object.assign(t.legs[leg], fresh.legs[leg]);
  }

  _poseIdle(t) {
    this._reset(t);
    const s = this.idleTime;
    t.bodyY = Math.sin(s * 1.8) * 0.008;              // breathing
    t.spineCurl = 0.05 + Math.sin(s * 1.8) * 0.02;
    t.tailCurl = 0.35 + Math.sin(s * 0.9) * 0.1;      // lazily raised tail
    t.tailSway = Math.sin(s * 0.6) * 0.35;
    t.tailWave = s * 1.2;
    t.headPitch = Math.sin(s * 0.4) * 0.06;
    t.headYaw = Math.sin(s * 0.27) * 0.2;             // looking around
  }

  _poseCrouch(t) {
    // Ready stance at the start line: a normal standing cat, just slightly
    // loaded. (Deep sprinter crouches twist the skinned rig into sitting on
    // its haunches, so keep the joints close to neutral.)
    this._reset(t);
    const s = this.idleTime;
    t.bodyY = -0.035;                                  // subtle dip
    t.spineCurl = 0.08;
    t.neckPitch = -0.05; t.headPitch = -0.05;          // eyes up the track
    t.tailCurl = -0.05;
    t.tailSway = Math.sin(s * 7) * 0.12;               // twitchy focus
    t.tailWave = s * 5;
    for (const leg of ['FL', 'FR']) { t.legs[leg].knee = 0.12; }
    for (const leg of ['BL', 'BR']) { t.legs[leg].knee = 0.18; t.legs[leg].ankle = 0.08; }
  }

  _poseRun(t, ctx, dt) {
    this._reset(t);
    const stride = Math.max(1.2, (ctx.strideLen ?? 2.2) * this.strideScale);
    this.phase += (ctx.speed / stride) * Math.PI * 2 * dt;
    const p = this.phase;
    // Amplitude grows with speed, scaled by the breed's gait.
    const amp = Math.min(1, ctx.speed / 10) * this.gaitAmp;

    // Rotary gallop: hind pair drives (slightly out of phase), front pair
    // catches half a cycle later.
    const hindA = 0.95 * amp;
    const frontA = 0.85 * amp;
    t.legs.BL.hip = Math.sin(p) * hindA;
    t.legs.BR.hip = Math.sin(p - 0.45) * hindA;
    t.legs.BL.knee = Math.max(0, Math.sin(p + 1.9)) * 1.15 * amp;
    t.legs.BR.knee = Math.max(0, Math.sin(p - 0.45 + 1.9)) * 1.15 * amp;
    t.legs.BL.ankle = Math.sin(p + 2.6) * 0.4 * amp;
    t.legs.BR.ankle = Math.sin(p - 0.45 + 2.6) * 0.4 * amp;

    const q = p + Math.PI + 0.5;
    t.legs.FL.hip = Math.sin(q) * frontA;
    t.legs.FR.hip = Math.sin(q - 0.4) * frontA;
    t.legs.FL.knee = Math.max(0, Math.sin(q + 2.1)) * 1.0 * amp;
    t.legs.FR.knee = Math.max(0, Math.sin(q - 0.4 + 2.1)) * 1.0 * amp;
    t.legs.FL.ankle = Math.sin(q + 2.8) * 0.35 * amp;
    t.legs.FR.ankle = Math.sin(q - 0.4 + 2.8) * 0.35 * amp;

    // Spine gathers and extends once per stride; body bobs twice.
    t.spineCurl = Math.sin(p + Math.PI / 2) * 0.28 * amp;
    t.bodyY = Math.abs(Math.sin(p)) * 0.055 * amp;
    t.bodyPitch = Math.sin(p + 0.9) * 0.07 * amp;

    // Neck/head stay level-ish (cats stabilize their gaze).
    t.neckPitch = -t.spineCurl * 0.5;
    t.headPitch = -t.bodyPitch * 0.8;

    // Tail streams behind with a travelling wave.
    t.tailCurl = 0.05 + Math.sin(p + 2.2) * 0.12 * amp;
    t.tailSway = Math.sin(p * 0.5) * 0.1;
    t.tailWave = p * 0.9;
  }

  _poseAir(t, ctx) {
    this._reset(t);
    const vy = ctx.vy ?? 0;
    // rise: -1 (falling fast) .. +1 (rising fast)
    const rise = Math.max(-1, Math.min(1, vy / 7));

    if (rise > 0) {
      // Launch: fully stretched, hollow back, hind legs trailing.
      t.spineCurl = -0.3 * rise;
      t.bodyPitch = -0.28 * rise;                      // nose up
      t.legs.FL.hip = 1.1; t.legs.FR.hip = 1.0;        // forepaws reach ahead
      t.legs.FL.knee = 0.25; t.legs.FR.knee = 0.3;
      t.legs.BL.hip = -1.0; t.legs.BR.hip = -0.95;     // hind legs extended back
      t.legs.BL.knee = 0.15; t.legs.BR.knee = 0.2;
      t.tailCurl = -0.25;
    } else {
      // Descent: arched spine, forepaws rotating down to meet the ground,
      // hind legs tucking under.
      const f = -rise;
      t.spineCurl = 0.35 * f;
      t.bodyPitch = 0.22 * f;                          // nose down
      t.legs.FL.hip = 0.9 - 1.3 * f; t.legs.FR.hip = 0.85 - 1.25 * f;
      t.legs.FL.knee = 0.2 + 0.4 * f; t.legs.FR.knee = 0.25 + 0.4 * f;
      t.legs.BL.hip = -0.9 + 1.5 * f; t.legs.BR.hip = -0.85 + 1.45 * f;
      t.legs.BL.knee = 0.2 + 0.8 * f; t.legs.BR.knee = 0.25 + 0.8 * f;
      t.tailCurl = 0.3 * f;
    }
    t.tailWave = this.idleTime * 4;
    t.tailSway = Math.sin(this.idleTime * 8) * 0.15;   // balancing flicks
    t.neckPitch = -t.bodyPitch * 0.7;
    t.headPitch = -t.bodyPitch * 0.6;
  }
}
