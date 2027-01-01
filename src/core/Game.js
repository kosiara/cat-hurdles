import * as THREE from 'three';
import { Lighting } from '../render/Lighting.js';
import { Environment } from '../render/Environment.js';
import { CameraRig } from '../render/CameraRig.js';
import { HurdleManager } from '../track/HurdleManager.js';
import { MeteorManager } from '../track/MeteorManager.js';
import { CatAnimator } from '../cat/CatAnimator.js';
import { CatController } from '../cat/CatController.js';
import { gameplayStats, BREEDS } from '../cat/Breeds.js';
import { AICat } from '../game/AICat.js';
import { Input } from './Input.js';
import { enableBlurLayer } from '../render/Renderer.js';
import { WORLD_SHIFT, LANE_COUNT, laneX, isRaceMode } from './config.js';

const RACE_DISTANCE = 400;
const START_LIVES = 3;

// Central orchestrator and state machine:
// menu -> countdown -> racing <-> paused -> results -> menu/restart

export class Game {
  constructor({ renderer, physics, ui, sound, catFactory }) {
    this.r = renderer;
    this.physics = physics;
    this.ui = ui;
    this.sound = sound;
    this.catFactory = catFactory;

    this.state = 'menu';
    this.input = new Input();
    this.lighting = new Lighting(this.r.scene, this.r);
    this.environment = new Environment(this.r.scene);
    this.cameraRig = new CameraRig(this.r.camera);
    this.hurdles = new HurdleManager(this.r.scene, physics, sound);
    this.meteors = new MeteorManager(this.r.scene, sound,
      (proximity) => this.cameraRig.addShake(0.15 + proximity * 0.55));
    this.fall = null;   // active pothole-fall animation { t }
    this.replay = null; // finish-line replay: ring buffer + loop state

    this.player = null;        // { rig, animator, controller }
    this.aiCats = [];
    this.clock = new THREE.Clock();
    this.timeScale = 1;

    this.run = null;           // per-run scoring state
    this.countdown = null;     // { step, timer }

    // Muzzle flash for the starter pistol.
    this.flash = new THREE.PointLight(0xffd9a0, 0, 20, 1.6);
    this.flash.position.set(-4, 2, -1);
    this.r.scene.add(this.flash);
    this.flashTimer = 0;

    this._wireUi();
    this._wirePointerOrbit();
    this._wireHurdleEvents();
    this.setBreed(this.ui.breed);
    this.applyTimeOfDay(this.ui.timeOfDay);
    this.applySettings(this.ui.save.settings);
    this.input.onEscape = () => this._togglePause();
  }

  // ---------------- Wiring ----------------

  _wireUi() {
    const ui = this.ui;
    ui.onAnyClick = () => this.sound.unlock();
    ui.onBreedChange = (breed) => { this.sound.click(); this.setBreed(breed); };
    ui.onTimeOfDayChange = (tod) => { this.sound.click(); this.applyTimeOfDay(tod); };
    ui.onSettingsChanged = (s) => this.applySettings(s);
    ui.onStart = () => { this.sound.click(); this.startRace(); };
    ui.onPauseContinue = () => { this.sound.click(); this._togglePause(); };
    ui.onRestart = () => { this.sound.click(); this.startRace(); };
    ui.onQuit = () => { this.sound.click(); this.toMenu(); };
    ui.onResetCamera = () => { this.sound.click(); this.cameraRig.resetView(); };
  }

  /** Click-drag on the 3D view orbits the camera around the cat. */
  _wirePointerOrbit() {
    const canvas = this.r.renderer.domElement;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      this.cameraRig.handleDrag(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX;
      lastY = e.clientY;
    });
    const stop = (e) => {
      dragging = false;
      if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  }

