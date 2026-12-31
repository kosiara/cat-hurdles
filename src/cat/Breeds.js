// The six playable breeds. Stats are normalized 0..1 for the menu bars and
// mapped to gameplay values in CatController.
//
//  speed   -> top running speed
//  jump    -> jump impulse (arc height)
//  agility -> lane-switch snappiness & air control
//  weight  -> momentum: heavier cats stumble less from clips but land harder
//             and accelerate slower

export const BREEDS = [
  {
    id: 'european',
    name: 'European Shorthair',
    desc: 'Balanced all-rounder. Reliable in every event.',
    stats: { speed: 0.6, jump: 0.6, agility: 0.6, weight: 0.5 },
    visual: {
      tint: 0xa98c6a, accent: 0x6e5844, scale: 1.0, length: 1.0, gaitAmp: 1.0,
      tailScale: 1.0, fluff: 0.3, earScale: 1.0, pattern: 'tabby',
    },
  },
  {
    id: 'mainecoon',
    name: 'Maine Coon',
    desc: 'Big and fluffy. High momentum, heavier landings.',
    stats: { speed: 0.65, jump: 0.5, agility: 0.4, weight: 0.95 },
    visual: {
      tint: 0xffffff, accent: 0x7a5c40, scale: 1.18, length: 1.15, gaitAmp: 1.4,
      tailScale: 1.25, fluff: 1.0, earScale: 1.1, pattern: 'tabby',
      useGlb: true, // the bundled maine-cat-final.glb IS this cat
    },
  },
  {
    id: 'siamese',
    name: 'Siamese',
    desc: 'Sleek and fast with razor-sharp lane switching.',
    stats: { speed: 0.85, jump: 0.65, agility: 0.95, weight: 0.3 },
    visual: {
      tint: 0xe8dcc8, accent: 0x4a3326, scale: 0.92, length: 1.0, gaitAmp: 0.95,
      tailScale: 1.05, fluff: 0.1, earScale: 1.2, pattern: 'point',
    },
  },
  {
    id: 'persian',
    name: 'Persian',
    desc: 'Compact plush coat. Steady, forgiving control.',
    stats: { speed: 0.5, jump: 0.5, agility: 0.55, weight: 0.7 },
    visual: {
      tint: 0xd9d2c8, accent: 0xb8aea0, scale: 0.95, length: 0.9, gaitAmp: 1.05,
      tailScale: 0.85, fluff: 0.9, earScale: 0.8, pattern: 'solid',
    },
  },
  {
    id: 'bengal',
    name: 'Bengal',
    desc: 'Explosive athlete with the highest leap arc.',
    stats: { speed: 0.8, jump: 0.95, agility: 0.7, weight: 0.45 },
    visual: {
      tint: 0xd8a44e, accent: 0x5c3a1e, scale: 1.0, length: 1.05, gaitAmp: 1.15,
      tailScale: 0.95, fluff: 0.2, earScale: 1.0, pattern: 'spots',
    },
  },
  {
    id: 'sphynx',
    name: 'Sphynx',
    desc: 'Aerodynamic and hairless. Rapid acceleration.',
    stats: { speed: 0.75, jump: 0.7, agility: 0.8, weight: 0.2 },
    visual: {
      tint: 0xd8b4a4, accent: 0xb08a78, scale: 0.9, length: 0.95, gaitAmp: 0.95,
      tailScale: 0.9, fluff: 0.0, earScale: 1.35, pattern: 'skin',
    },
  },
];

/** Map normalized stats to concrete gameplay numbers. */
export function gameplayStats(breed, difficulty) {
  const s = breed.stats;
  const diffSpeed = {
    easy: 0.85, medium: 1.0, hard: 1.15, veryhard: 1.3, insane: 1.45,
  }[difficulty] ?? 1;
  return {
    // Baseline breed (speed 0.6) hits 18 m/s on medium difficulty.
    topSpeed: (13.8 + s.speed * 7.0) * diffSpeed,    // m/s
    accel: 4.5 + (1 - s.weight) * 4 + s.speed * 2,   // m/s^2
    jumpVel: 7.6 + s.jump * 1.8,                     // m/s initial vertical
    laneSpeed: 6 + s.agility * 7,                    // lateral m/s
    stumbleResist: 0.35 + s.weight * 0.45,           // scales clip slowdown
    landRecovery: 0.08 + s.weight * 0.1,             // s of landing squash
  };
}
