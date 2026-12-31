import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { AfterimagePass } from 'three/addons/postprocessing/AfterimagePass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Owns the WebGL renderer, scene, camera and the post-processing chain.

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

    // Post-processing: render -> bloom -> tone-mapped output.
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

    // Slight motion-blur trail while sprinting (toggled by Game each frame).
    this.afterimagePass = new AfterimagePass(0.72);
    this.afterimagePass.enabled = false;
    this.composer.addPass(this.afterimagePass);

    this.composer.addPass(new OutputPass());

    window.addEventListener('resize', () => this.onResize());
  }

  onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  setShadowQuality(quality) {
    // Shadow map size is owned by Lighting; here we toggle the global switch.
    this.renderer.shadowMap.enabled = quality !== 'off';
    // Force material recompile so the toggle takes effect immediately.
    this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  }

  render() {
    this.composer.render();
  }
}
