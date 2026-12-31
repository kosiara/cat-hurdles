// Keyboard input with edge detection. Jump buffering / coyote time live in
// CatController; this class only reports presses and held state.

export class Input {
  constructor() {
    this.down = new Set();        // currently held codes
    this.pressed = new Set();     // codes pressed since last update()
    this.onEscape = null;         // callback for pause toggle

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.code === 'Escape') {
        this.onEscape?.();
        return;
      }
      // Avoid page scroll on Space/arrows while playing.
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      this.down.add(e.code);
      this.pressed.add(e.code);
    });

    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  /** Synthetic key press from touch controls (edge + held). */
  press(code) {
    this.down.add(code);
    this.pressed.add(code);
  }

  /** Synthetic key release from touch controls. */
  release(code) {
    this.down.delete(code);
  }

  sprintHeld()   { return this.down.has('ShiftLeft') || this.down.has('ShiftRight'); }
  jumpPressed()  { return this.pressed.has('Space') || this.pressed.has('KeyW') || this.pressed.has('ArrowUp'); }
  jumpHeld()     { return this.down.has('Space') || this.down.has('KeyW') || this.down.has('ArrowUp'); }
  leftPressed()  { return this.pressed.has('KeyA') || this.pressed.has('ArrowLeft'); }
  rightPressed() { return this.pressed.has('KeyD') || this.pressed.has('ArrowRight'); }

  /** Clear edge-triggered presses; call once per frame after consuming. */
  update() { this.pressed.clear(); }
}
