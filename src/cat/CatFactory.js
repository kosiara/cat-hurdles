import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { ProceduralCatRig } from './ProceduralCat.js';

// Loads ./maine-cat-final.glb and wraps its skinned rig behind the same pose
// interface as the procedural cat. If the file is missing, corrupt, or its
// bones don't match, every breed silently falls back to ProceduralCatRig,
// so the game always runs.
//
// The GLB (Blender export) has independent bone chains:
//   butt / belly / chest       - spine sections
//   root -> Neck -> Head       - neck chain
//   root -> tail1..tail4       - tail chain
//   {L,R}_Leg_Upper -> _Lower -> _Foot    (front legs)
//   {L,R}_BLeg_Upper -> _Lower -> _BFoot  (back legs)

const BONE_MAP = {
  spine: ['butt', 'belly', 'chest'],
  neck: 'Neck',
  head: 'Head',
  tail: ['tail1', 'tail2', 'tail3', 'tail4'],
  legs: {
    FL: { hip: 'L_Leg_Upper', knee: 'L_Leg_Lower', ankle: 'L_Foot' },
    FR: { hip: 'R_Leg_Upper', knee: 'R_Leg_Lower', ankle: 'R_Foot' },
    BL: { hip: 'L_BLeg_Upper', knee: 'L_BLeg_Lower', ankle: 'L_BFoot' },
    BR: { hip: 'R_BLeg_Upper', knee: 'R_BLeg_Lower', ankle: 'R_BFoot' },
  },
};

// Per-category rotation signs for mapping abstract pose angles onto the
// Blender bone roll conventions. Tweak here if a joint bends the wrong way.
const SIGN = { spine: -1, neck: -1, head: -1, tailCurl: -1, hip: 1, knee: 1, ankle: -1 };

const _qTmp = new THREE.Quaternion();
const _axisX = new THREE.Vector3(1, 0, 0);
const _axisZ = new THREE.Vector3(0, 0, 1);

