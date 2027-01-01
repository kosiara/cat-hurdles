import * as THREE from 'three';
import { laneX, LANE_COUNT } from '../core/config.js';

// "Meteorite Shower" mode: flaming rocks streak in at a 45° angle and punch
// dark potholes into the track. A cat that runs into a pothole spins down
// into it and the run ends immediately.

const HOLE_RADIUS = 1.05;

export class MeteorManager {
  constructor(scene, sound, onImpact) {
    this.scene = scene;
    this.sound = sound;
    this.onImpact = onImpact; // (proximity 0..1) -> camera shake etc.
    this.enabled = false;
    this.meteors = [];
    this.holes = [];
    this.spawnTimer = 0;

    this.rockGeo = new THREE.IcosahedronGeometry(0.5, 1);
    this.rockMat = new THREE.MeshStandardMaterial({
      color: 0x4a3326, emissive: 0xff7722, emissiveIntensity: 2.4, roughness: 0.55,
    });
    // Fiery trail: a cone stretched along the velocity, additive-ish glow.
    this.trailGeo = new THREE.ConeGeometry(0.32, 3.2, 8);
    this.trailMat = new THREE.MeshBasicMaterial({
      color: 0xffa64d, transparent: true, opacity: 0.55, depthWrite: false,
    });
    this.holeGeo = new THREE.CircleGeometry(HOLE_RADIUS, 24);
    this.holeMat = new THREE.MeshBasicMaterial({ color: 0x08080a });
    // Landing warning: a pulsing ring on the track where the meteor will hit.
    this.warnGeo = new THREE.RingGeometry(HOLE_RADIUS * 0.55, HOLE_RADIUS, 24);
    this.warnMat = new THREE.MeshBasicMaterial({
      color: 0xff5522, transparent: true, opacity: 0.8, depthWrite: false,
    });
    this.rimGeo = new THREE.RingGeometry(HOLE_RADIUS, HOLE_RADIUS + 0.32, 24);
    this.rimMat = new THREE.MeshStandardMaterial({ color: 0x33271c, roughness: 1 });
  }

  reset(enabled, difficulty = 'medium') {
    this.enabled = enabled;
    // Meteor frequency multiplier per difficulty (medium = the base rate).
    this.rate = {
      easy: 0.55, medium: 1.0, hard: 1.4, veryhard: 1.8, insane: 2.3,
    }[difficulty] ?? 1.0;
    for (const m of this.meteors) { this.scene.remove(m.group); this.scene.remove(m.warn); }
    for (const h of this.holes) this.scene.remove(h.group);
    this.meteors.length = 0;
    this.holes.length = 0;
    this.spawnTimer = 2.0; // breathing room after the gun
  }

  update(dt, catZ) {
    if (!this.enabled) return;

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = (0.55 + Math.random() * 0.65) / this.rate;
      this._spawn(catZ);
    }

    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.group.position.addScaledVector(m.vel, dt);
      m.rock.rotation.x += dt * 7;
      m.rock.rotation.y += dt * 5;
      // Warning ring pulses faster as the rock closes in.
      m.warn.material.opacity = 0.45 + 0.4 * Math.sin(m.group.position.y * 0.9);
      if (m.group.position.y <= 0.15) {
        this._impact(m, catZ);
        this.scene.remove(m.group);
        this.scene.remove(m.warn);
        this.meteors.splice(i, 1);
      }
    }

    // Retire holes far behind the cat.
    for (let i = this.holes.length - 1; i >= 0; i--) {
      if (this.holes[i].z < catZ - 30) {
        this.scene.remove(this.holes[i].group);
        this.holes.splice(i, 1);
      }
    }
  }

  _spawn(catZ) {
    const lane = Math.floor(Math.random() * LANE_COUNT);
    const landZ = catZ + 30 + Math.random() * 65;
    const h = 36;
    const s = 26; // equal fall/advance speed -> 45° descent toward the cat
    const group = new THREE.Group();
    const rock = new THREE.Mesh(this.rockGeo, this.rockMat);
    group.add(rock);
    const trail = new THREE.Mesh(this.trailGeo, this.trailMat);
    // Comet tail up along the incoming 45° path: the cone's wide base sits on
    // the rock and the apex tapers away behind it.
    trail.position.set(0, 1.34, 1.34);
    trail.rotation.x = Math.PI / 4;
    group.add(trail);
    // Start up-track and high so the descent runs at 45° down toward -z.
    group.position.set(laneX(lane), h, landZ + h);
    this.scene.add(group);
    const warn = new THREE.Mesh(this.warnGeo, this.warnMat.clone());
    warn.rotation.x = -Math.PI / 2;
    warn.position.set(laneX(lane), 0.03, landZ);
    this.scene.add(warn);
    this.meteors.push({ group, rock, warn, vel: new THREE.Vector3(0, -s, -s), lane });
  }

  _impact(m, catZ) {
    const z = m.group.position.z;
    const group = new THREE.Group();
    const hole = new THREE.Mesh(this.holeGeo, this.holeMat);
    hole.rotation.x = -Math.PI / 2;
    hole.position.y = 0.02;
    group.add(hole);
    const rim = new THREE.Mesh(this.rimGeo, this.rimMat);
    rim.rotation.x = -Math.PI / 2;
    rim.position.y = 0.025;
    group.add(rim);
    group.position.set(m.group.position.x, 0, z);
    this.scene.add(group);
    this.holes.push({ x: m.group.position.x, z, group });

    const proximity = Math.max(0, 1 - Math.abs(z - catZ) / 50);
    this.sound?.meteorBoom?.(0.3 + proximity * 0.7);
    this.onImpact?.(proximity);
  }

  /** The hole the grounded cat is standing in, or null. */
  holeAt(pos) {
    for (const h of this.holes) {
      if (Math.abs(pos.x - h.x) < 0.6 && Math.abs(pos.z - h.z) < HOLE_RADIUS * 0.85) {
        return h;
      }
    }
    return null;
  }

  onWorldShift(dz) {
    for (const m of this.meteors) { m.group.position.z -= dz; m.warn.position.z -= dz; }
    for (const h of this.holes) { h.z -= dz; h.group.position.z -= dz; }
  }
}
