# 🐾 Hurdle Cats

**A 3D physics-based hurdles running game that plays right in your browser.**

Pick one of six cat breeds, choose the time of day, and sprint down the lanes
of a packed athletics stadium — leaping hurdles that don't just block you, but
knock over, spin and tumble across the track with real rigid-body physics when
you clip them.

![Three.js](https://img.shields.io/badge/Three.js-WebGL2-049EF4)
![Rapier](https://img.shields.io/badge/Rapier-physics-orange)
![Vite](https://img.shields.io/badge/Vite-build-646CFF)
![No assets needed](https://img.shields.io/badge/runs-with%20zero%20external%20assets-success)

![Sprinting down the track at full speed](docs/screenshots/gameplay.jpg)

![Pre-race menu with breed, time of day, difficulty and mode selection](docs/screenshots/menu.jpg)

---

## Quick start

```bash
npm install
npm run dev          # development server  → http://localhost:5173
```

or a production build:

```bash
npm run build && npm run preview    # → http://localhost:4173
```

Requires Node 18+ and any modern browser with WebGL2. Works on desktop
(keyboard + mouse) and on phones/tablets (on-screen touch controls appear
automatically).

---

## The game

You are a cat. There are hurdles. Run.

- **Jump** over hurdles — clip one and its bar goes flying with real physics
  while you stumble; hit one head-on and the whole hurdle explodes across the
  track as you get knocked back (and lose a life in survival modes).
- **Switch lanes** to dodge single hurdles — but watch out: clusters span 2–3
  lanes, and full-width walls *must* be jumped.
- **Sprint** with Shift for double speed and **double points** — a glowing
  *SPRINT POINT COMBO ⚡* badge and a motion-blur trail on your cat show it's
  active. High risk, high reward: stumbles hurt a lot more at 25 m/s.
- Jumping feels crisp thanks to **coyote time** (a grace period after running
  off a landing) and **jump buffering** (press jump just before touchdown to
  chain the next leap). Hold the jump key for a higher, floatier arc.

## Game modes

| Mode | Goal | Scoring |
| --- | --- | --- |
| **Endless Sprint** | Run as far as you can with 3 lives | Distance (metres). Difficulty tiers ramp every 140 m: denser hurdles, multi-lane clusters, full-track walls, double-hurdle rhythm sections |
| **400 m Race** | Beat four AI cats over ten flights of hurdles | Finish time, with placement medals and a slow-motion photo finish |
| **Perfect Jump** | Clear hurdles as *late and low* as possible | Points: 50 × combo per clear, **150 × combo for a perfect** (barely clearing the bar). Perfect jumps also grant a temporary speed boost. Sprinting doubles everything |
| **Meteorite Shower** | The 400m race under a heavy meteorite shower | Finish time and placement, like the 400m race — but meteorites streak in at 45° and blast craters into the track (a pulsing ring marks each impact point). One step into a crater spins the cat down into it and **ends the race instantly**. AI cats fall into craters too |

Clean clears build a **combo multiplier**; touching any hurdle resets it.
High scores are saved per mode *and* per difficulty (locally in your browser).

## The six breeds

Each breed trades off **Speed · Jump · Agility · Weight** (heavier cats
stumble less but accelerate slower and land harder):

| Breed | Character |
| --- | --- |
| **European Shorthair** | Balanced all-rounder |
| **Maine Coon** | Big and fluffy — high momentum, heavier landings |
| **Siamese** | Sleek and fast with razor-sharp lane switching |
| **Persian** | Compact plush coat, steady forgiving control |
| **Bengal** | Explosive athlete with the highest leap arc |
| **Sphynx** | Aerodynamic and hairless, rapid acceleration |

## Times of day

- ☀️ **Bright Day** — crisp sunlight, soft shadows, blue sky
- 🌇 **Golden Hour** — low warm sun, long dramatic shadows, amber haze
- 🌙 **Night** — grey-blue darkness lit by floodlight towers with physically
  correct falloff; the lamp heads glow with bloom

## Difficulty

**Easy · Medium · Hard · Very Hard · Insane** — higher difficulties raise base
speed, pack hurdles much closer together, and tighten race hurdle spacing.

## Controls

### Desktop

| Input | Action |
| --- | --- |
| `Space` / `W` / `↑` | Jump (hold for a higher arc) |
| `A` `D` / `←` `→` | Switch lanes |
| `Shift` (hold) | Sprint — 2× speed, 2× points |
| `Esc` | Pause (Continue / Restart / Settings / Reset Camera / Quit) |
| **Mouse drag** | Orbit the camera around your cat from any angle |

### Mobile (shown automatically on touch devices)

- **Left stick** — flick left/right to switch lanes
- **JUMP button** — tap or hold, same buffered-jump feel as the keyboard
- **TURBO switch** — tap to lock sprint on, tap again to release
- **⏸ button** — pause

Settings (in the pause menu) cover volume, shadow quality, camera zoom, and
resetting high scores.

---

## Technology

Everything is generated in code — the game runs with **zero external asset
dependencies** (one optional cat model, see below) and no audio files.

| Area | Tech |
| --- | --- |
| Rendering | [Three.js](https://threejs.org/) (WebGL2), PBR materials, PMREM environment lighting, ACES filmic tone mapping, selective UnrealBloom, cat-following texel-snapped shadow camera |
| Physics | [Rapier](https://rapier.rs/) (`@dimforge/rapier3d-compat`, WASM) for knocked-over hurdle bars/frames and debris; the cat itself is kinematic for crisp, responsive game feel |
| Animation | Fully procedural feline motion (rotary gallop, leap arcs, landing squash, tail balance, lane-lean) driving either rig through one shared abstract pose |
| Audio | 100 % synthesized Web Audio API — countdown beeps, starter pistol, paw-steps synced to the stride, hurdle clatter, crowd ambiance and cheers |
| Build | [Vite](https://vite.dev/), plain ES modules, no framework |

### The cat model

The repo ships with `public/maine-cat-final.glb`, a rigged skinned cat used
for all breeds (tinted and re-proportioned per breed). Two details worth
noting:

- **Automatic rig calibration** — at load time each joint is test-rotated
  around its local axes and the engine measures which way the paw/tail/head
  actually moves in world space, so legs always swing forward/backward no
  matter how the rig's bone rolls were authored.
- **Mandatory fallback** — if the GLB is missing or incompatible, the game
  silently switches to fully procedural articulated cats (jointed legs,
  multi-segment tails, breed-specific coats and patterns) and plays
  identically.

### Other engineering notes

- The stadium is built from **recycled 50 m tiles** (track, stands, crowd,
  floodlight towers) that leapfrog ahead of the cat, and the world origin
  **re-centers every 500 m**, so endless runs never lose float precision.
- The sprint motion blur is **selective**: cats and hurdles are rendered to a
  separate fading trail buffer composited over the frame — the stadium stays
  sharp.
- Mobile touch controls inject synthetic key presses into the same input
  layer, so buffering/coyote/sprint logic is identical on all devices.

## Project layout

```
src/
  core/      game state machine, input, physics world, config
  render/    renderer & post-processing, camera rig, lighting, stadium
  cat/       breeds, GLB rig + procedural fallback, animator, controller
  track/     hurdle spawner, difficulty tiers, knock-over physics
  game/      AI opponents
  audio/     synthesized sound effects
  ui/        menus, HUD, touch controls, settings & high scores
scripts/
  smoke-test.mjs   headless Chrome (CDP) test that plays the game and
                   captures screenshots — no puppeteer required
```

### Testing & debug

```bash
npm run build
npm run preview &
node scripts/smoke-test.mjs
```

Handy debug URL parameters:
`?autostart=1&mode=race&tod=night&breed=bengal&autojump=1100&mobile=1`
