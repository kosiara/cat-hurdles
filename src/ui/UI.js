import { BREEDS } from '../cat/Breeds.js';
import { STORAGE_KEY, isRaceMode } from '../core/config.js';

// DOM UI: menus, HUD, pause, settings, results. Pure presentation — the Game
// drives state transitions through show/hide and reads selections from here.

const MODE_DESC = {
  endless: 'Run as far as you can. Hurdles ramp up — survive with 3 lives.',
  race: '400 m against four AI cats. Ten flights of hurdles. Beat the clock.',
  trick: 'Score big with clean, last-second jumps. Perfect jumps grant speed boosts.',
  meteor: 'The 400m race under a heavy meteorite shower. One step into a crater and you are out.',
};

const $ = (id) => document.getElementById(id);

function defaultSave() {
  return {
    settings: { volume: 0.7, shadows: 'medium', zoom: 'default' },
    scores: {},
  };
}

export class UI {
  constructor() {
    this.screens = {
      loading: $('loading'), menu: $('menu'), countdown: $('countdown'),
      hud: $('hud'), pause: $('pause'), settings: $('settings'), results: $('results'),
    };
    this.save = this._load();

    this.breedIndex = 0; // European Shorthair is the default cat
    this.timeOfDay = 'day';
    this.difficulty = 'medium';
    this.mode = 'endless';

    // Callbacks set by Game.
    this.onBreedChange = null;
    this.onTimeOfDayChange = null;
    this.onStart = null;
    this.onPauseContinue = null;
    this.onRestart = null;
    this.onQuit = null;
    this.onResetCamera = null;
    this.onSettingsChanged = null;
    this.onAnyClick = null;

    this._bind();
    this._applySaveToControls();
    this.refreshBreed();
    this._refreshModeDesc();
  }

  // ---------------- Persistence ----------------

