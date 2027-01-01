import * as THREE from 'three';
import { GRAVITY, laneX } from '../core/config.js';
import { CatAnimator } from '../cat/CatAnimator.js';

// Opponent runners for 400m race mode. Each AI keeps its lane, runs a noisy
// speed profile around a target pace, and jumps hurdles with (mostly) good
// timing — occasionally clipping a bar for drama.

export class AICat {
  constructor(rig, lane, targetSpeed, hurdles, audio) {
    this.rig = rig;
    this.animator = new CatAnimator(rig);
    this.lane = lane;
    this.hurdles = hurdles;
    this.audio = audio;

    this.baseSpeed = targetSpeed;
    this.speed = 0;
    this.accel = 5 + Math.random() * 2;
    this.position = new THREE.Vector3(laneX(lane), 0, 0);
    this.vy = 0;
    this.grounded = true;
    this.running = false;
    this.finished = false;
    this.finishTime = null;
    // Planned blunders (see planMistakes): jump numbers this cat will botch,
    // jumping far too short and crashing through the bar. Cats not picked by
    // the Game jump clean all race.
    this.mistakeJumps = new Set();
    this.jumpCount = 0;
    this.noiseSeed = Math.random() * 100;
    this.jumpVel = 7.8 + Math.random() * 1.2;
    // Drifting "form": the cat randomly surges and fades during the race.
    this.form = 1;
    this.formTarget = 1;
    this.formTimer = 1 + Math.random() * 2;
    // Set by the Game: how strongly this cat responds to a fast player.
    this.motivationGain = 0;
    // Meteorite mode: stepped into a crater and is out of the race.
    this.fallen = false;
    this.fallT = 0;
  }

  go() { this.running = true; }

  reset(startZ) {
    this.position.set(laneX(this.lane), 0, startZ);
    this.speed = 0; this.vy = 0;
    this.grounded = true; this.running = false;
    this.finished = false; this.finishTime = null;
    this.jumpCount = 0;
    this.fallen = false; this.fallT = 0;
    this.rig.root.visible = true;
    this.rig.root.rotation.y = 0;
    this.rig.root.scale.setScalar(1);
  }

  /** Crater hit: spin down into the hole, out of the race for good. */
  fallOut() {
    if (this.fallen) return;
    this.fallen = true;
    this.fallT = 0;
    this.running = false;
  }

  /** Schedule 1-2 botched jumps at random flights of this race. */
  planMistakes(totalFlights) {
    const n = Math.min(totalFlights, 1 + (Math.random() < 0.4 ? 1 : 0));
    while (this.mistakeJumps.size < n) {
      this.mistakeJumps.add(1 + Math.floor(Math.random() * totalFlights));
    }
  }

  update(dt, raceTime, finishZ, playerPaceNorm = 0) {
    if (this.fallen) {
      this.fallT += dt;
      const root = this.rig.root;
      root.rotation.y += dt * 11;
      root.position.y -= dt * (1.2 + this.fallT * 2.5);
      root.scale.setScalar(Math.max(0.35, 1 - this.fallT * 0.5));
      if (this.fallT > 1.2) root.visible = false;
      return;
    }
    if (this.running && !this.finished) {
      // Pace oscillates a little so the field spreads naturally.
      const wobble = Math.sin(raceTime * 0.6 + this.noiseSeed) * 0.5;
      // Form drifts toward a new random level every few seconds.
      this.formTimer -= dt;
      if (this.formTimer <= 0) {
        this.formTimer = 2.5 + Math.random() * 3.5;
        this.formTarget = 0.94 + Math.random() * 0.1; // 0.94..1.04
      }
      this.form += (this.formTarget - this.form) * Math.min(1, dt * 0.8);
      // "Motivation": a player running above cruise speed drags the AI along.
      const motivation = 1 + this.motivationGain * playerPaceNorm;
      const target = this.baseSpeed * this.form * motivation + wobble;
      this.speed += Math.sign(target - this.speed)
        * Math.min(Math.abs(target - this.speed), this.accel * dt);
      this.position.z += this.speed * dt;

      // Jump timing: leave the ground when the next hurdle is one leap away.
      const nextZ = this.hurdles.nextHurdleInLane(this.lane, this.position.z);
      if (this.grounded && nextZ < Infinity) {
        const leadTime = (2 * this.jumpVel) / -GRAVITY; // full arc duration
        const jumpDist = this.speed * leadTime * 0.5;
        if (nextZ - this.position.z < jumpDist) {
          this.jumpCount++;
          const botch = this.mistakeJumps.has(this.jumpCount);
          this.vy = this.jumpVel * (botch ? 0.5 : 1);
          this.grounded = false;
        }
      }

      if (!this.grounded) {
        this.vy += GRAVITY * dt;
        this.position.y += this.vy * dt;
        if (this.position.y <= 0) {
          this.position.y = 0; this.vy = 0; this.grounded = true;
          this.animator.triggerLand(0.3);
        }
        // A short jump clips the bar.
        const over = this.hurdles.nextHurdleInLane(this.lane, this.position.z - 0.6);
        if (Math.abs(over - this.position.z) < 0.5 && this.position.y < 0.45 && this.position.y > 0.05) {
          this.hurdles.aiKnock(this.lane, over, this.speed);
          this.speed *= 0.82;
          this.animator.triggerStumble(0.5);
        }
      }

      if (this.position.z >= finishZ) {
        this.finished = true;
        this.finishTime = raceTime;
      }
    } else if (this.finished) {
      // Ease off past the line.
      this.speed = Math.max(0, this.speed - dt * 4);
      this.position.z += this.speed * dt;
    }

    this.rig.root.position.copy(this.position);
    const state = !this.grounded ? 'air'
      : this.running && this.speed > 0.5 ? 'run'
      : this.running ? 'run' : 'crouch';
    this.animator.update(dt, {
      state, speed: this.speed, vy: this.vy, lean: 0,
      strideLen: 1.6 + this.speed * 0.14,
    });
  }

  onWorldShift(dz) {
    this.position.z -= dz;
    this.rig.root.position.z -= dz;
  }
}
