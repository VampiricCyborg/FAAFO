import type { Quality } from '../save/save';

export interface HudEvents {
  onNew(): void;
  onContinue(): void;
  onPause(paused: boolean): void;
  onTime(time: number): void;
  onQuality(quality: Quality): void;
  onVolume(volume: number): void;
}

const DEFAULT_VOLUME = 0.6;

/** Speed, time slider, title screen and pause menu. The markup is in index.html. */
export class Hud {
  private readonly speed = element('speed');
  private readonly time = element<HTMLInputElement>('time');
  private readonly auto = element<HTMLInputElement>('auto-time');
  private readonly menu = element('menu');
  private readonly title = element('title-actions');
  private readonly paused = element('pause-actions');
  private readonly continueButton = element('continue');
  private readonly quality = element<HTMLSelectElement>('quality');
  private readonly sound = element('sound');
  private shownSpeed = -1;
  private started = false;
  private volume = 0;

  constructor(private readonly events: HudEvents) {
    const start = (action: () => void) => (): void => {
      this.started = true;
      this.menu.hidden = true;
      action();
    };
    element('new').addEventListener('click', start(() => events.onNew()));
    this.continueButton.addEventListener('click', start(() => events.onContinue()));
    element('resume').addEventListener('click', () => this.setPaused(false));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !e.repeat && this.started) this.setPaused(this.menu.hidden === true);
    });
    this.time.addEventListener('input', () => events.onTime(this.time.valueAsNumber));
    this.quality.addEventListener('change', () => events.onQuality(this.quality.value as Quality));
    this.sound.addEventListener('click', () => {
      this.setVolume(this.volume > 0 ? 0 : DEFAULT_VOLUME);
      events.onVolume(this.volume);
    });
    // Give the keyboard back to the car after using a control.
    for (const control of [this.time, this.auto, this.quality, this.sound]) {
      control.addEventListener('change', () => control.blur());
      control.addEventListener('pointerup', () => setTimeout(() => control !== this.quality && control.blur()));
    }
  }

  get autoTime(): boolean {
    return this.auto.checked;
  }

  showTitle(canContinue: boolean): void {
    this.continueButton.hidden = !canContinue;
    this.title.hidden = false;
    this.paused.hidden = true;
    this.menu.hidden = false;
  }

  setPaused(paused: boolean): void {
    this.title.hidden = true;
    this.paused.hidden = false;
    this.menu.hidden = !paused;
    this.events.onPause(paused);
  }

  setSettings(quality: Quality, volume: number): void {
    this.quality.value = quality;
    this.setVolume(volume);
  }

  setSpeed(kmh: number): void {
    const rounded = Math.round(kmh);
    if (rounded === this.shownSpeed) return;
    this.shownSpeed = rounded;
    this.speed.textContent = String(rounded);
  }

  setTime(time: number): void {
    this.time.valueAsNumber = time;
  }

  private setVolume(volume: number): void {
    this.volume = volume;
    this.sound.textContent = volume > 0 ? 'Sound on' : 'Sound off';
  }
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found as T;
}