  _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return { ...defaultSave(), ...JSON.parse(raw) };
    } catch { /* corrupted save */ }
    return defaultSave();
  }

  persist() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.save)); } catch { /* quota */ }
  }

  scoreKey() { return `${this.mode}-${this.difficulty}`; }

  /** Returns true if this is a new record. Races store best (lowest) time. */
  submitScore(value) {
    const key = this.scoreKey();
    const prev = this.save.scores[key];
    const better = isRaceMode(this.mode)
      ? (prev === undefined || value < prev)
      : (prev === undefined || value > prev);
    if (better) {
      this.save.scores[key] = value;
      this.persist();
    }
    return better;
  }

  // ---------------- Wiring ----------------

  _bind() {
    document.addEventListener('pointerdown', () => this.onAnyClick?.(), { capture: true });
    document.addEventListener('keydown', () => this.onAnyClick?.(), { capture: true });

    $('breed-prev').addEventListener('click', () => this._cycleBreed(-1));
    $('breed-next').addEventListener('click', () => this._cycleBreed(1));

    for (const btn of $('tod-row').children) {
      btn.addEventListener('click', () => {
        this._select($('tod-row'), btn);
        this.timeOfDay = btn.dataset.tod;
        this.onTimeOfDayChange?.(this.timeOfDay);
      });
    }
    for (const btn of $('diff-row').children) {
      btn.addEventListener('click', () => {
        this._select($('diff-row'), btn);
        this.difficulty = btn.dataset.diff;
        this.onBreedChange?.(this.breed); // stats depend on difficulty
        this._refreshHighscore();
      });
    }
    for (const btn of $('mode-row').children) {
      btn.addEventListener('click', () => {
        this._select($('mode-row'), btn);
        this.mode = btn.dataset.mode;
        this._refreshModeDesc();
        this._refreshHighscore();
      });
    }

    $('start-btn').addEventListener('click', () => this.onStart?.());
    $('pause-continue').addEventListener('click', () => this.onPauseContinue?.());
    $('pause-restart').addEventListener('click', () => this.onRestart?.());
    $('pause-quit').addEventListener('click', () => this.onQuit?.());
    $('pause-resetcam').addEventListener('click', () => this.onResetCamera?.());
    $('pause-settings').addEventListener('click', () => {
      this._settingsReturn = 'pause';
      this.show('settings');
    });
    $('settings-back').addEventListener('click', () => {
      this.show(this._settingsReturn ?? 'menu');
    });
    $('results-again').addEventListener('click', () => this.onRestart?.());
    $('results-menu').addEventListener('click', () => this.onQuit?.());

    $('set-volume').addEventListener('input', (e) => {
      this.save.settings.volume = e.target.value / 100;
      this._settingsChanged();
    });
    $('set-shadows').addEventListener('change', (e) => {
      this.save.settings.shadows = e.target.value;
      this._settingsChanged();
    });
    $('set-zoom').addEventListener('change', (e) => {
      this.save.settings.zoom = e.target.value;
      this._settingsChanged();
    });
    $('set-reset-scores').addEventListener('click', () => {
      this.save.scores = {};
      this.persist();
      this._refreshHighscore();
    });
  }

  _settingsChanged() {
    this.persist();
    this.onSettingsChanged?.(this.save.settings);
  }

  _applySaveToControls() {
    $('set-volume').value = Math.round(this.save.settings.volume * 100);
    $('set-shadows').value = this.save.settings.shadows;
    $('set-zoom').value = this.save.settings.zoom;
  }

  _select(row, btn) {
    for (const b of row.children) b.classList.toggle('selected', b === btn);
  }

  // ---------------- Breed / menu ----------------

  get breed() { return BREEDS[this.breedIndex]; }

  _cycleBreed(dir) {
    this.breedIndex = (this.breedIndex + dir + BREEDS.length) % BREEDS.length;
    this.refreshBreed();
    this.onBreedChange?.(this.breed);
  }

  refreshBreed() {
    const b = this.breed;
    $('breed-name').textContent = b.name;
    $('breed-desc').textContent = b.desc;
    $('stat-speed').style.width = `${b.stats.speed * 100}%`;
    $('stat-jump').style.width = `${b.stats.jump * 100}%`;
    $('stat-agility').style.width = `${b.stats.agility * 100}%`;
    $('stat-weight').style.width = `${b.stats.weight * 100}%`;
    this._refreshHighscore();
  }

  _refreshModeDesc() {
    document.getElementById('mode-desc').textContent = MODE_DESC[this.mode];
    document.getElementById('hud-tier-label').textContent =
      this.mode === 'trick' ? 'COMBO' : isRaceMode(this.mode) ? 'PLACE' : 'TIER';
  }

  _refreshHighscore() {
    const v = this.save.scores[this.scoreKey()];
    let text = '';
    if (v !== undefined) {
      text = isRaceMode(this.mode)
        ? `Best time: ${v.toFixed(2)} s`
        : this.mode === 'trick'
          ? `Best score: ${Math.round(v)}`
          : `Best distance: ${Math.round(v)} m`;
    }
    $('menu-highscore').textContent = text;
  }

  // ---------------- Screens ----------------

  show(name) {
    for (const [key, el] of Object.entries(this.screens)) {
      el.classList.toggle('visible', key === name);
    }
    // HUD stays up underneath transparent overlays.
    if (name === 'countdown') this.screens.hud.classList.add('visible');
  }

  setLoading(frac, text) {
    $('loading-fill').style.width = `${Math.round(frac * 100)}%`;
    if (text) $('loading-text').textContent = text;
  }

  showCountdown(text) {
    const el = $('countdown-num');
    el.textContent = text;
    // retrigger CSS animation
    el.style.animation = 'none';
    void el.offsetHeight;
    el.style.animation = '';
  }

  hideCountdown() {
    this.screens.countdown.classList.remove('visible');
    $('countdown-num').textContent = '';
  }

  showKeyHints() {
    $('key-hints').classList.add('show');
    clearTimeout(this._hintTimer);
    this._hintTimer = setTimeout(() => $('key-hints').classList.remove('show'), 5000);
  }

  // ---------------- HUD ----------------

  setHud({ distance, speed, tierText, time, combo, knocked, lives, maxLives }) {
    $('hud-distance').textContent = `${Math.floor(distance)} m`;
    $('hud-speed').textContent = `${speed.toFixed(1)} m/s`;
    $('hud-tier').textContent = tierText;
    $('hud-time').textContent = time.toFixed(2);
    $('hud-knocked').textContent = String(knocked);
    $('hud-combo').textContent = combo > 1 ? `x${combo}` : '';

    if (maxLives > 0) {
      const el = $('hud-lives');
      if (el.childElementCount !== maxLives) {
        el.innerHTML = Array.from({ length: maxLives })
          .map(() => '<span class="life">🐾</span>').join('');
      }
      [...el.children].forEach((c, i) => c.classList.toggle('lost', i >= lives));
    } else {
      $('hud-lives').innerHTML = '';
    }
  }

  setSprint(on) {
    if (this._sprintShown === on) return;
    this._sprintShown = on;
    $('sprint-sign').classList.toggle('show', on);
  }

  toast(text, ms = 1300) {
    const el = $('hud-toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  // ---------------- Results ----------------

  showResults(title, rows, medal = null) {
    $('results-title').textContent = title;
    $('results-stats').innerHTML = rows
      .map((r) => `<div class="row${r.record ? ' new-record' : ''}">
        <span>${r.label}</span><span>${r.value}</span></div>`)
      .join('');
    const medalEl = $('results-medal');
    if (medal) {
      medalEl.innerHTML = `<span class="medal-emoji">${medal.emoji}</span>${medal.text}`;
      medalEl.classList.remove('hidden');
    } else {
      medalEl.classList.add('hidden');
    }
    this.show('results');
  }
}
