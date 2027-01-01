import * as THREE from 'three';

// Time-of-day lighting: sun/moon directional light with a cat-following
// shadow frustum, hemisphere fill, a gradient sky baked into a PMREM
// environment map, fog, and (at night) floodlight spotlights that track the
// cat as if cast by the nearest light towers.
//
// The sky is a hand-painted equirect gradient rather than the analytic Sky
// shader: the Sky addon's sun disk has radiance in the thousands, which
// poisons the PMREM env map and makes every surface bloom white.

function makeSkyTexture({ zenith, horizon, ground, glow, glowPos }) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, zenith);
  grad.addColorStop(1, horizon);
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 128);
  const gradDown = g.createLinearGradient(0, 128, 0, 256);
  gradDown.addColorStop(0, horizon);
  gradDown.addColorStop(0.25, ground);
  gradDown.addColorStop(1, ground);
  g.fillStyle = gradDown;
  g.fillRect(0, 128, 512, 128);
  if (glow) {
    // Soft sun/moon glow near the horizon.
    const r = g.createRadialGradient(glowPos * 512, 120, 4, glowPos * 512, 120, 110);
    r.addColorStop(0, glow);
    r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 512, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const PRESETS = {
  day: {
    sunDir: new THREE.Vector3(0.45, 0.9, 0.3),
    sunColor: 0xfff3e0, sunIntensity: 3.2,
    hemiSky: 0xbfd9ff, hemiGround: 0x8a6f55, hemiIntensity: 0.9,
    fogColor: 0xcfe0f0, fogDensity: 0.0015,
    exposure: 1.0, bloom: 0.25, bloomThreshold: 2.4, envIntensity: 0.9,
    sky: {
      zenith: '#3f74c9', horizon: '#cfe2f4', ground: '#6e6a5e',
      glow: 'rgba(255,250,235,0.85)', glowPos: 0.7,
    },
    floodlights: false,
  },
  sunset: {
    sunDir: new THREE.Vector3(-0.85, 0.18, 0.35),
    sunColor: 0xffa24d, sunIntensity: 2.6,
    hemiSky: 0xd98a5a, hemiGround: 0x5a4336, hemiIntensity: 0.55,
    fogColor: 0xd98a50, fogDensity: 0.006,
    exposure: 0.95, bloom: 0.45, bloomThreshold: 1.9, envIntensity: 0.7,
    sky: {
      zenith: '#3b2e5e', horizon: '#ff9a3c', ground: '#4a3528',
      glow: 'rgba(255,170,80,0.95)', glowPos: 0.25,
    },
    floodlights: false,
  },
  night: {
    sunDir: new THREE.Vector3(-0.3, 0.7, -0.25),   // cool moon fill
    sunColor: 0x8fa8ff, sunIntensity: 0.5,
    // Grey-blue ambient bright enough that the road reads into the distance.
    hemiSky: 0x38415a, hemiGround: 0x1a1d26, hemiIntensity: 0.85,
    fogColor: 0x0a0e1c, fogDensity: 0.0042,
    exposure: 0.92, bloom: 0.9, bloomThreshold: 2.2, envIntensity: 0.22,
    sky: {
      zenith: '#050812', horizon: '#141c33', ground: '#05060a',
      glow: 'rgba(170,190,255,0.25)', glowPos: 0.5,
    },
    floodlights: true,
  },
};

// The frustum spans 560m, so even "medium" needs a large map for usable
// texel density (~14cm).
const SHADOW_SIZES = { high: 4096, medium: 4096, off: 1024 };

export class Lighting {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer; // Renderer wrapper (owns bloomPass + exposure)

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    const sc = this.sun.shadow.camera;
    // The box must reach past where fog swallows detail (~280m at sunset's
    // density 0.006), or the low sun's long stand shadows end in a visible
    // line across the track.
    sc.near = 1; sc.far = 900;
    sc.left = -280; sc.right = 280; sc.top = 280; sc.bottom = -280;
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
      // Physical inverse-square decay; intensity is candela. Cool grey-blue
      // light with a wide, soft penumbra so the pool melts into the night
      // instead of cutting a daylight circle around the cat.
      const spot = new THREE.SpotLight(0xaebadd, 0, 90, Math.PI / 3.6, 0.95, 2);
      spot.castShadow = false; // sun handles shadows; spots add sheen/pools
      const target = new THREE.Object3D();
      scene.add(target);
      spot.target = target;
      spot.visible = false;
      scene.add(spot);
      this.floods.push({ spot, target, side });
    }

    this.pmrem = new THREE.PMREMGenerator(renderer.renderer);
    this._envRT = null;
    this._skyTex = null;
    this._focus = new THREE.Vector3(); // last known cat position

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
    this.renderer.bloomPass.threshold = p.bloomThreshold;

    for (const f of this.floods) f.spot.visible = p.floodlights;
    if (p.floodlights) {
      for (const f of this.floods) f.spot.intensity = 550;
      // Place the spots immediately: presets can change in the menu, where
      // the per-frame update() doesn't run — without this the spots sit at
      // the origin, at ground level, and white out the start line.
      this._placeFloods();
    }

    // Gradient sky: the visible backdrop AND the PMREM environment source.
    this._skyTex?.dispose();
    this._skyTex = makeSkyTexture(p.sky);
    this.scene.background = this._skyTex;

    this._envRT?.dispose();
    this._envRT = this.pmrem.fromEquirectangular(this._skyTex);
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
    this._focus.copy(focusPos);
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

    if (this.preset.floodlights) this._placeFloods();
  }

  _placeFloods() {
    for (const f of this.floods) {
      f.spot.position.set(f.side * 16, 10, this._focus.z + 6);
      f.target.position.set(this._focus.x * 0.5, 0, this._focus.z + 6);
    }
  }
}