  _wireHurdleEvents() {
    this.hurdles.onClear = (unit, margin) => {
      if (this.state !== 'racing') return;
      const run = this.run;
      run.combo++;
      run.cleared++;
      if (this.ui.mode === 'trick') {
        const perfect = margin < 0.15;
        // Sprinting doubles every point earned — risk and reward.
        const sprintX = this.player.controller.sprinting ? 2 : 1;
        const points = (perfect ? 150 : 50) * run.combo * sprintX;
        run.score += points;
        if (perfect) {
          run.perfects++;
          this.player.controller.boost(2.0);
          this.sound.perfect(run.combo);
          this.ui.toast(`PERFECT! +${points}`);
        } else if (run.combo % 5 === 0) {
          this.ui.toast(`+${points}  (x${run.combo})`);
        }
      } else if (run.combo > 0 && run.combo % 8 === 0) {
        this.sound.cheer(0.5);
        this.ui.toast(`${run.combo} clean hurdles!`);
      }
    };

    this.hurdles.onClip = () => {
      if (this.state !== 'racing') return;
      this.run.combo = 0;
      this.run.knocked++;
      this.player.controller.applyStumble(0.5);
      this.cameraRig.addShake(0.35);
    };

    this.hurdles.onHit = () => {
      if (this.state !== 'racing') return;
      const run = this.run;
      run.combo = 0;
      run.knocked++;
      this.player.controller.applyKnockback();
      this.cameraRig.addShake(0.9);
      this.sound.fail();
      if (!isRaceMode(this.ui.mode)) {
        run.lives--;
        this.ui.toast(run.lives > 0 ? `${run.lives} lives left!` : 'OUT OF LIVES', 1600);
        if (run.lives <= 0) this._endRun(false);
      }
    };
  }

  // ---------------- Configuration ----------------

  setBreed(breed) {
    // Rebuild the player's rig & controller with the new breed.
    if (this.player) {
      this.r.scene.remove(this.player.rig.root);
      this.player.rig.dispose?.();
    }
    const rig = this.catFactory.createRig(breed.visual);
    const animator = new CatAnimator(rig);
    animator.setGait(breed.visual.gaitAmp);
    const stats = gameplayStats(breed, this.ui.difficulty);
    const controller = new CatController(rig, animator, stats);
    controller.reset(0);
    enableBlurLayer(rig.root); // sprint motion trail applies to the cat
    this.r.scene.add(rig.root);
    this.player = { rig, animator, controller, breed };
    if (this.state === 'menu') rig.setIdleClip?.(true);
  }

  applyTimeOfDay(tod) {
    this.lighting.apply(tod);
    this.environment.setTimeOfDay(tod);
  }

  applySettings(s) {
    this.sound.setVolume(s.volume);
    this.lighting.setShadowQuality(s.shadows);
    this.r.setShadowQuality(s.shadows);
    this.cameraRig.setZoomSetting(s.zoom);
  }

  // ---------------- State transitions ----------------

  toMenu() {
    this.state = 'menu';
    this.timeScale = 1;
    this.ui.setSprint(false);
    this.r.setSprintBlur(false);
    this.sound.stopCrowd();
    this.hurdles.reset('menu-none', this.ui.difficulty);
    this.meteors.reset(false);
    this.fall = null;
    this.replay = null;
    this.cameraRig.replayView = false;
    this.player.rig.root.rotation.y = 0;
    this.environment.reset();
    this.environment.setFinishLine(null);
    this._clearAiCats();
    this.player.controller.reset(0);
    this.player.controller.menuIdle = true;
    this.player.rig.setIdleClip?.(true);
    this.cameraRig.mode = 'orbit';
    this.cameraRig.snap();
    this.ui.show('menu');
  }