class GlbCatRig {
  constructor(sourceScene, animations, visual) {
    this.root = new THREE.Group();
    this.model = SkeletonUtils.clone(sourceScene);

    // ---- Collect bones & verify the rig fits ----
    const bone = (name) => {
      const b = this.model.getObjectByName(name);
      if (!b) throw new Error(`GLB rig missing bone: ${name}`);
      return b;
    };
    this.spine = BONE_MAP.spine.map(bone);
    this.neck = bone(BONE_MAP.neck);
    this.head = bone(BONE_MAP.head);
    this.tail = BONE_MAP.tail.map(bone);
    this.legs = {};
    for (const [key, names] of Object.entries(BONE_MAP.legs)) {
      this.legs[key] = { hip: bone(names.hip), knee: bone(names.knee), ankle: bone(names.ankle) };
    }

    // ---- Normalize orientation & size ----
    // Box3.setFromObject ignores skinning, so measure with BONE world
    // positions instead — they are what the skinned vertices follow.
    this.model.updateMatrixWorld(true);
    const headPos = this.head.getWorldPosition(new THREE.Vector3());
    const tailPos = this.tail[0].getWorldPosition(new THREE.Vector3());
    const facing = headPos.sub(tailPos); facing.y = 0; facing.normalize();
    const orient = new THREE.Group();
    orient.rotation.y = -Math.atan2(facing.x, facing.z);
    orient.add(this.model);
    orient.updateMatrixWorld(true);

    const boneBox = new THREE.Box3();
    const v = new THREE.Vector3();
    this.model.traverse((o) => {
      if (o.isBone) boneBox.expandByPoint(o.getWorldPosition(v));
    });
    const size = boneBox.getSize(new THREE.Vector3());
    // Bones span joint-to-joint; the mesh surface extends a little past them.
    const targetLen = 0.95 * visual.length; // metres, nose-to-tail-base-ish
    const s = targetLen / Math.max(1e-4, size.z * 1.1);
    orient.scale.setScalar(s);
    orient.updateMatrixWorld(true);

    const boneBox2 = new THREE.Box3();
    this.model.traverse((o) => {
      if (o.isBone) boneBox2.expandByPoint(o.getWorldPosition(v));
    });
    const center = boneBox2.getCenter(new THREE.Vector3());

    // Pivot sits at mid-body so pitch/roll rotate around the torso.
    this.hipHeight = (boneBox2.max.y - boneBox2.min.y) * 0.55;
    this.pivot = new THREE.Group();
    this.pivot.position.y = this.hipHeight;
    this.root.add(this.pivot);
    // Paw bones sit slightly above the actual paw pads: drop ~2 cm so the
    // mesh's paws rest on the ground instead of floating at joint height.
    orient.position.set(
      -center.x,
      -boneBox2.min.y - this.hipHeight - 0.02,
      -center.z,
    );
    this.pivot.add(orient);
    this.root.scale.setScalar(visual.scale);
    this.bodyLength = targetLen * visual.scale;
    this.hipHeight *= visual.scale;

    // ---- Breed variation: coat tint + tail proportions ----
    this.materials = [];
    this.model.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.castShadow = true;
        o.frustumCulled = false; // skinned bounds lag behind procedural bones
        o.material = o.material.clone();
        o.material.color = new THREE.Color(visual.tint);
        this.materials.push(o.material);
      }
    });
    this.tail[0].scale.setScalar(visual.tailScale);

    // ---- Rest pose + optional idle animation ----
    this.rest = new Map();
    const record = (b) => this.rest.set(b, b.quaternion.clone());
    this.spine.forEach(record);
    record(this.neck); record(this.head);
    this.tail.forEach(record);
    for (const leg of Object.values(this.legs)) {
      record(leg.hip); record(leg.knee); record(leg.ankle);
    }

    this.mixer = null;
    this.idleAction = null;
    if (animations?.length) {
      this.mixer = new THREE.AnimationMixer(this.model);
      this.idleAction = this.mixer.clipAction(animations[0]);
    }
    this.idlePlaying = false;
  }

  /** Menu idle: play the GLB's own idle clip instead of procedural posing. */
  setIdleClip(on) {
    if (!this.idleAction) return;
    if (on && !this.idlePlaying) {
      this.idleAction.reset().fadeIn(0.25).play();
      this.idlePlaying = true;
    } else if (!on && this.idlePlaying) {
      this.idleAction.fadeOut(0.2);
      this.idlePlaying = false;
      // Fully stop shortly after the fade so procedural posing takes over.
      setTimeout(() => { if (!this.idlePlaying) this.idleAction.stop(); }, 250);
    }
  }

  updateMixer(dt) {
    if (this.mixer && (this.idlePlaying || this.idleAction?.isRunning())) {
      this.mixer.update(dt);
      return true; // clip owns the bones this frame
    }
    return false;
  }

  setShadows(on) {
    this.model.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) o.castShadow = on; });
  }

  _set(boneObj, axis, angle) {
    boneObj.quaternion.copy(this.rest.get(boneObj))
      .multiply(_qTmp.setFromAxisAngle(axis, angle));
  }

  _add(boneObj, axis, angle) {
    boneObj.quaternion.multiply(_qTmp.setFromAxisAngle(axis, angle));
  }

  applyPose(p) {
    this.pivot.position.y = this.hipHeight + p.bodyY;
    this.pivot.rotation.set(p.bodyPitch, 0, -p.bodyRoll);

    // Spine curl distributed over the three loose spine bones.
    const curl = p.spineCurl * SIGN.spine;
    this._set(this.spine[0], _axisX, curl * 0.4); // butt
    this._set(this.spine[1], _axisX, curl * 0.5); // belly
    this._set(this.spine[2], _axisX, curl * 0.45); // chest

    this._set(this.neck, _axisX, p.neckPitch * SIGN.neck);
    this._set(this.head, _axisX, p.headPitch * SIGN.head);
    this._add(this.head, _axisZ, p.headYaw); // bone-local Z ~ world yaw for a Y-up head bone

    for (let i = 0; i < this.tail.length; i++) {
      const b = this.tail[i];
      const wave = Math.sin(p.tailWave - i * 0.9);
      const curlAmt = (i === 0 ? p.tailCurl * 0.9 : p.tailCurl * 0.35) + wave * 0.12;
      b.quaternion.copy(this.rest.get(b))
        .multiply(_qTmp.setFromAxisAngle(_axisX, curlAmt * SIGN.tailCurl));
      this._add(b, _axisZ, p.tailSway * (i === 0 ? 0.4 : 0.3) + wave * 0.1);
    }

    for (const key of ['FL', 'FR', 'BL', 'BR']) {
      const leg = this.legs[key];
      const lp = p.legs[key];
      const isFront = key[0] === 'F';
      this._set(leg.hip, _axisX, lp.hip * SIGN.hip);
      this._set(leg.knee, _axisX, (isFront ? lp.knee : -lp.knee) * SIGN.knee);
      this._set(leg.ankle, _axisX, (isFront ? -lp.ankle : lp.ankle) * SIGN.ankle);
    }
  }

  dispose() {
    this.mixer?.stopAllAction();
    for (const m of this.materials) m.dispose();
  }
}

// ---------------- Factory ----------------

export class CatFactory {
  constructor() {
    this.gltf = null;      // shared parsed GLB
    this.loadFailed = false;
  }

  /** Try to load the GLB once up front; resolve regardless of outcome. */
  async load(onProgress) {
    const loader = new GLTFLoader();
    try {
      this.gltf = await new Promise((resolve, reject) => {
        loader.load(
          './maine-cat-final.glb',
          resolve,
          (ev) => { if (ev.total) onProgress?.(ev.loaded / ev.total); },
          reject,
        );
      });
      // Sanity-check the rig once; if it doesn't fit, fall back for good.
      const probe = new GlbCatRig(this.gltf.scene, this.gltf.animations, {
        tint: 0xffffff, scale: 1, length: 1, tailScale: 1,
      });
      probe.dispose();
      console.info('[CatFactory] maine-cat-final.glb loaded — using skinned rig.');
    } catch (err) {
      console.warn('[CatFactory] GLB unavailable or incompatible — using procedural cats.', err);
      this.gltf = null;
      this.loadFailed = true;
    }
  }

  /** Create a rig for a breed. Never throws; always returns a usable rig. */
  createRig(visual) {
    if (this.gltf) {
      try {
        return new GlbCatRig(this.gltf.scene, this.gltf.animations, visual);
      } catch (err) {
        console.warn('[CatFactory] GLB rig build failed, procedural fallback.', err);
      }
    }
    return new ProceduralCatRig(visual);
  }
}
