import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

// Time-of-day lighting: sun/moon directional light with a cat-following
// shadow frustum, hemisphere fill, procedural sky rendered into a PMREM
// environment map, fog, and (at night) floodlight spotlights that track the
// cat as if cast by the nearest light towers.

const PRESETS = {
  day: {
    sunDir: new THREE.Vector3(0.45, 0.9, 0.3),
    sunColor: 0xfff3e0, sunIntensity: 3.2,
    hemiSky: 0xbfd9ff, hemiGround: 0x8a6f55, hemiIntensity: 0.9,
    fogColor: 0xcfe0f0, fogDensity: 0.0025,
    exposure: 1.0, bloom: 0.12,
    skyTurbidity: 4, skyRayleigh: 1.2, envIntensity: 0.9,
    floodlights: false,
  },
  sunset: {
    sunDir: new THREE.Vector3(-0.85, 0.18, 0.35),
    sunColor: 0xffa24d, sunIntensity: 2.6,
    hemiSky: 0xd98a5a, hemiGround: 0x5a4336, hemiIntensity: 0.55,
    fogColor: 0xd98a50, fogDensity: 0.006,
    exposure: 0.95, bloom: 0.35,
    skyTurbidity: 7, skyRayleigh: 2.6, envIntensity: 0.7,
    floodlights: false,
  },
  night: {
    sunDir: new THREE.Vector3(-0.3, 0.7, -0.25),   // cool moon fill
    sunColor: 0x8fa8ff, sunIntensity: 0.35,
    hemiSky: 0x1a2342, hemiGround: 0x0d0f16, hemiIntensity: 0.4,
    fogColor: 0x0a0e1c, fogDensity: 0.007,
    exposure: 1.05, bloom: 0.85,
    skyTurbidity: 2, skyRayleigh: 0.2, envIntensity: 0.25,
    floodlights: true,
  },
};

const SHADOW_SIZES = { high: 4096, medium: 2048, off: 1024 };

export class Lighting {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer; // Renderer wrapper (owns bloomPass + exposure)

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    const sc = this.sun.shadow.camera;
    sc.near = 1; sc.far = 120;
    sc.left = -24; sc.right = 24; sc.top = 24; sc.bottom = -24;
    this.sunTarget = new THREE.Object3D();
    scene.add(this.sunTarget);
    this.sun.target = this.sunTarget;
    scene.add(this.sun);

    this.hemi = new THREE.HemisphereLight(0xbfd9ff, 0x8a6f55, 0.9);
    scene.add(this.hemi);

    // Two floodlight spots (left/right of track) used at night. They follow
    // the cat, standing in for the nearest physical towers.
    this.floods = [];
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(0xdfe8ff, 0, 90, Math.PI / 4.2, 0.55, 1.1);
      spot.castShadow = false; // sun handles shadows; spots add sheen/pools
      const target = new THREE.Object3D();
      scene.add(target);
      spot.target = target;
      spot.visible = false;
      scene.add(spot);
      this.floods.push({ spot, target, side });
    }

    // Procedural sky dome (also the PMREM environment source).
    this.sky = new Sky();
    this.sky.scale.setScalar(4000);
    scene.add(this.sky);
    this.pmrem = new THREE.PMREMGenerator(renderer.renderer);
    this._envRT = null;

    this.preset = PRESETS.day;
    this.apply('day');
  }

  apply(timeOfDay) {
    const p = PRESETS[timeOfDay] ?? PRESETS.day;
    this.preset = p;

    this.sun.color.set(p.sunColor);
    this.sun.intensity = p.sunIntensity;
    this._sunDir = p.sunDir.clone().normalize();

    this.hemi.color.set(p.hemiSky);
    this.hemi.groundColor.set(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;

    this.scene.fog = new THREE.FogExp2(p.fogColor, p.fogDensity);

    this.renderer.renderer.toneMappingExposure = p.exposure;
    this.renderer.bloomPass.strength = p.bloom;

    for (const f of this.floods) f.spot.visible = p.floodlights;
    if (p.floodlights) for (const f of this.floods) f.spot.intensity = 900;

    // Configure the analytic sky and bake it into a PMREM environment map.
    const u = this.sky.material.uniforms;
    u.turbidity.value = p.skyTurbidity;
    u.rayleigh.value = p.skyRayleigh;
    u.mieCoefficient.value = timeOfDay === 'sunset' ? 0.012 : 0.004;
    u.mieDirectionalG.value = 0.8;
    // At night push the "sun" below the horizon for a dark sky.
    const skySun = timeOfDay === 'night'
      ? new THREE.Vector3(0.2, -0.08, -0.5).normalize()
      : this._sunDir;
    u.sunPosition.value.copy(skySun);

    this._envRT?.dispose();
    this._envRT = this.pmrem.fromScene(this.sky, 0.04);
    this.scene.environment = this._envRT.texture;
    this.scene.environmentIntensity = p.envIntensity;
  }

  setShadowQuality(quality) {
    const size = SHADOW_SIZES[quality] ?? 2048;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.sun.castShadow = quality !== 'off';
  }

  /** Keep the shadow frustum centred on the action, snapped to texels so the
   *  moving light doesn't shimmer along the track. */
  update(focusPos) {
    const texel = (this.sun.shadow.camera.right - this.sun.shadow.camera.left)
      / this.sun.shadow.mapSize.x;
    const fx = Math.round(focusPos.x / texel) * texel;
    const fz = Math.round((focusPos.z + 8) / texel) * texel;

    this.sunTarget.position.set(fx, 0, fz);
    this.sun.position.set(
      fx + this._sunDir.x * 60,
      this._sunDir.y * 60,
      fz + this._sunDir.z * 60,
    );

    if (this.preset.floodlights) {
      for (const f of this.floods) {
        f.spot.position.set(f.side * 16, 17, focusPos.z + 6);
        f.target.position.set(focusPos.x * 0.5, 0, focusPos.z + 6);
      }
    }
  }
}