  startRace() {
    const mode = this.ui.mode;
    this.state = 'countdown';
    this.timeScale = 1;
    this.countdown = { step: 3, timer: 0, pistolFired: false };

    // Fresh run state.
    this.run = {
      time: 0, score: 0, combo: 0, cleared: 0, knocked: 0, perfects: 0,
      lives: isRaceMode(mode) ? 0 : START_LIVES,
      finished: false, place: 0,
      distance: 0, distanceOffset: 0, // offset accumulates across world shifts
    };

    // Stats may depend on difficulty, so rebuild the controller numbers.
    this.player.controller.stats = gameplayStats(this.player.breed, this.ui.difficulty);
    // Race mode: sprint is a 25% overtaking edge, not double speed — the AI
    // field paces 0.97-1.15x of the player, so 2x would trivialise the race.
    this.player.controller.sprintBoost = isRaceMode(mode) ? 1.5 : 2;
    this.player.controller.reset(0);
    this.player.controller.menuIdle = false; // crouch at the line
    this.player.rig.setIdleClip?.(false);

    this.hurdles.reset(mode, this.ui.difficulty);
    this.meteors.reset(mode === 'meteor', this.ui.difficulty);
    this.fall = null;
    this.cameraRig.replayView = false;
    // Record race frames for the finish-line replay loop (2s either side).
    this.replay = isRaceMode(mode)
      ? { time: 0, frames: [], finishT: null, looping: false, loopTime: 0, ptr: 0, prevMod: 0 }
      : null;
    this.player.rig.root.rotation.y = 0;
    this._setupAiCats(mode);
    this.environment.reset();
    this.environment.setFinishLine(isRaceMode(mode) ? RACE_DISTANCE : null);
    this.finishZ = RACE_DISTANCE;

    this.cameraRig.mode = 'follow';
    this.ui.show('countdown');
    this.ui.setHud({
      distance: 0, speed: 0, tierText: '-', time: 0,
      combo: 0, knocked: 0,
      lives: this.run.lives, maxLives: isRaceMode(mode) ? 0 : START_LIVES,
    });
  }

  _setupAiCats(mode) {
    this._clearAiCats();
    if (!isRaceMode(mode)) return;
    const playerStats = this.player.controller.stats;
    const playerLane = this.player.controller.lane;
    const breedPool = BREEDS.filter((b) => b.id !== this.player.breed.id);
    // Three opponents outpace the player's cruise speed and one trails it,
    // so without sprinting (Shift) the player sits around second-to-last —
    // winning takes sprint bursts.
    // Field strength relative to the player (whose stats already scale with
    // difficulty): harder modes field relatively faster opponents, and the
    // whole spread runs ~15% hotter than the old 1.15-1.42x tuning. Beating
    // the leaders takes sustained sprint plus capitalising on their blunders.
    const diffAiK = {
      easy: 0.85, medium: 0.93, hard: 1.0, veryhard: 1.07, insane: 1.14,
    }[this.ui.difficulty] ?? 0.93;
    const paceFactors = [1.32, 1.44, 1.53, 1.63]
      .map((f) => f * diffAiK)
      .sort(() => Math.random() - 0.5);
    let bi = 0;
    for (let lane = 0; lane < LANE_COUNT; lane++) {
      if (lane === playerLane) continue;
      const breed = breedPool[bi++ % breedPool.length];
      const rig = this.catFactory.createRig(breed.visual);
      const factor = paceFactors[bi - 1] + (Math.random() - 0.5) * 0.02;
      const pace = playerStats.topSpeed * factor;
      const ai = new AICat(rig, lane, pace, this.hurdles, this.sound);
      // "Motivation" rubber-band: when the player runs above cruise speed the
      // AI pushes too — slower cats have more headroom, so the field bunches
      // up without the leaders breaking the player's 1.5x sprint ceiling.
      ai.motivationGain = Math.max(0, 0.12 * (1.55 - factor));
      ai.animator.setGait(breed.visual.gaitAmp);
      ai.reset(0);
      enableBlurLayer(rig.root);
      this.r.scene.add(rig.root);
      this.aiCats.push(ai);
    }

    // One or two randomly chosen cats will botch a jump or two this race
    // (crashing through a hurdle); the rest of the field jumps clean.
    const flightCount = Math.max(1, Math.round(this.hurdles.units.length / LANE_COUNT));
    const blunderers = [...this.aiCats].sort(() => Math.random() - 0.5)
      .slice(0, Math.random() < 0.5 ? 1 : 2);
    for (const ai of blunderers) ai.planMistakes(flightCount);
  }

  _clearAiCats() {
    for (const ai of this.aiCats) {
      this.r.scene.remove(ai.rig.root);
      ai.rig.dispose?.();
    }
    this.aiCats.length = 0;
  }

  _togglePause() {
    // Esc inside the settings screen backs out to pause instead of resuming.
    if (this.ui.screens.settings.classList.contains('visible')) {
      if (this.state === 'paused') this.ui.show('pause');
      return;
    }
    if (this.state === 'racing') {
      this.state = 'paused';
      this.ui.show('pause');
    } else if (this.state === 'paused') {
      this.state = 'racing';
      this.ui.show('hud');
    }
  }

