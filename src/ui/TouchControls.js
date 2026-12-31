// On-screen controls for phones/tablets: a lane stick on the left, JUMP and a
// latching TURBO switch on the right, and a pause button (there's no Esc key
// on a phone). Everything drives the shared Input via synthetic press/release,
// so coyote time, jump buffering and sprint logic behave exactly like keys.

const STICK_TRIGGER = 28;  // px of knob travel that fires a lane change
const STICK_REARM = 12;    // knob must return this close to centre to re-arm
const KNOB_RANGE = 40;     // max visual knob travel

export class TouchControls {
  /** Coarse pointer = phone/tablet. `?mobile=1` forces it for testing. */
  static isMobile() {
    if (new URLSearchParams(location.search).get('mobile')) return true;
    return window.matchMedia('(pointer: coarse)').matches;
  }

  constructor(input) {
    this.input = input;
    this.turbo = false;

    const $ = (id) => document.getElementById(id);
    this.zone = $('stick-zone');
    this.knob = $('stick-knob');
    this.btnJump = $('btn-jump');
    this.btnTurbo = $('btn-turbo');
    this.btnPause = $('btn-pause');

    this._bindStick();
    this._bindButtons();
  }

  // ---------------- Stick (lane switching) ----------------

  _bindStick() {
    let pointerId = null;
    let originX = 0;
    let armed = true; // ready to fire the next lane change

    const reset = () => {
      pointerId = null;
      armed = true;
      this.knob.style.transform = 'translate(0px, 0px)';
    };

    this.zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      pointerId = e.pointerId;
      originX = e.clientX;
      try { this.zone.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    });

    this.zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointerId) return;
      const dx = Math.max(-KNOB_RANGE, Math.min(KNOB_RANGE, e.clientX - originX));
      this.knob.style.transform = `translate(${dx}px, 0px)`;

      if (armed && Math.abs(dx) >= STICK_TRIGGER) {
        armed = false;
        const code = dx > 0 ? 'ArrowRight' : 'ArrowLeft';
        this.input.press(code);
        this.input.release(code); // tap semantics: one lane per flick
      } else if (!armed && Math.abs(dx) <= STICK_REARM) {
        armed = true;             // back near centre: next flick allowed
      }
    });

    this.zone.addEventListener('pointerup', reset);
    this.zone.addEventListener('pointercancel', reset);
  }

  // ---------------- Buttons ----------------

  _bindButtons() {
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };

    this.btnJump.addEventListener('pointerdown', (e) => {
      stop(e);
      this.btnJump.classList.add('pressed');
      this.input.press('Space');     // held state feeds variable jump height
    });
    const jumpUp = (e) => {
      stop(e);
      this.btnJump.classList.remove('pressed');
      this.input.release('Space');
    };
    this.btnJump.addEventListener('pointerup', jumpUp);
    this.btnJump.addEventListener('pointercancel', jumpUp);

    // Turbo is a latch: tap on, tap off.
    this.btnTurbo.addEventListener('pointerdown', (e) => {
      stop(e);
      this.turbo = !this.turbo;
      this.btnTurbo.classList.toggle('active', this.turbo);
      if (this.turbo) this.input.press('ShiftLeft');
      else this.input.release('ShiftLeft');
    });

    this.btnPause.addEventListener('pointerdown', (e) => {
      stop(e);
      this.input.onEscape?.();
    });
  }
}
