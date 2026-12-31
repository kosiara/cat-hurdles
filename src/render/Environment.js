import * as THREE from 'three';
import {
  LANE_COUNT, LANE_WIDTH, TRACK_HALF_WIDTH,
  TILE_LENGTH, TILES_BEHIND, TILES_AHEAD, laneX,
} from '../core/config.js';

// Procedurally built athletics stadium. The world is a set of recycled tiles
// (track + grass + stands + towers) that leapfrog ahead of the cat, so the
// stadium is endless while staying cheap to render.

// ---------- Canvas texture helpers ----------

function makeTrackTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 1024;
  const g = c.getContext('2d');

  // Reddish synthetic rubber with speckle noise.
  g.fillStyle = '#9e3b28';
  g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 9000; i++) {
    const v = Math.random();
    g.fillStyle = v < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,200,170,0.08)';
    g.fillRect(Math.random() * c.width, Math.random() * c.height, 2, 2);
  }

  // Lane lines: texture spans the full track width.
  const lanePx = c.width / LANE_COUNT;
  g.fillStyle = 'rgba(245,245,240,0.92)';
  for (let i = 0; i <= LANE_COUNT; i++) {
    const x = Math.min(c.width - 3, Math.max(0, i * lanePx - 1.5));
    g.fillRect(x, 0, 3, c.height);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, TILE_LENGTH / 8);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGrassTexture() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#3e7a33';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(20,60,15,0.25)' : 'rgba(120,190,90,0.2)';
    g.fillRect(Math.random() * 256, Math.random() * 256, 3, 3);
  }
  // Mowing stripes.
  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (let i = 0; i < 4; i++) g.fillRect(0, i * 64, 256, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, TILE_LENGTH / 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCrowdTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#2a2d3a';
  g.fillRect(0, 0, c.width, c.height);
  const palette = ['#d9c7a7', '#b05a4a', '#4a6fb0', '#5ab077', '#d0d0d0',
    '#e0b040', '#7a4ab0', '#b04a8a', '#3a3f52', '#c2583a'];
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 56; col++) {
      if (Math.random() < 0.12) continue; // empty seats
      const x = col * 9 + (row % 2) * 4 + Math.random() * 2;
      const y = row * 25 + 6 + Math.random() * 3;
      g.fillStyle = palette[(Math.random() * palette.length) | 0];
      g.beginPath(); g.arc(x + 3, y + 3, 3.2, 0, Math.PI * 2); g.fill(); // head/body blob
      g.fillRect(x, y + 5, 7, 9);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(TILE_LENGTH / 14, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------- Environment ----------

export class Environment {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.tiles = [];
    this.lampMaterial = new THREE.MeshStandardMaterial({
      color: 0xf4f6ff, emissive: 0xdfe8ff, emissiveIntensity: 0,
      roughness: 0.4, metalness: 0.2,
    });
    this.finishGroup = null;

    this._buildSharedAssets();
    const totalTiles = TILES_BEHIND + TILES_AHEAD;
    for (let i = 0; i < totalTiles; i++) {
      const tile = this._buildTile();
      tile.position.z = (i - TILES_BEHIND) * TILE_LENGTH;
      tile.userData.baseZ = tile.position.z;
      this.group.add(tile);
      this.tiles.push(tile);
    }
  }

  _buildSharedAssets() {
    const trackTex = makeTrackTexture();
    this.trackMat = new THREE.MeshStandardMaterial({
      map: trackTex, roughness: 0.92, metalness: 0.0,
    });
    this.grassMat = new THREE.MeshStandardMaterial({
      map: makeGrassTexture(), roughness: 1.0, metalness: 0,
    });
    this.crowdMat = new THREE.MeshStandardMaterial({
      map: makeCrowdTexture(), roughness: 1.0,
    });
    this.standMat = new THREE.MeshStandardMaterial({ color: 0x9aa0ad, roughness: 0.85 });
    this.curbMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.7 });
    this.barrierMat = new THREE.MeshStandardMaterial({ color: 0x33518f, roughness: 0.6, metalness: 0.3 });
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x5c6470, roughness: 0.5, metalness: 0.7 });

    // Sponsor ad boards mounted on the barriers (one material+geo per ad,
    // sized to each image's aspect so nothing is stretched).
    const texLoader = new THREE.TextureLoader();
    const AD_HEIGHT = 1.2;
    const AD_GAP = 3.8;
    const adDefs = [
      { url: 'ads/ad-f1.jpg', aspect: 2798 / 806 },
      { url: 'ads/ad-cheetah.jpg', aspect: 1000 / 563 },
    ];
    this.adMats = [];
    this.adGeos = [];
    for (const def of adDefs) {
      const tex = texLoader.load(def.url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      this.adMats.push(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
      this.adGeos.push(new THREE.PlaneGeometry(AD_HEIGHT * def.aspect, AD_HEIGHT));
    }
    // Pack boards along the tile with a constant gap between neighbours.
    this.adLayout = [];
    let adZ = -TILE_LENGTH / 2 + AD_GAP / 2;
    for (let i = 0; ; i++) {
      const ad = i % adDefs.length;
      const w = AD_HEIGHT * adDefs[ad].aspect;
      if (adZ + w > TILE_LENGTH / 2 - AD_GAP / 2) break;
      this.adLayout.push({ ad, z: adZ + w / 2 });
      adZ += w + AD_GAP;
    }

    this.trackGeo = new THREE.PlaneGeometry(TRACK_HALF_WIDTH * 2, TILE_LENGTH);
    this.grassGeo = new THREE.PlaneGeometry(26, TILE_LENGTH);
    this.curbGeo = new THREE.BoxGeometry(0.25, 0.09, TILE_LENGTH);
    this.barrierGeo = new THREE.BoxGeometry(0.1, 1.33, TILE_LENGTH);
    this.standStepGeo = new THREE.BoxGeometry(2.2, 1.25, TILE_LENGTH);
    this.crowdGeo = new THREE.PlaneGeometry(TILE_LENGTH, 7.2);
    this.poleGeo = new THREE.CylinderGeometry(0.16, 0.22, 17, 8);
    this.lampHeadGeo = new THREE.BoxGeometry(2.4, 1.0, 0.5);
    this.lampCellGeo = new THREE.PlaneGeometry(2.2, 0.8);
  }

  _buildTile() {
    const tile = new THREE.Group();

    // Track surface (receives shadows, specular sheen at night via env map).
    const track = new THREE.Mesh(this.trackGeo, this.trackMat);
    track.rotation.x = -Math.PI / 2;
    track.receiveShadow = true;
    tile.add(track);

    // Curbs along both edges.
    for (const side of [-1, 1]) {
      const curb = new THREE.Mesh(this.curbGeo, this.curbMat);
      curb.position.set(side * (TRACK_HALF_WIDTH + 0.15), 0.045, 0);
      curb.receiveShadow = true;
      tile.add(curb);
    }

    // Grass aprons.
    for (const side of [-1, 1]) {
      const grass = new THREE.Mesh(this.grassGeo, this.grassMat);
      grass.rotation.x = -Math.PI / 2;
      grass.position.set(side * (TRACK_HALF_WIDTH + 13.3), -0.02, 0);
      grass.receiveShadow = true;
      tile.add(grass);
    }

    // Perimeter barriers between track apron and stands.
    for (const side of [-1, 1]) {
      const barrier = new THREE.Mesh(this.barrierGeo, this.barrierMat);
      barrier.position.set(side * (TRACK_HALF_WIDTH + 4.2), 0.665, 0);
      barrier.castShadow = true;
      barrier.receiveShadow = true;
      tile.add(barrier);
    }

    // Sponsor banners on the track-facing side of the barriers, spaced apart.
    for (const side of [-1, 1]) {
      for (const { ad, z } of this.adLayout) {
        const banner = new THREE.Mesh(this.adGeos[ad], this.adMats[ad]);
        // Mirror the layout on the left side so facing boards don't pair up.
        banner.position.set(side * (TRACK_HALF_WIDTH + 4.14), 0.7, side > 0 ? z : -z);
        banner.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        tile.add(banner);
      }
    }

    // Tiered spectator stands with a crowd plane.
    for (const side of [-1, 1]) {
      for (let step = 0; step < 5; step++) {
        const s = new THREE.Mesh(this.standStepGeo, this.standMat);
        s.position.set(
          side * (TRACK_HALF_WIDTH + 8.5 + step * 2.0),
          0.6 + step * 1.25,
          0,
        );
        s.receiveShadow = true;
        tile.add(s);
      }
      const crowd = new THREE.Mesh(this.crowdGeo, this.crowdMat);
      crowd.position.set(side * (TRACK_HALF_WIDTH + 12.6), 4.6, 0);
      // Yaw to face the track FIRST, then lean back around the stand's own
      // horizontal axis (YXZ). With the default XYZ order the lean happens
      // around the world X axis and skews the plane into a parallelogram.
      crowd.rotation.order = 'YXZ';
      crowd.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      crowd.rotation.x = -0.45;
      tile.add(crowd);
    }

    // Floodlight towers (one pair per tile, offset to mid-tile).
    for (const side of [-1, 1]) {
      const pole = new THREE.Mesh(this.poleGeo, this.poleMat);
      pole.position.set(side * (TRACK_HALF_WIDTH + 6.0), 8.5, 0);
      pole.castShadow = true;
      tile.add(pole);

      const head = new THREE.Mesh(this.lampHeadGeo, this.poleMat);
      head.position.set(side * (TRACK_HALF_WIDTH + 5.6), 17.0, 0);
      head.rotation.y = Math.PI / 2;
      head.rotation.z = side * 0.3;
      tile.add(head);

      // Emissive lamp face angled down toward the track (blooms at night).
      const cell = new THREE.Mesh(this.lampCellGeo, this.lampMaterial);
      cell.position.set(side * (TRACK_HALF_WIDTH + 5.3), 16.95, 0);
      cell.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      cell.rotation.x = -0.35;
      tile.add(cell);
    }

    return tile;
  }

  setTimeOfDay(tod) {
    this.lampMaterial.emissiveIntensity = tod === 'night' ? 6.0 : 0.0;
    // Dim the surroundings at night so the scene reads grey, not daylight.
    const dim = tod === 'night' ? 0.55 : tod === 'sunset' ? 0.85 : 1.0;
    this.crowdMat.color.setScalar(dim);
    for (const m of this.adMats) m.color.setScalar(dim);
    this.standMat.color.set(0x9aa0ad).multiplyScalar(dim);
    this.grassMat.color.setScalar(tod === 'night' ? 0.6 : 1.0);
  }

  /** Place (or clear, with z=null) the finish line gantry for race mode. */
  setFinishLine(z) {
    if (this.finishGroup) {
      this.scene.remove(this.finishGroup);
      this.finishGroup = null;
    }
    if (z == null) return;

    const g = new THREE.Group();
    // Checkered finish strip across the track.
    const c = document.createElement('canvas');
    c.width = 256; c.height = 32;
    const ctx = c.getContext('2d');
    for (let x = 0; x < 16; x++) {
      for (let y = 0; y < 2; y++) {
        ctx.fillStyle = (x + y) % 2 ? '#111' : '#fff';
        ctx.fillRect(x * 16, y * 16, 16, 16);
      }
    }
    const stripTex = new THREE.CanvasTexture(c);
    stripTex.colorSpace = THREE.SRGBColorSpace;
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(TRACK_HALF_WIDTH * 2, 0.9),
      new THREE.MeshStandardMaterial({ map: stripTex, roughness: 0.8 }),
    );
    strip.rotation.x = -Math.PI / 2;
    strip.position.y = 0.012;
    g.add(strip);

    // Overhead gantry.
    const gantryMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, roughness: 0.4, metalness: 0.6 });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 4.4, 8), gantryMat);
      post.position.set(side * (TRACK_HALF_WIDTH + 0.6), 2.2, 0);
      post.castShadow = true;
      g.add(post);
    }
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(TRACK_HALF_WIDTH * 2 + 1.6, 0.5, 0.3), gantryMat,
    );
    beam.position.y = 4.4;
    g.add(beam);

    g.position.z = z;
    this.scene.add(g);
    this.finishGroup = g;
  }

  /** Put every tile back at its original layout around z = 0 (new run / menu). */
  reset() {
    for (const tile of this.tiles) tile.position.z = tile.userData.baseZ;
  }

  /** Recycle tiles so coverage stays [catZ - behind, catZ + ahead]. */
  update(catZ) {
    for (const tile of this.tiles) {
      while (tile.position.z + TILE_LENGTH / 2 < catZ - TILES_BEHIND * TILE_LENGTH) {
        tile.position.z += this.tiles.length * TILE_LENGTH;
      }
    }
  }

  onWorldShift(dz) {
    for (const tile of this.tiles) tile.position.z -= dz;
    if (this.finishGroup) this.finishGroup.position.z -= dz;
  }
}

// Convenience export for other modules that need lane geometry.
export { laneX, LANE_WIDTH, LANE_COUNT };
