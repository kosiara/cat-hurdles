import * as THREE from 'three';
import {
  LANE_COUNT, LANE_WIDTH, laneX, HURDLE_BAR_HEIGHT, isRaceMode,
} from '../core/config.js';
import { enableBlurLayer } from '../render/Renderer.js';

// Hurdles: spawning patterns, player collision, and physics-driven knock-over.
// Intact hurdles are static meshes (cheap). The moment one is clipped, its
// pieces become Rapier dynamic bodies that inherit the cat's momentum and
// tumble down the track.

const BAR_Y = HURDLE_BAR_HEIGHT;        // top of the bar
const BAR_THICK = 0.07;
const BAR_HALF = new THREE.Vector3((LANE_WIDTH * 0.86) / 2, BAR_THICK / 2, 0.025);
const FRAME_HALF = new THREE.Vector3((LANE_WIDTH * 0.8) / 2, BAR_Y / 2, 0.18);

// Clearance thresholds for the cat's base height when crossing the bar line.
const CLEAR_Y = BAR_Y - 0.14;  // paws tuck: slightly below bar top still clears
const CLIP_Y = 0.32;           // between CLIP_Y and CLEAR_Y: clips the bar
// below CLIP_Y: frontal hit

function makeBarTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 16;
  const g = c.getContext('2d');
  g.fillStyle = '#f2f0ea'; g.fillRect(0, 0, 128, 16);
  g.fillStyle = '#1c1c20'; g.fillRect(44, 0, 40, 16); // central stripe
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class HurdleManager {
  constructor(scene, physics, audio) {
    this.scene = scene;
    this.physics = physics;
    this.audio = audio;

    this.barMat = new THREE.MeshStandardMaterial({
      map: makeBarTexture(), roughness: 0.55, metalness: 0.05,
    });
    this.legMat = new THREE.MeshStandardMaterial({
      color: 0xc8ccd4, roughness: 0.35, metalness: 0.8,
    });
    this.barGeo = new THREE.BoxGeometry(BAR_HALF.x * 2, BAR_HALF.y * 2, BAR_HALF.z * 2);
    this.legGeo = new THREE.BoxGeometry(0.05, BAR_Y, 0.05);
    this.footGeo = new THREE.BoxGeometry(0.05, 0.05, 0.55);

    this.units = [];     // active intact hurdle units
    this.pool = [];
    this.debris = [];    // {mesh, body, age}
    this.nextSpawnZ = 0;

    // Callbacks wired by Game: onClear(unit, margin), onClip(unit), onHit(unit)
    this.onClear = null; this.onClip = null; this.onHit = null;

    this.config = { mode: 'endless', difficulty: 'medium' };
  }

  // ---------------- Unit construction ----------------

  _makeUnit() {
    const group = new THREE.Group();

    const frame = new THREE.Group();
    for (const side of [-1, 1]) {
      const leg = new THREE.Mesh(this.legGeo, this.legMat);
      leg.position.set(side * FRAME_HALF.x, BAR_Y / 2 - 0.02, 0);
      leg.castShadow = true;
      frame.add(leg);
      const foot = new THREE.Mesh(this.footGeo, this.legMat);
      foot.position.set(side * FRAME_HALF.x, 0.025, 0.1);
      foot.castShadow = true;
      frame.add(foot);
    }
    const brace = new THREE.Mesh(
      new THREE.BoxGeometry(FRAME_HALF.x * 2, 0.04, 0.04), this.legMat,
    );
    brace.position.y = BAR_Y * 0.45;
    brace.castShadow = true;
    frame.add(brace);
    group.add(frame);

    const bar = new THREE.Mesh(this.barGeo, this.barMat);
    bar.position.y = BAR_Y - BAR_HALF.y;
    bar.castShadow = true;
    group.add(bar);

    enableBlurLayer(group); // hurdles (and their debris) get the sprint trail
    return { group, frame, bar, lane: 0, z: 0, alive: false, scored: false, wall: false };
  }

  _spawnUnit(lane, z, isWall) {
    const unit = this.pool.pop() ?? this._makeUnit();
    unit.lane = lane;
    unit.z = z;
    unit.alive = true;
    unit.scored = false;
    unit.wall = isWall;
    unit.group.position.set(laneX(lane), 0, z);
    unit.group.visible = true;
    if (!unit.group.parent) this.scene.add(unit.group);
    // Rebuild pieces that a previous life knocked off (the old meshes belong
    // to the debris system until it culls them).
    if (!unit.bar) {
      const fresh = this._makeUnit();
      unit.bar = fresh.bar;
      unit.group.add(unit.bar);
    }
    if (!unit.frame) {
      const fresh = this._makeUnit();
      unit.frame = fresh.frame;
      unit.group.add(unit.frame);
    }
    unit.bar.position.set(0, BAR_Y - BAR_HALF.y, 0);
    unit.bar.rotation.set(0, 0, 0);
    unit.frame.position.set(0, 0, 0);
    unit.frame.rotation.set(0, 0, 0);
    this.units.push(unit);
  }

  // ---------------- Spawning patterns ----------------

  reset(mode, difficulty) {
    this.config = { mode, difficulty };
    for (const u of this.units) { u.group.visible = false; this.pool.push(u); }
    this.units.length = 0;
    this._clearDebris(true);
    this.nextSpawnZ = 30; // breathing room after the start line
    if (isRaceMode(mode)) this._spawnRaceCourse();
  }

  /** Flights of hurdles across all lanes, packed tighter toward the finish. */
  _spawnRaceCourse() {
    const diff = this.config.difficulty;
    const first = 45;
    const last = 380; // final flight just before the 400m line
    // Difficulty sets the flight count; the gaps between flights shrink to
    // half their opening size by the finish, so the course gets denser the
    // farther you run.
    const flights = { easy: 15, medium: 17, hard: 19, veryhard: 22, insane: 24 }[diff] ?? 17;
    const endRatio = 0.5;
    const firstGap = (2 * (last - first)) / ((flights - 1) * (1 + endRatio));
    let z = first;
    for (let i = 0; i < flights; i++) {
      // Insane nudges every flight off the beat.
      const jitter = diff === 'insane' && i > 0 ? (Math.random() - 0.5) * 7 : 0;
      for (let lane = 0; lane < LANE_COUNT; lane++) this._spawnUnit(lane, z + jitter, true);
      const t = flights > 2 ? i / (flights - 2) : 0;
      z += firstGap * (1 - (1 - endRatio) * t);
    }
  }

  /** Difficulty tier based on distance (endless/trick ramp). */
  tierFor(distance) {
    return Math.min(8, 1 + Math.floor(distance / 140));
  }

  _spawnPattern(z, tier) {
    const diffK = {
      easy: 0.75, medium: 1, hard: 1.3, veryhard: 1.65, insane: 2.1,
    }[this.config.difficulty] ?? 1;
    const t = (tier - 1) / 7; // 0..1 ramp
    const r = Math.random();
    const sparse = this.config.mode === 'trick' ? 1.35 : 1;

    const wallProb = (0.04 + t * 0.3) * diffK;
    const clusterProb = (0.2 + t * 0.4) * diffK;
    const doubleProb = (0.08 + t * 0.35) * diffK;

    let endZ = z;
    if (r < wallProb) {
      // Full-width wall: must be jumped.
      for (let lane = 0; lane < LANE_COUNT; lane++) this._spawnUnit(lane, z, true);
      endZ = z + 2;
    } else if (r < wallProb + clusterProb) {
      // 2-3 adjacent lanes blocked.
      const width = 2 + (Math.random() < t ? 1 : 0);
      const start = Math.floor(Math.random() * (LANE_COUNT - width + 1));
      for (let i = 0; i < width; i++) this._spawnUnit(start + i, z, false);
      endZ = z + 2;
    } else {
      // Single-lane hurdle.
      const lane = Math.floor(Math.random() * LANE_COUNT);
      this._spawnUnit(lane, z, false);
      endZ = z + 1;
    }

    // Rhythm section: an echo of the same pattern a stride-pair later.
    if (Math.random() < doubleProb) {
      const gap = 7 + Math.random() * 3;
      const lane = Math.floor(Math.random() * LANE_COUNT);
      this._spawnUnit(lane, endZ + gap, false);
      endZ += gap + 1;
    }

    // Gap until the next pattern shrinks with the tier.
    const minGap = (13 - t * 6) * sparse / diffK;
    if (this.config.difficulty === 'insane') {
      // 50% more hurdles than the regular insane tuning: tighter average
      // gaps whose length swings 30%-170% so no rhythm settles in, plus
      // off-beat stray hurdles dropped inside the gaps.
      const gap = Math.max(3, (minGap + 3) / 1.5 * (0.3 + Math.random() * 1.4));
      if (Math.random() < 0.8) {
        const strays = Math.random() < 0.5 ? 2 : 1;
        for (let i = 0; i < strays; i++) {
          const lane = Math.floor(Math.random() * LANE_COUNT);
          this._spawnUnit(lane, endZ + 2 + Math.random() * (gap - 2), false);
        }
      }
      return endZ + gap;
    }
    return endZ + minGap + Math.random() * 6;
  }

  // ---------------- Knock-over physics ----------------

  /**
   * Detach a piece from its unit and hand it to Rapier with an impulse.
   * centerOffset = collider centre in the piece's local space (the frame's
   * mesh origin sits at ground level, not at its volumetric centre).
   */
  _knockPiece(unit, piece, halfExtents, mass, catSpeed, vertical, centerOffset) {
    this.scene.attach(piece); // reparent, keeping world transform
    const quat = piece.getWorldQuaternion(new THREE.Quaternion());
    const offset = (centerOffset ?? new THREE.Vector3()).clone();
    const pos = piece.getWorldPosition(new THREE.Vector3())
      .add(offset.clone().applyQuaternion(quat));

    const body = this.physics.createDynamicBox(halfExtents, pos, quat, mass);
    body.setLinvel({
      x: (Math.random() - 0.5) * 1.5,
      y: vertical + Math.random() * 1.2,
      z: catSpeed * (0.55 + Math.random() * 0.3),
    }, true);
    body.setAngvel({
      x: (4 + Math.random() * 7) * (0.5 + Math.random()),
      y: (Math.random() - 0.5) * 6,
      z: (Math.random() - 0.5) * 8,
    }, true);
    this.debris.push({ mesh: piece, body, age: 0, offset });
  }

  _knockBar(unit, catSpeed) {
    if (!unit.bar) return;
    this._knockPiece(unit, unit.bar, BAR_HALF, 1.1, catSpeed, 2.2);
    unit.bar = null;
    this.audio?.hurdleClatter(0.7);
  }

  _knockWhole(unit, catSpeed) {
    this._knockBar(unit, catSpeed * 1.1);
    if (unit.frame) {
      this._knockPiece(unit, unit.frame, FRAME_HALF, 3.5, catSpeed * 0.8, 1.2,
        new THREE.Vector3(0, BAR_Y / 2, 0.05));
      unit.frame = null;
      this.audio?.hurdleClatter(1.0);
    }
    unit.alive = false;
  }

  // ---------------- Player collision ----------------

  /**
   * Test the player against nearby hurdles. The decision is based on the
   * cat's base height when its body crosses the bar plane:
   *   above CLEAR_Y -> clean clearance (scored once past),
   *   CLIP_Y..CLEAR_Y -> bar clipped: physics knock + stumble,
   *   below CLIP_Y -> frontal hit: whole hurdle explodes + knockback.
   */
  collide(controller) {
    const catZ = controller.position.z;
    const catY = controller.position.y;
    const catX = controller.position.x;
    const speed = controller.speed;
    const halfZ = controller.halfExtents.z;

    for (const unit of this.units) {
      if (!unit.alive) continue;
      const dz = unit.z - catZ;

      // Score hurdles the cat has fully passed.
      if (dz < -halfZ - 0.3) {
        if (!unit.scored) {
          unit.scored = true;
          if (Math.abs(laneX(unit.lane) - catX) < LANE_WIDTH * 0.55) {
            this.onClear?.(unit, unit.clearMargin ?? 1);
          }
        }
        continue;
      }
      if (dz > halfZ + 0.2) continue; // not reached yet

      // Lateral overlap with this unit's lane?
      const lateral = Math.abs(laneX(unit.lane) - catX);
      if (lateral > LANE_WIDTH * 0.62) continue;

      // Record how tightly the bar is being cleared (for trick scoring).
      unit.clearMargin = Math.min(unit.clearMargin ?? 1, Math.max(0, catY - CLEAR_Y));

      if (catY >= CLEAR_Y) continue; // sailing over

      if (catY >= CLIP_Y) {
        // Paws caught the bar: knock it flying, small stumble.
        unit.alive = false;
        this._knockBar(unit, speed);
        this.onClip?.(unit);
      } else {
        // Chest-first into the hurdle.
        this._knockWhole(unit, speed);
        this.onHit?.(unit);
      }
      unit.scored = true;
    }
  }

  /** Next intact hurdle in a lane at/after z (AI jump timing). */
  nextHurdleInLane(lane, z) {
    let best = Infinity;
    for (const unit of this.units) {
      if (unit.alive && unit.lane === lane && unit.z >= z && unit.z < best) best = unit.z;
    }
    return best;
  }

  /** AI cats knock bars too (no scoring). */
  aiKnock(lane, z, speed) {
    for (const unit of this.units) {
      if (unit.alive && unit.lane === lane && Math.abs(unit.z - z) < 0.8) {
        unit.alive = false;
        this._knockBar(unit, speed);
      }
    }
  }

  // ---------------- Frame update ----------------

  update(dt, catZ, catSpeed, totalDistance = catZ) {
    // Spawn ahead (endless & trick modes spawn forever; race is pre-built).
    // catZ is world-local (reset by origin shifts); totalDistance is the
    // cumulative run distance that drives difficulty.
    if (!isRaceMode(this.config.mode)) {
      const tier = this.tierFor(totalDistance);
      while (this.nextSpawnZ < catZ + 260) {
        this.nextSpawnZ = this._spawnPattern(this.nextSpawnZ, tier);
      }
    }

    // Retire units far behind.
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      if (u.z < catZ - 40) {
        u.group.visible = false;
        u.alive = false;
        this.pool.push(u);
        this.units.splice(i, 1);
      }
    }

    // Sync debris meshes to their bodies; cull settled/far pieces.
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.age += dt;
      const p = d.body.translation();
      const q = d.body.rotation();
      d.mesh.quaternion.set(q.x, q.y, q.z, q.w);
      // Body tracks the collider centre; the mesh origin may be offset.
      d.mesh.position.set(p.x, p.y, p.z)
        .sub(d.offset.clone().applyQuaternion(d.mesh.quaternion));
      if (d.age > 6 || p.z < catZ - 45) {
        this.physics.removeBody(d.body);
        this.scene.remove(d.mesh);
        this.debris.splice(i, 1);
      }
    }
  }

  _clearDebris(all) {
    for (const d of this.debris) {
      this.physics.removeBody(d.body);
      this.scene.remove(d.mesh);
    }
    this.debris.length = 0;
  }

  onWorldShift(dz) {
    this.nextSpawnZ -= dz;
    for (const u of this.units) {
      u.z -= dz;
      u.group.position.z -= dz;
    }
    for (const d of this.debris) {
      const p = d.body.translation();
      d.body.setTranslation({ x: p.x, y: p.y, z: p.z - dz }, true);
      d.mesh.position.z -= dz;
    }
  }
}
