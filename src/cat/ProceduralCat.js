import * as THREE from 'three';

// Fallback articulated cat, built entirely from primitives so the game runs
// with no external assets. Implements the same rig interface as GlbCatRig:
//   { root, applyPose(pose), setShadows(bool), dispose() }
//
// Hierarchy (all pivots are Groups so joints rotate around anatomical points):
//   root
//     body (bodyY / pitch / roll)
//       torso meshes, ruff
//       neck -> head (ears, muzzle, eyes)
//       tail1 -> tail2 -> tail3 -> tail4
//       legFL/FR (shoulder pivot) -> knee -> foot
//       legBL/BR (hip pivot)      -> knee -> foot

function makeCoatTexture(visual) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const tint = new THREE.Color(visual.tint);
  const accent = new THREE.Color(visual.accent);
  g.fillStyle = `#${tint.getHexString()}`;
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = `#${accent.getHexString()}`;

  if (visual.pattern === 'tabby') {
    for (let i = 0; i < 9; i++) {
      g.globalAlpha = 0.45;
      g.fillRect(i * 15 + (i % 2) * 4, 0, 5 + Math.random() * 3, 128);
    }
  } else if (visual.pattern === 'spots') {
    for (let i = 0; i < 46; i++) {
      g.globalAlpha = 0.55;
      g.beginPath();
      g.arc(Math.random() * 128, Math.random() * 128, 3 + Math.random() * 5, 0, Math.PI * 2);
      g.fill();
    }
  } else if (visual.pattern === 'skin') {
    for (let i = 0; i < 600; i++) {   // wrinkly skin noise
      g.globalAlpha = 0.12;
      g.fillRect(Math.random() * 128, Math.random() * 128, 2, 2);
    }
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ProceduralCatRig {
  constructor(visual) {
    const S = visual.scale;
    const L = visual.length;
    this.root = new THREE.Group();

    const coatMat = new THREE.MeshStandardMaterial({
      map: makeCoatTexture(visual),
      roughness: visual.pattern === 'skin' ? 0.55 : 0.95,
      metalness: 0,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: visual.accent, roughness: 0.9,
    });
    const noseMat = new THREE.MeshStandardMaterial({ color: 0xd86a6a, roughness: 0.6 });
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x2a4015, emissive: 0x9aff50, emissiveIntensity: 0.25, roughness: 0.2,
    });
    this.materials = [coatMat, accentMat, noseMat, eyeMat];

    // ---- Body ----
    const hipHeight = 0.42 * S;
    this.body = new THREE.Group();
    this.body.position.y = hipHeight;
    this.root.add(this.body);
    this.hipHeight = hipHeight;
    this.bodyLength = 0.78 * S * L;

    const fl = 1 + visual.fluff * 0.18; // fluff inflates the torso a touch
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.19 * S, 20, 14), coatMat);
    torso.scale.set(fl, fl * 0.92, (this.bodyLength / 2) / (0.19 * S));
    this.body.add(torso);
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.16 * S, 18, 12), coatMat);
    chest.scale.set(fl, fl, 1.25);
    chest.position.set(0, 0.015 * S, this.bodyLength * 0.33);
    this.body.add(chest);
    const haunch = new THREE.Mesh(new THREE.SphereGeometry(0.165 * S, 18, 12), coatMat);
    haunch.scale.set(fl * 1.05, fl, 1.2);
    haunch.position.set(0, 0.01 * S, -this.bodyLength * 0.33);
    this.body.add(haunch);
    if (visual.fluff > 0.6) { // ruff for the long-haired breeds
      const ruff = new THREE.Mesh(new THREE.SphereGeometry(0.17 * S, 16, 12), coatMat);
      ruff.scale.set(1.15, 1.05, 0.9);
      ruff.position.set(0, 0.03 * S, this.bodyLength * 0.42);
      this.body.add(ruff);
    }

    // ---- Neck & head ----
    this.neck = new THREE.Group();
    this.neck.position.set(0, 0.07 * S, this.bodyLength * 0.46);
    this.body.add(this.neck);
    const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.085 * S * fl, 0.11 * S * fl, 0.16 * S, 12), coatMat);
    neckMesh.rotation.x = Math.PI / 2 - 0.5;
    neckMesh.position.set(0, 0.045 * S, 0.03 * S);
    this.neck.add(neckMesh);

    this.head = new THREE.Group();
    this.head.position.set(0, 0.12 * S, 0.1 * S);
    this.neck.add(this.head);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115 * S, 18, 14), coatMat);
    skull.scale.set(0.95, 0.9, 1.0);
    this.head.add(skull);
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.055 * S, 12, 10), coatMat);
    muzzle.scale.set(1.15, 0.8, 1.1);
    muzzle.position.set(0, -0.035 * S, 0.095 * S);
    this.head.add(muzzle);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.016 * S, 0.018 * S, 6), noseMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -0.02 * S, 0.15 * S);
    this.head.add(nose);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.02 * S, 10, 8), eyeMat);
      eye.position.set(side * 0.05 * S, 0.02 * S, 0.095 * S);
      this.head.add(eye);
      const es = visual.earScale;
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.045 * S * es, 0.1 * S * es, 4), coatMat);
      ear.position.set(side * 0.065 * S, 0.115 * S, -0.01 * S);
      ear.rotation.z = -side * 0.3;
      ear.rotation.y = side * 0.4;
      this.head.add(ear);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.024 * S * es, 0.06 * S * es, 4), accentMat);
      inner.position.copy(ear.position).add(new THREE.Vector3(0, -0.005 * S, 0.012 * S));
      inner.rotation.copy(ear.rotation);
      this.head.add(inner);
    }

    // ---- Tail (4 chained segments) ----
    this.tail = [];
    const tailLen = 0.15 * S * visual.tailScale;
    const tailR = 0.035 * S * (1 + visual.fluff * 0.9) * visual.tailScale;
    let parent = this.body;
    let anchor = new THREE.Vector3(0, 0.05 * S, -this.bodyLength * 0.48);
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Group();
      seg.position.copy(anchor);
      parent.add(seg);
      const r = tailR * (1 - i * 0.16);
      const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, tailLen * 0.8, 4, 8), coatMat);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.z = -tailLen / 2;
      seg.add(mesh);
      this.tail.push(seg);
      parent = seg;
      anchor = new THREE.Vector3(0, 0, -tailLen);
    }

    // ---- Legs ----
    const upperLen = 0.17 * S;
    const lowerLen = 0.16 * S;
    const legR = 0.045 * S * (1 + visual.fluff * 0.25);
    this.legs = {};
    const defs = [
      ['FL', -1, this.bodyLength * 0.36, 0.0],
      ['FR',  1, this.bodyLength * 0.36, 0.0],
      ['BL', -1, -this.bodyLength * 0.34, 0.01],
      ['BR',  1, -this.bodyLength * 0.34, 0.01],
    ];
    for (const [key, side, z, up] of defs) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.11 * S, -0.03 * S + up, z);
      this.body.add(shoulder);
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(legR, upperLen * 0.8, 4, 8), coatMat);
      upper.position.y = -upperLen / 2;
      shoulder.add(upper);

      const knee = new THREE.Group();
      knee.position.y = -upperLen;
      shoulder.add(knee);
      const lower = new THREE.Mesh(new THREE.CapsuleGeometry(legR * 0.72, lowerLen * 0.8, 4, 8), coatMat);
      lower.position.y = -lowerLen / 2;
      knee.add(lower);

      const foot = new THREE.Group();
      foot.position.y = -lowerLen;
      knee.add(foot);
      const paw = new THREE.Mesh(new THREE.SphereGeometry(legR * 0.95, 10, 8), coatMat);
      paw.scale.set(1, 0.65, 1.4);
      paw.position.set(0, -0.015 * S, 0.02 * S);
      foot.add(paw);

      this.legs[key] = { shoulder, knee, foot, isFront: key[0] === 'F' };
    }

    this.setShadows(true);
  }

  setShadows(on) {
    this.root.traverse((o) => {
      if (o.isMesh) { o.castShadow = on; o.receiveShadow = false; }
    });
  }

  applyPose(p) {
    this.body.position.y = this.hipHeight + p.bodyY;
    this.body.rotation.set(p.bodyPitch - p.spineCurl * 0.3, 0, -p.bodyRoll);

    this.neck.rotation.x = p.neckPitch + p.spineCurl * 0.5;
    this.head.rotation.set(p.headPitch, p.headYaw, 0);

    for (let i = 0; i < 4; i++) {
      const seg = this.tail[i];
      const wave = Math.sin(p.tailWave - i * 0.9);
      seg.rotation.x = (i === 0 ? p.tailCurl * 0.9 : p.tailCurl * 0.35) + wave * 0.1;
      seg.rotation.y = p.tailSway * (i === 0 ? 0.4 : 0.3) + wave * 0.12;
    }

    for (const key of ['FL', 'FR', 'BL', 'BR']) {
      const leg = this.legs[key];
      const lp = p.legs[key];
      leg.shoulder.rotation.x = -lp.hip;
      // Front knees (elbows) fold backward, hind hocks fold forward.
      leg.knee.rotation.x = leg.isFront ? lp.knee : -lp.knee;
      leg.foot.rotation.x = leg.isFront ? -lp.ankle : lp.ankle;
    }
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
    for (const m of this.materials) { m.map?.dispose(); m.dispose(); }
  }
}
