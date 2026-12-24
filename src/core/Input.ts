// Keyboard state only. Keys are KeyboardEvent.code values, e.g. 'KeyW'.
export class Input {
  private readonly down = new Set<string>();

  constructor() {
    window.addEventListener('keydown', (e) => this.down.add(e.code));
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    // keyup never arrives if focus is lost while a key is held.
    window.addEventListener('blur', () => this.down.clear());
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }
}
