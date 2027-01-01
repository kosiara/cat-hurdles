import * as THREE from 'three';

// Elevated 3/4 follow camera with look-ahead, speed-based zoom, menu orbit
// mode and impulse-driven shake.

const BASE_OFFSET = new THREE.Vector3(-4.2, 5.2, -6.8); // behind-left, above
const LOOK_AHEAD = 6.5;                                  // metres ahead of cat

// BASE_OFFSET in spherical form, so mouse-drag yaw/pitch can orbit around it.
const BASE_RADIUS = BASE_OFFSET.length();
const BASE_AZIMUTH = Math.atan2(BASE_OFFSET.x, BASE_OFFSET.z);
const BASE_ELEVATION = Math.asin(BASE_OFFSET.y / BASE_RADIUS);

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.mode = 'orbit'; // 'orbit' (menu) | 'follow' (race)
    this.target = new THREE.Vector3();      // what we track (cat position)
    this.smoothPos = new THREE.Vector3();
    this.smoothLook = new THREE.Vector3();
    this.shake = 0;
    this.orbitAngle = 0;
    this.orbitElevation = 0.43;  // menu orbit camera height angle
    this.zoomSetting = 1.0;   // from settings: near 0.8 / default 1 / far 1.25
    this.speedZoom = 0;       // 0..1, driven by cat speed
    this.userYaw = 0;         // mouse-drag orbit around the cat (follow mode)
    this.userPitch = 0;
    this.replayView = false;  // finish replay: mirrored isometric, from ahead
    this._initialized = false;
  }

  /** Mouse-drag orbit: rotate the view around the cat from any angle. */
  handleDrag(dx, dy) {
    if (this.mode === 'orbit') {
      this.orbitAngle -= dx * 0.006;
      this.orbitElevation = THREE.MathUtils.clamp(
        this.orbitElevation + dy * 0.004, 0.02, 1.35,
      );
    } else {
      this.userYaw -= dx * 0.006;
      this.userPitch = THREE.MathUtils.clamp(this.userPitch + dy * 0.004,
        0.05 - BASE_ELEVATION, 1.45 - BASE_ELEVATION);
    }
  }

  get userRotated() {
    return Math.abs(this.userYaw) > 0.01 || Math.abs(this.userPitch) > 0.01;
  }

  /** Restore the default follow/orbit view ("Reset Camera View"). */
  resetView() {
    this.userYaw = 0;
    this.userPitch = 0;
    this.orbitElevation = 0.43;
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
      // Slow cinematic orbit around the cat on the start line; mouse drag
      // adjusts the angle and elevation.
      this.orbitAngle += dt * 0.25;
      const r = 4.6;
      const h = Math.cos(this.orbitElevation) * r;
      desiredPos.set(
        this.target.x + Math.sin(this.orbitAngle) * h,
        this.target.y + Math.sin(this.orbitElevation) * r,
        this.target.z + Math.cos(this.orbitAngle) * h,
      );
      // Aim right of the cat so it sits on the left half of the screen,
      // clear of the menu panel, from every orbit angle.
      const fwd = new THREE.Vector3().subVectors(this.target, desiredPos).setY(0).normalize();
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      desiredLook.copy(this.target)
        .add(new THREE.Vector3(0, 0.55, 0))
        .addScaledVector(right, 1.35);
    } else if (this.replayView) {
      // Finish replay: the stock isometric view mirrored to sit AHEAD of the
      // cat, watching it run toward the camera.
      desiredPos.set(
        this.target.x + BASE_OFFSET.x,
        this.target.y + BASE_OFFSET.y,
        this.target.z - BASE_OFFSET.z,
      );
      desiredLook.copy(this.target).add(new THREE.Vector3(0, 0.6, 0));
    } else if (this.userRotated) {
      // Free orbit around the cat (mouse drag during a race): same radius as
      // the stock chase view, rotated by the user's yaw/pitch, looking at
      // the cat itself so it can be admired from any angle.
      const zoom = this.zoomSetting * (1 + this.speedZoom * 0.18);
      const r = BASE_RADIUS * zoom;
      const az = BASE_AZIMUTH + this.userYaw;
      const el = THREE.MathUtils.clamp(BASE_ELEVATION + this.userPitch, 0.05, 1.45);
      const h = Math.cos(el) * r;
      desiredPos.set(
        this.target.x + Math.sin(az) * h,
        this.target.y + Math.sin(el) * r,
        this.target.z + Math.cos(az) * h,
      );
      desiredLook.copy(this.target).add(new THREE.Vector3(0, 0.6, 0));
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