  _firePistol() {
    this.sound.pistol();
    this.flash.intensity = 60;
    this.flash.position.set(laneX(0) - 2, 1.6, this.player.controller.position.z);
    this.flashTimer = 0.16;
    this.cameraRig.addShake(0.5);
    this.player.controller.go();
    for (const ai of this.aiCats) ai.go();
    this.sound.startCrowd();
    this.ui.showKeyHints();
  }

  _endRun(finishedRace) {
    const run = this.run;
    const mode = this.ui.mode;
    run.finished = true;
    this.state = 'results';
    this.ui.setSprint(false);
    this.r.setSprintBlur(false);
    this.sound.stopCrowd();

    const rows = [];
    let record = false;

    if (isRaceMode(mode)) {
      const time = run.time;
      const place = 1 + this.aiCats.filter(
        (a) => a.finished && a.finishTime < time,
      ).length;
      run.place = place;
      if (finishedRace) {
        record = this.ui.submitScore(time);
        this.sound.finish();
      }
      const medal = ['🥇', '🥈', '🥉'][place - 1] ?? '';
      rows.push(
        { label: 'Finish time', value: `${time.toFixed(2)} s`, record },
        { label: 'Place', value: `${place} / ${this.aiCats.length + 1} ${medal}` },
        { label: 'Hurdles knocked', value: run.knocked },
      );
      const ordinal = ['1st', '2nd', '3rd', '4th', '5th'][place - 1] ?? `${place}th`;
      this.ui.showResults(
        finishedRace ? 'REPLAY PLAYING!' : 'RACE OVER',
        rows,
        finishedRace ? { emoji: medal || '🎖️', text: `${ordinal} place` } : null,
      );
    } else if (mode === 'trick') {
      record = this.ui.submitScore(run.score);
      rows.push(
        { label: 'Score', value: Math.round(run.score), record },
        { label: 'Perfect jumps', value: run.perfects },
        { label: 'Hurdles cleared', value: run.cleared },
        { label: 'Distance', value: `${Math.floor(run.distance ?? 0)} m` },
      );
      this.ui.showResults('RUN COMPLETE', rows);
      this.sound.finish();
    } else {
      const dist = Math.floor(run.distance ?? 0);
      record = this.ui.submitScore(dist);
      rows.push(
        { label: 'Distance', value: `${dist} m`, record },
        { label: 'Hurdles cleared', value: run.cleared },
        { label: 'Hurdles knocked', value: run.knocked },
        { label: 'Top tier reached', value: this.hurdles.tierFor(dist) },
      );
      this.ui.showResults('RUN COMPLETE', rows);
      if (dist > 100) this.sound.finish(); else this.sound.fail();
    }
  }

  // ---------------- Main loop ----------------

  start() {
    this.toMenu();
    const loop = () => {
      requestAnimationFrame(loop);
      const rawDt = Math.min(this.clock.getDelta(), 0.05);
      this.update(rawDt * this.timeScale, rawDt);
      this.r.render();
    };
    loop();
  }

