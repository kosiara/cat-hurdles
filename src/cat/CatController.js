import * as THREE from 'three';
import { GRAVITY, COYOTE_TIME, JUMP_BUFFER, LANE_COUNT, laneX } from '../core/config.js';

// Kinematic player controller. The cat is NOT a physics body: forward motion,
// jumping and lane switching are integrated directly for crisp game feel
// (coyote time, jump buffering, variable jump height). Physics only applies
// to the hurdles it knocks over.

export class CatController {
  constructor(rig, animator, stats) {
    this.rig = rig;
    this.animator = animator;
    this.stats = stats;

    this.position = new THREE.Vector3(0, 0, 0);
    this.lane = Math.floor(LANE_COUNT / 2);
    this.speed = 0;            // forward m/s
    this.vy = 0;
    this.grounded = true;
    this.running = false;      // gates forward acceleration (pistol fired)
    this.frozen = true;        // pre-countdown: no movement
    this.menuIdle = true;      // frozen pose: true = relaxed idle, false = crouch

    this.coyoteTimer = 0;      // time since leaving ground
    this.bufferTimer = Infinity; // time since jump was pressed
    this.jumpHeld = false;

    this.stumbleSlow = 0;      // 0..1 speed penalty that decays
    this.boostTimer = 0;       // perfect-jump speed boost (trick mode)
    this.lateralVel = 0;
    this.lean = 0;
    // Shift multiplier; the Game lowers it in race mode so sprinting is an
    // overtaking edge against the AI field rather than double speed.
    this.sprintBoost = 2;

    // Collision capsule approximated as an AABB around the torso.
    this.halfExtents = new THREE.Vector3(0.16, 0.26, rig.bodyLength * 0.5);
    this.events = { jumped: false, landed: 0, laneChanged: 0, stepped: false };

    this._stridePhasePrev = 0;
  }

  /** Called when the starter pistol fires. */
  go() {
    this.frozen = false;
    this.running = true;
  }

  reset(startZ = 0) {
    this.position.set(laneX(this.lane), 0, startZ);
    this.speed = 0;
    this.vy = 0;
    this.grounded = true;
    this.running = false;
    this.frozen = true;
    this.stumbleSlow = 0;
    this.sprinting = false;
    this.lane = Math.floor(LANE_COUNT / 2);
    this.position.x = laneX(this.lane);
  }

  /** A hurdle clip or frontal hit. strength 0..1; returns the speed lost. */
  applyStumble(strength) {
    const effective = strength * (1 - this.stats.stumbleResist);
    const lost = this.speed * effective;
    this.speed -= lost;
    this.stumbleSlow = Math.min(1, this.stumbleSlow + effective);
    this.animator.triggerStumble(strength);
    return lost;
  }

  /** Temporary top-speed boost (perfect-jump reward). */
  boost(seconds) {
    this.boostTimer = Math.max(this.boostTimer, seconds);
  }

  /** Hard frontal hit: strong knockback instead of a freeze. */
  applyKnockback() {
    this.speed = Math.max(1.5, this.speed * 0.25);
    this.vy = Math.max(this.vy, 2.5);
    this.grounded = false;
    this.stumbleSlow = 1;
    this.animator.triggerStumble(1);
  }

  get bodyCenter() {
    return new THREE.Vector3(
      this.position.x,
      this.position.y + this.rig.hipHeight,
      this.position.z,
    );
  }

