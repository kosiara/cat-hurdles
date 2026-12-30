import RAPIER from '@dimforge/rapier3d-compat';
import { PHYS_GRAVITY } from './config.js';

// Thin wrapper around the Rapier world. The cat is fully kinematic (moved by
// CatController); Rapier simulates knocked-over hurdle parts and the ground
// they bounce on.

let rapierReady = null;

export async function initRapier() {
  if (!rapierReady) rapierReady = RAPIER.init();
  await rapierReady;
  return RAPIER;
}

export class Physics {
  constructor() {
    this.world = new RAPIER.World({ x: 0, y: PHYS_GRAVITY, z: 0 });
    this.world.timestep = 1 / 60;
    this.accumulator = 0;

    // Infinite-ish ground plane for debris to land on.
    const groundBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.5, 0)
        .setFriction(0.9).setRestitution(0.25),
      groundBody,
    );
  }

  /** Fixed-step the physics world, decoupled from render framerate. */
  step(dt) {
    this.accumulator = Math.min(this.accumulator + dt, 0.25);
    while (this.accumulator >= this.world.timestep) {
      this.world.step();
      this.accumulator -= this.world.timestep;
    }
  }

  /** Create a dynamic box body (used for knocked hurdle parts). */
  createDynamicBox(halfExtents, position, quaternion, mass) {
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w })
      .setLinearDamping(0.15)
      .setAngularDamping(0.3);
    const body = this.world.createRigidBody(desc);
    const col = RAPIER.ColliderDesc.cuboid(halfExtents.x, halfExtents.y, halfExtents.z)
      .setDensity(mass / Math.max(1e-4, 8 * halfExtents.x * halfExtents.y * halfExtents.z))
      .setFriction(0.7)
      .setRestitution(0.35);
    this.world.createCollider(col, body);
    return body;
  }

  removeBody(body) {
    if (body) this.world.removeRigidBody(body);
  }
}

export { RAPIER };