  update(dt, rawDt) {
    const ctrl = this.player.controller;

    // Muzzle flash decay runs on raw time so it works through slow-mo.
    if (this.flashTimer > 0) {
      this.flashTimer -= rawDt;
      this.flash.intensity = Math.max(0, this.flashTimer / 0.16) * 60;
    }

    switch (this.state) {
      case 'menu': {
        ctrl.update(dt, null);
        this.cameraRig.update(dt, ctrl.position, 0);
        break;
      }

      case 'countdown': {
        const cd = this.countdown;
        cd.timer -= dt;
        if (cd.timer <= 0 && cd.step > 0) {
          this.ui.showCountdown(String(cd.step));
          this.sound.countdownBeep(false);
          cd.step--;
          cd.timer = 1.0;
        } else if (cd.step === 0 && cd.timer <= 0 && !cd.pistolFired) {
          cd.pistolFired = true;
          this.ui.showCountdown('GO!');
          this.sound.countdownBeep(true);
          this._firePistol();
          this.state = 'racing';
          // Let "GO!" linger briefly, then drop to the plain HUD.
          setTimeout(() => {
            this.ui.hideCountdown();
            if (this.state === 'racing') this.ui.show('hud');
          }, 700);
        }
        ctrl.update(dt, null);
        for (const ai of this.aiCats) ai.update(dt, 0, this.finishZ);
        this.cameraRig.update(dt, ctrl.position, 0);
        this.lighting.update(ctrl.position);
        break;
      }

      case 'racing': {
        const run = this.run;
        run.time += dt;

        // Pothole fall: the cat swirls down into the crater, then the run
        // ends with every life gone.
        if (this.fall) {
          this.fall.t += dt;
          const root = this.player.rig.root;
          root.rotation.y += dt * 11;
          root.position.y -= dt * (1.2 + this.fall.t * 2.5);
          root.scale.setScalar(Math.max(0.35, 1 - this.fall.t * 0.5));
          this.meteors.update(dt, ctrl.position.z);
          this.cameraRig.update(dt, ctrl.position, 0);
          this.lighting.update(ctrl.position);
          if (this.fall.t > 1.15) {
            this.fall = null;
            root.scale.setScalar(1);
            root.rotation.y = 0;
            run.lives = 0;
            this._endRun(false);
          }
          break;
        }

        const ev = ctrl.update(dt, this.input);
        if (ev.jumped) this.sound.jump();
        if (ev.landed >= 0) this.sound.land(ev.landed);
        if (ev.stepped) this.sound.footstep();
        if (ev.laneChanged) this.sound.click();

        run.distance = run.distanceOffset + ctrl.position.z;

        this.hurdles.collide(ctrl);
        this.hurdles.update(dt, ctrl.position.z, ctrl.speed, run.distance);
        this.meteors.update(dt, ctrl.position.z);
        this.physics.step(dt);

        // Stepping into a meteor crater: begin the fatal swirl-down.
        if (ctrl.grounded && this.meteors.holeAt(ctrl.position)) {
          this.fall = { t: 0 };
          this.sound.fail?.();
          this.cameraRig.addShake(0.5);
          break;
        }

        // How far above cruise speed the player is running (1 = full sprint).
        const paceNorm = THREE.MathUtils.clamp(
          (ctrl.speed / ctrl.stats.topSpeed - 1) / 0.5, 0, 1,
        );
        for (const ai of this.aiCats) ai.update(dt, run.time, this.finishZ, paceNorm);

        // Craters claim AI cats too.
        if (this.ui.mode === 'meteor') {
          for (const ai of this.aiCats) {
            if (!ai.fallen && ai.grounded && this.meteors.holeAt(ai.position)) {
              ai.fallOut();
            }
          }
        }

        this._recordReplay(dt);

        // Race finish: brief slow-motion photo finish.
        if (isRaceMode(this.ui.mode) && ctrl.position.z >= this.finishZ && !run.finished) {
          this.timeScale = 0.25;
          this.cameraRig.addShake(0.2);
          run.finished = true;
          if (this.replay) this.replay.finishT = this.replay.time;
          setTimeout(() => {
            this.timeScale = 1;
            this._endRun(true);
          }, 650);
        }

        // Sprint feedback: HUD sign + slight speed-blur trail.
        const sprinting = !!ctrl.sprinting && ctrl.running;
        this.ui.setSprint(sprinting);
        this.r.setSprintBlur(sprinting);

        this._updateHud();
        this.environment.update(ctrl.position.z);
        this.cameraRig.update(dt, ctrl.position, ctrl.speed / 14);
        this.lighting.update(ctrl.position);
        this._maybeShiftWorld();
        break;
      }

      case 'paused':
      case 'settings-from-pause':
        break; // frozen frame behind the overlay

      case 'results': {
        // Once the after-finish beat is captured, loop the photo-finish
        // moment forever behind the results popup.
        if (this.replay?.looping) {
          this._playReplay(dt);
          break;
        }
        // Let debris settle and the cat trot out in the background while the
        // replay recorder captures the 2s after the line.
        ctrl.update(dt, null);
        this.hurdles.update(dt, ctrl.position.z, ctrl.speed);
        this.physics.step(dt);
        for (const ai of this.aiCats) ai.update(dt, this.run.time, this.finishZ);
        this._recordReplay(dt);
        this.cameraRig.update(dt, ctrl.position, 0);
        break;
      }
    }

    this.input.update();
  }