  update(dt, input) {
    const ev = this.events;
    ev.jumped = false; ev.landed = -1; ev.laneChanged = 0; ev.stepped = false;

    if (this.frozen) {
      this._updateVisual(dt, this.menuIdle ? 'idle' : 'crouch');
      return ev;
    }

    // ---- Input intents ----
    if (input) {
      if (input.jumpPressed()) this.bufferTimer = 0;
      else this.bufferTimer += dt;
      this.jumpHeld = input.jumpHeld();
      this.sprinting = input.sprintHeld();

      // Camera looks down +Z, so screen-right is world -X (lower lane index).
      if (input.leftPressed() && this.lane < LANE_COUNT - 1) {
        this.lane++; ev.laneChanged = -1;
      }
      if (input.rightPressed() && this.lane > 0) {
        this.lane--; ev.laneChanged = 1;
      }
    }

    // ---- Forward speed ----
    if (this.boostTimer > 0) this.boostTimer -= dt;
    if (this.running) {
      const boost = this.boostTimer > 0 ? 1.18 : 1;
      const sprint = this.sprinting ? this.sprintBoost : 1;
      const target = this.stats.topSpeed * boost * sprint * (1 - this.stumbleSlow * 0.6);
      // Accelerate harder while sprinting so Shift responds immediately;
      // decelerate fast when it's released.
      const accel = this.stats.accel * (this.speed < target ? sprint : 3);
      this.speed += Math.sign(target - this.speed)
        * Math.min(Math.abs(target - this.speed), accel * dt);
    }
    this.stumbleSlow = Math.max(0, this.stumbleSlow - dt * 0.8);
    this.position.z += this.speed * dt;

    // ---- Lateral (lane switching) ----
    const targetX = laneX(this.lane);
    const dx = targetX - this.position.x;
    const maxStep = this.stats.laneSpeed * dt;
    const step = THREE.MathUtils.clamp(dx, -maxStep, maxStep);
    this.position.x += step;
    this.lateralVel = step / Math.max(dt, 1e-5);
    this.lean += ((this.lateralVel / 8) - this.lean) * Math.min(1, dt * 10);

    // ---- Vertical: jumping & gravity ----
    const wantsJump = this.bufferTimer <= JUMP_BUFFER;
    const canJump = this.grounded || this.coyoteTimer <= COYOTE_TIME;

    if (wantsJump && canJump && this.vy <= 0.01) {
      this.vy = this.stats.jumpVel;
      this.grounded = false;
      this.coyoteTimer = COYOTE_TIME + 1;
      this.bufferTimer = Infinity; // consume the buffered press
      ev.jumped = true;
    }

    if (!this.grounded) {
      // Variable jump: releasing early shortens the arc; holding floats more
      // at the apex for readable hurdle clearance.
      let g = GRAVITY;
      if (this.vy > 0 && !this.jumpHeld) g *= 1.8;
      if (Math.abs(this.vy) < 1.5 && this.jumpHeld) g *= 0.75;
      this.vy += g * dt;
      this.position.y += this.vy * dt;

      if (this.position.y <= 0) {
        const hardness = THREE.MathUtils.clamp(-this.vy / 12, 0, 1);
        this.position.y = 0;
        this.vy = 0;
        this.grounded = true;
        this.animator.triggerLand(hardness);
        ev.landed = hardness;
      }
      this.coyoteTimer += dt;
    } else {
      this.coyoteTimer = 0;
    }

    // ---- Footstep events for audio (twice per gallop cycle) ----
    if (this.grounded && this.speed > 2) {
      const phase = this.animator.phase % Math.PI;
      if (phase < this._stridePhasePrev) ev.stepped = true;
      this._stridePhasePrev = phase;
    }

    const state = !this.grounded ? 'air'
      : this.running && this.speed > 0.5 ? 'run'
      : 'idle';
    this._updateVisual(dt, state);
    return ev;
  }

  _updateVisual(dt, state) {
    this.rig.root.position.copy(this.position);
    // Stride length grows with speed so legs don't blur at top speed.
    const strideLen = 1.6 + this.speed * 0.14;
    // If the GLB idle clip owns the bones (menu), skip procedural posing.
    const clipActive = this.rig.updateMixer?.(dt) ?? false;
    if (!clipActive) {
      this.animator.update(dt, {
        state,
        speed: this.speed,
        vy: this.vy,
        lean: this.lean,
        strideLen,
      });
    }
  }

  onWorldShift(dz) {
    this.position.z -= dz;
    this.rig.root.position.z -= dz;
  }
}
