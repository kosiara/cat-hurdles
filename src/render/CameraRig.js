import * as THREE from 'three';

// Elevated 3/4 follow camera with look-ahead, speed-based zoom, menu orbit
// mode and impulse-driven shake.

const BASE_OFFSET = new THREE.Vector3(-4.2, 5.2, -6.8); // behind-left, above
const LOOK_AHEAD = 6.5;                                  // metres ahead of cat

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'orbit'; // 'orbit' (menu) | 'follow' (race)
    this.target = new THREE.Vector3();      // what we track (cat position)
    this.smoothPos = new THREE.Vector3();
    this.smoothLook = new THREE.Vector3();
    this.shake = 0;
    this.orbitAngle = 0;
    this.zoomSetting = 1.0;   // from settings: near 0.8 / default 1 / far 1.25
    this.speedZoom = 0;       // 0..1, driven by cat speed
    this._initialized = false;
  }

  setZoomSetting(mode) {
    this.zoomSetting = mode === 'near' ? 0.8 : mode === 'far' ? 1.25 : 1.0;
  }

  addShake(amount) {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  /** Snap smoothing state to the target (avoids swooping on race start). */
  snap() {
    this._initialized = false;
  }

  update(dt, catPos, speedNorm) {
    this.target.copy(catPos);
    this.speedZoom += ((speedNorm ?? 0) - this.speedZoom) * Math.min(1, dt * 2);

    let desiredPos = new THREE.Vector3();
    let desiredLook = new THREE.Vector3();

    if (this.mode === 'orbit') {
      // Slow cinematic orbit around the cat on the start line.
      this.orbitAngle += dt * 0.25;
      const r = 4.6;
      desiredPos.set(
        this.target.x + Math.sin(this.orbitAngle) * r,
        this.target.y + 2.1,
        this.target.z + Math.cos(this.orbitAngle) * r,
      );
      desiredLook.copy(this.target).add(new THREE.Vector3(0, 0.55, 0));
    } else {
      const zoom = this.zoomSetting * (1 + this.speedZoom * 0.18);
      desiredPos.set(
        this.target.x * 0.35 + BASE_OFFSET.x * zoom, // partial lateral follow
        this.target.y * 0.3 + BASE_OFFSET.y * zoom,
        this.target.z + BASE_OFFSET.z * zoom,
      );
      desiredLook.set(
        this.target.x * 0.5,
        0.6,
        this.target.z + LOOK_AHEAD,
      );
    }

    if (!this._initialized) {
      this.smoothPos.copy(desiredPos);
      this.smoothLook.copy(desiredLook);
      this._initialized = true;
    } else {
      const k = this.mode === 'orbit' ? 2.5 : 6.0;
      this.smoothPos.lerp(desiredPos, Math.min(1, dt * k));
      this.smoothLook.lerp(desiredLook, Math.min(1, dt * (k + 2)));
    }

    this.camera.position.copy(this.smoothPos);

    // Decaying noise shake.
    if (this.shake > 0.001) {
      const s = this.shake * 0.18;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s * 0.4;
      this.shake *= Math.exp(-dt * 7);
    }

    this.camera.lookAt(this.smoothLook);
  }

  /** Keep internal smoothing coherent when the world origin is shifted. */
  onWorldShift(dz) {
    this.smoothPos.z -= dz;
    this.smoothLook.z -= dz;
    this.target.z -= dz;
    this.camera.position.z -= dz;
  }
}