  _updateHud() {
    const run = this.run;
    const ctrl = this.player.controller;
    const mode = this.ui.mode;
    let tierText;
    if (isRaceMode(mode)) {
      const ahead = this.aiCats
        .filter((a) => !a.fallen && a.position.z > ctrl.position.z).length;
      tierText = `${ahead + 1}/${this.aiCats.length + 1}`;
    } else if (mode === 'trick') {
      tierText = String(Math.round(run.score));
    } else {
      tierText = String(this.hurdles.tierFor(run.distance));
    }
    this.ui.setHud({
      distance: run.distance,
      speed: ctrl.speed,
      tierText,
      time: run.time,
      combo: run.combo,
      knocked: run.knocked,
      lives: run.lives,
      maxLives: isRaceMode(mode) ? 0 : START_LIVES,
    });
  }

  /** Record one frame of the race into the replay ring buffer. */
  _recordReplay(dt) {
    const rp = this.replay;
    if (!rp || rp.looping) return;
    rp.time += dt;
    const c = this.player.controller;
    rp.frames.push({
      t: rp.time,
      p: {
        x: c.position.x, y: c.position.y, z: c.position.z,
        speed: c.speed, vy: c.vy, lean: c.lean, grounded: c.grounded,
      },
      ai: this.aiCats.map((a) => ({
        x: a.position.x, y: a.position.y, z: a.position.z,
        speed: a.speed, vy: a.vy, grounded: a.grounded,
      })),
    });
    if (rp.finishT === null) {
      // Pre-finish: keep only the trailing 2.2s.
      while (rp.frames.length && rp.frames[0].t < rp.time - 2.2) rp.frames.shift();
    } else if (rp.time >= rp.finishT + 2) {
      // Captured 2s past the line: trim to the 4s window and start looping.
      const start = rp.finishT - 2;
      rp.frames = rp.frames.filter((f) => f.t >= start);
      rp.looping = rp.frames.length > 1;
      rp.loopTime = 0;
      rp.ptr = 0;
      rp.prevMod = 0;
      this.cameraRig.replayView = rp.looping;
      this.cameraRig.snap();
    }
  }

  /** Infinitely replay the recorded finish-line moment behind the results. */
  _playReplay(dt) {
    const rp = this.replay;
    const frames = rp.frames;
    const start = frames[0].t;
    const dur = frames[frames.length - 1].t - start;
    rp.loopTime += dt;
    const mod = rp.loopTime % dur;
    if (mod < rp.prevMod) { rp.ptr = 0; this.cameraRig.snap(); } // loop wrapped
    rp.prevMod = mod;
    const t = start + mod;
    while (rp.ptr < frames.length - 1 && frames[rp.ptr + 1].t <= t) rp.ptr++;
    const f = frames[rp.ptr];

    const root = this.player.rig.root;
    root.position.set(f.p.x, f.p.y, f.p.z);
    this.player.animator.update(dt, {
      state: f.p.grounded ? 'run' : 'air',
      speed: f.p.speed, vy: f.p.vy, lean: f.p.lean ?? 0,
      strideLen: 1.6 + f.p.speed * 0.14,
    });
    this.aiCats.forEach((a, i) => {
      const af = f.ai[i];
      if (!af || a.fallen) return;
      a.rig.root.position.set(af.x, af.y, af.z);
      a.animator.update(dt, {
        state: af.grounded ? 'run' : 'air',
        speed: af.speed, vy: af.vy, lean: 0,
        strideLen: 1.6 + af.speed * 0.14,
      });
    });
    this.cameraRig.update(dt, root.position, f.p.speed / 14);
    this.lighting.update(root.position);
  }

  _maybeShiftWorld() {
    const ctrl = this.player.controller;
    if (ctrl.position.z < WORLD_SHIFT) return;
    const dz = WORLD_SHIFT;
    if (this.run) this.run.distanceOffset += dz;
    ctrl.onWorldShift(dz);
    for (const ai of this.aiCats) ai.onWorldShift(dz);
    this.hurdles.onWorldShift(dz);
    this.meteors.onWorldShift(dz);
    this.environment.onWorldShift(dz);
    this.cameraRig.onWorldShift(dz);
    this.finishZ -= dz;
  }
}
