# 🐾 Hurdle Cats

A polished 3D physics-based hurdles running game that runs directly in the
browser. Pick one of six cat breeds, choose a time of day, and sprint down an
athletics stadium track — leaping hurdles that knock over, spin, and tumble
with real rigid-body physics.

![Tech](https://img.shields.io/badge/Three.js-WebGL2-blue)
![Physics](https://img.shields.io/badge/Rapier-rigid--body-orange)

## Quick start

```bash
npm install
npm run dev          # development server  -> http://localhost:5173
# or
npm run build && npm run preview   # production build -> http://localhost:4173
```

Requires Node 18+ and any modern browser with WebGL2.

### The cat model

The repository ships with `public/maine-cat-final.glb` (a rigged, skinned
Maine Coon). If you move the project, keep that file in `public/` — it is
served from the web root as `./maine-cat-final.glb`.

**The GLB is optional.** If the file is missing, fails to parse, or its bone
names don't match, the game automatically falls back to fully procedural
articulated cats (jointed legs, multi-segment tail, breed-specific coats) and
plays identically. You'll see a console note about which rig is in use.

## Controls

| Key | Action |
| --- | --- |
| `Space` / `W` / `↑` | Jump (buffered — press just before landing to chain) |
| `A` / `D` / `←` / `→` | Switch lanes (snappy slide with body lean) |
| `Shift` (hold) | Sprint — double speed while held |
| `Esc` | Pause (Continue / Restart / Settings / Quit) |

Jumping has **coyote time** (a short grace period after running off a rhythm
hurdle's landing) and **jump buffering**, so inputs feel crisp at speed.

## Game modes

- **Endless Sprint** — distance attack with 3 lives. Difficulty tiers ramp:
  more frequent hurdles, 2–3 lane clusters, then full-width walls that must be
  jumped, plus double-hurdle rhythm sections.
- **400 m Race** — ten flights of hurdles against four AI cats, with a finish
  gantry, slow-motion photo finish, and placement medals.
- **Perfect Jump** — trick mode: the later and lower you clear a bar, the
  bigger the combo bonus. Perfect jumps grant a temporary speed boost.

## The six breeds

Each breed trades off speed, jump arc, lane-switch agility and weight
(momentum / stumble resistance): European Shorthair, Maine Coon, Siamese,
Persian, Bengal, Sphynx.

## Times of day

- **Bright Day** — crisp sun, soft PCF shadows, blue sky.
- **Golden Hour** — low warm sun, long shadows, amber haze.
- **Night** — floodlight towers light the track with physical inverse-square
  falloff; the lamp heads glow with selective-threshold bloom.

## Architecture

```
src/
  main.js               boot: Rapier WASM + GLB load + debug URL params
  core/
    config.js           lanes, physics constants, tuning values
    Game.js             state machine (menu/countdown/racing/paused/results)
    Input.js            keyboard with edge detection
    Physics.js          Rapier world wrapper (debris + ground)
  render/
    Renderer.js         WebGL renderer, composer, UnrealBloom, ACES output
    CameraRig.js        3/4 follow cam: look-ahead, speed zoom, shake, orbit
    Lighting.js         time-of-day presets, PMREM gradient sky, floodlights
    Environment.js      recycled stadium tiles: track, stands, towers, finish
  cat/
    Breeds.js           breed stats + visual parameters
    Pose.js             abstract pose (joint angles) shared by both rigs
    CatAnimator.js      procedural gallop / leap / crouch / stumble motion
    CatFactory.js       GLB skinned rig (bone-measured normalization) + fallback
    ProceduralCat.js    primitive-built articulated cat (zero-asset fallback)
    CatController.js    kinematic movement: coyote time, buffering, stumbles
  track/
    HurdleManager.js    spawner, difficulty tiers, physics knock-over, debris
  game/AICat.js         AI opponents with jump timing + occasional clips
  audio/Sound.js        100% synthesized Web Audio SFX (no audio files)
  ui/                   DOM menus, HUD, results, settings (localStorage)
```

Design notes:

- The **cat is kinematic** (hand-integrated motion) for crisp game feel;
  **hurdles become Rapier dynamic bodies** the moment they're clipped,
  inheriting the cat's momentum.
- Both the GLB rig and the procedural rig consume the same abstract **pose**
  from one animator, so animation work benefits both.
- The world **re-centers every 500 m** (cat, camera, hurdles, debris and
  tiles shift back) to keep float precision during endless runs.
- Bloom thresholds sit **above sunlit-surface luminance** per time of day, so
  only genuine highlights (lamp fixtures, the starter pistol flash) glow.

## Testing

```bash
npm run build
npm run preview &          # serves on :4173
node scripts/smoke-test.mjs   # drives the game headlessly via CDP, saves screenshots
```

Debug URL parameters: `?autostart=1&mode=race&tod=night&breed=bengal&autojump=1100`.
