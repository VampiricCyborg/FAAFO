import { config } from '../config';
import type { WeatherKind } from '../environment/Weather';
import type { Quality } from '../save/save';

export interface HudEvents {
  onNew(): void;
  onContinue(): void;
  onPause(paused: boolean): void;
  onTime(time: number): void;
  onQuality(quality: Quality): void;
  onVolume(volume: number): void;
  onCreative(on: boolean): void;
  onWeather(kind: WeatherKind, intensity: number): void;
}

const DEFAULT_VOLUME = 0.6;
const CREATIVE_KEY = 'faafo.creative'; // a preference, so not part of the save

/** Speed, time slider, title screen and pause menu. The markup is in index.html. */
export class Hud {
  private readonly speed = element('speed');
  private readonly time = element<HTMLInputElement>('time');
  private readonly auto = element<HTMLInputElement>('auto-time');
  private readonly weather = element<HTMLSelectElement>('weather');
  private readonly strength = element<HTMLInputElement>('weather-strength');
  private readonly autoWeatherBox = element<HTMLInputElement>('auto-weather');
  private readonly menu = element('menu');
  private readonly title = element('title-actions');
  private readonly paused = element('pause-actions');
  private readonly continueButton = element('continue');
  private readonly quality = element<HTMLSelectElement>('quality');
  private readonly sound = element('sound');
  private readonly creativeBox = element<HTMLInputElement>('creative');
  private readonly wasted = element('wasted');
  private readonly notice = element('notice');
  private noticeTimer = 0;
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
    const chooseWeather = (): void => {
      const kind = this.weather.value as WeatherKind;
      if (kind !== 'clear' && this.strength.valueAsNumber === 0) {
        this.strength.valueAsNumber = config.weather.defaultIntensity;
      }
      this.strength.disabled = kind === 'clear';
      this.autoWeatherBox.checked = false;
      events.onWeather(kind, kind === 'clear' ? 0 : this.strength.valueAsNumber);
    };
    this.weather.addEventListener('change', chooseWeather);
    this.strength.addEventListener('input', chooseWeather);
    this.quality.addEventListener('change', () => events.onQuality(this.quality.value as Quality));
    this.sound.addEventListener('click', () => {
      this.setVolume(this.volume > 0 ? 0 : DEFAULT_VOLUME);
      events.onVolume(this.volume);
    });
    try {
      this.creativeBox.checked = localStorage.getItem(CREATIVE_KEY) === '1';
    } catch {
      // Storage is blocked: start in the normal mode.
    }
    this.creativeBox.addEventListener('change', () => {
      try {
        localStorage.setItem(CREATIVE_KEY, this.creative ? '1' : '0');
      } catch {
        // The choice still holds until the page closes.
      }
      events.onCreative(this.creative);
    });
    // Give the keyboard back to the car after using a control.
    for (const control of [this.time, this.auto, this.weather, this.strength, this.autoWeatherBox, this.quality, this.sound, this.creativeBox]) {
      control.addEventListener('change', () => control.blur());
      control.addEventListener('pointerup', () => setTimeout(() => control !== this.quality && control !== this.weather && control.blur()));
    }
  }

  get autoTime(): boolean {
    return this.auto.checked;
  }

  get autoWeather(): boolean {
    return this.autoWeatherBox.checked;
  }

  setWeather(kind: WeatherKind, intensity: number): void {
    if (this.weather.value !== kind) this.weather.value = kind;
    this.strength.disabled = kind === 'clear';
    if (Math.abs(this.strength.valueAsNumber - intensity) > 0.01) this.strength.valueAsNumber = intensity;
  }

  /** Free travel from the map, and nothing wrecks the car. */
  get creative(): boolean {
    return this.creativeBox.checked;
  }

  setCreative(on: boolean): void {
    this.creativeBox.checked = on;
    this.creativeBox.dispatchEvent(new Event('change')); // remembered as if clicked
  }

  showWasted(on: boolean): void {
    this.wasted.hidden = !on;
    document.body.classList.toggle('wasted', on);
  }

  /** A short message that goes away by itself. */
  showNotice(text: string): void {
    this.notice.textContent = text;
    this.notice.hidden = false;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => (this.notice.hidden = true), 6000);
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
