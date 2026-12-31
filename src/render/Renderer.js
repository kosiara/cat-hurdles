import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// Owns the WebGL renderer, scene, camera and the post-processing chain.

// Objects on this layer (the cat, AI cats, hurdles, debris) leave a motion
// trail while sprinting. Everything else stays sharp.
export const BLUR_LAYER = 3;

/** Put an object (and all its mesh children) on the sprint-blur layer. */
export function enableBlurLayer(object) {
  object.traverse((o) => o.layers.enable(BLUR_LAYER));
}

// Afterimage blend: accum = max(new, old * damp). Alpha participates, so on
// a transparent background the accumulated ghosts fade out over time.
const TrailBlendShader = {
  uniforms: {
    tOld: { value: null },
    tNew: { value: null },
    damp: { value: 0.72 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform float damp;
    uniform sampler2D tOld;
    uniform sampler2D tNew;
    varying vec2 vUv;
    void main() {
      vec4 texelOld = texture2D(tOld, vUv) * damp;
      vec4 texelNew = texture2D(tNew, vUv);
      // Cut off faint residue so trails fully disappear.
      if (texelOld.a < 0.04) texelOld = vec4(0.0);
      gl_FragColor = max(texelNew, texelOld);
    }`,
};

// Composites the trail buffer over the rendered frame, masked by trail alpha.
// The freshly-rendered (opaque) cat overwrites itself invisibly; only the
// decayed ghosts behind it show as translucent streaks.
const TrailCompositeShader = {
  uniforms: {
    tDiffuse: { value: null },
    tTrail: { value: null },
    strength: { value: 0.55 },
  },
  vertexShader: TrailBlendShader.vertexShader,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform sampler2D tTrail;
    uniform float strength;
    varying vec2 vUv;
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec4 trail = texture2D(tTrail, vUv);
      float a = clamp(trail.a * strength, 0.0, 1.0);
      gl_FragColor = vec4(mix(base.rgb, trail.rgb, a), base.a);
    }`,
};

export class Renderer {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      38, window.innerWidth / window.innerHeight, 0.1, 600,
    );
    this.camera.position.set(-5, 6, -8);
    this.camera.lookAt(0, 0.5, 4);

    // Post-processing: render -> bloom -> sprint trail composite -> output.
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.2,   // strength (retuned per time of day)
      0.55,  // radius
      1.0,   // threshold: only true HDR highlights (lamps, sun glints) bloom —
             // lower values catch fog-brightened areas and white out the frame
    );
    this.composer.addPass(this.bloomPass);

    this.trailCompositePass = new ShaderPass(TrailCompositeShader);
    this.trailCompositePass.enabled = false;
    this.composer.addPass(this.trailCompositePass);

    this.composer.addPass(new OutputPass());

    // ---- Selective sprint-blur plumbing (cat + hurdles only) ----
    this.sprintBlur = false;
    const rtOpts = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    };
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.trailNew = new THREE.WebGLRenderTarget(w, h, rtOpts);   // this frame's layer render
    this.trailAccumA = new THREE.WebGLRenderTarget(w, h, rtOpts); // ping
    this.trailAccumB = new THREE.WebGLRenderTarget(w, h, rtOpts); // pong
    this.trailQuad = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(TrailBlendShader.uniforms),
      vertexShader: TrailBlendShader.vertexShader,
      fragmentShader: TrailBlendShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    }));

    window.addEventListener('resize', () => this.onResize());
  }

  onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.trailNew.setSize(w, h);
    this.trailAccumA.setSize(w, h);
    this.trailAccumB.setSize(w, h);
  }

  setShadowQuality(quality) {
    // Shadow map size is owned by Lighting; here we toggle the global switch.
    this.renderer.shadowMap.enabled = quality !== 'off';
    // Force material recompile so the toggle takes effect immediately.
    this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }

  /** Enable/disable the sprint motion trail (cat + hurdles only). */
  setSprintBlur(on) {
    if (on === this.sprintBlur) return;
    this.sprintBlur = on;
    this.trailCompositePass.enabled = on;
    if (on) {
      // Lights live on layer 0; the trail render must still be lit.
      this.scene.traverse((o) => { if (o.isLight) o.layers.enable(BLUR_LAYER); });
    } else {
      // Drop any leftover ghosts so the next sprint starts clean.
      for (const rt of [this.trailAccumA, this.trailAccumB, this.trailNew]) {
        this.renderer.setRenderTarget(rt);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear(true, true, false);
      }
      this.renderer.setRenderTarget(null);
    }
  }

  /** Render only blur-layer objects and fold them into the fading trail. */
  _renderTrail() {
    const r = this.renderer;
    const oldBackground = this.scene.background;
    const oldMask = this.camera.layers.mask;
    const oldAutoUpdate = r.shadowMap.autoUpdate;

    this.scene.background = null;              // transparent backdrop
    this.camera.layers.set(BLUR_LAYER);
    r.shadowMap.autoUpdate = false;            // reuse this frame's shadow maps

    r.setRenderTarget(this.trailNew);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(this.scene, this.camera);

    // accumB = max(trailNew, accumA * damp)
    const u = this.trailQuad.material.uniforms;
    u.tOld.value = this.trailAccumA.texture;
    u.tNew.value = this.trailNew.texture;
    r.setRenderTarget(this.trailAccumB);
    r.clear(true, false, false);
    this.trailQuad.render(r);
    [this.trailAccumA, this.trailAccumB] = [this.trailAccumB, this.trailAccumA];

    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = oldAutoUpdate;
    this.camera.layers.mask = oldMask;
    this.scene.background = oldBackground;

    this.trailCompositePass.uniforms.tTrail.value = this.trailAccumA.texture;
  }

  render() {
    if (this.sprintBlur) this._renderTrail();
    this.composer.render();
  }
}
