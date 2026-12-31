import { Renderer } from './render/Renderer.js';
import { initRapier, Physics } from './core/Physics.js';
import { CatFactory } from './cat/CatFactory.js';
import { Sound } from './audio/Sound.js';
import { UI } from './ui/UI.js';
import { TouchControls } from './ui/TouchControls.js';
import { Game } from './core/Game.js';
import { BREEDS } from './cat/Breeds.js';

// Boot sequence: init physics WASM + load (or fall back from) the cat GLB,
// then hand everything to the Game state machine.

async function boot() {
  const ui = new UI();
  ui.setLoading(0.05, 'Starting physics engine…');

  await initRapier();
  ui.setLoading(0.3, 'Loading cat model…');

  const catFactory = new CatFactory();
  await catFactory.load((frac) => ui.setLoading(0.3 + frac * 0.5, 'Loading cat model…'));
  ui.setLoading(0.85, 'Building stadium…');

  const canvas = document.getElementById('game-canvas');
  const renderer = new Renderer(canvas);
  const physics = new Physics();
  const sound = new Sound();

  const game = new Game({ renderer, physics, ui, sound, catFactory });

  // Phones/tablets get on-screen controls (stick, JUMP, latching TURBO).
  if (TouchControls.isMobile()) {
    document.body.classList.add('mobile');
    game.touchControls = new TouchControls(game.input);
  }

  ui.setLoading(1, 'Ready!');
  game.start();
  applyDebugParams(game, ui);
}

/**
 * Dev/testing hooks via URL params, e.g. ?autostart=1&mode=race&tod=night
 * &breed=bengal&autojump=1200 — handy for automated smoke tests.
 */
function applyDebugParams(game, ui) {
  window.__game = game; // inspection hook for automated smoke tests
  const params = new URLSearchParams(location.search);
  if (params.get('tod')) {
    ui.timeOfDay = params.get('tod');
    game.applyTimeOfDay(ui.timeOfDay);
  }
  if (params.get('mode')) ui.mode = params.get('mode');
  if (params.get('breed')) {
    const idx = BREEDS.findIndex((b) => b.id === params.get('breed'));
    if (idx >= 0) {
      ui.breedIndex = idx;
      ui.refreshBreed();
      game.setBreed(ui.breed);
    }
  }
  if (params.get('autostart')) game.startRace();
  const jumpMs = Number(params.get('autojump'));
  if (jumpMs > 0) {
    setInterval(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      setTimeout(() => window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' })), 250);
    }, jumpMs);
  }
}

boot().catch((err) => {
  console.error('Boot failed:', err);
  const el = document.getElementById('loading-text');
  if (el) el.textContent = `Failed to start: ${err.message}`;
});
