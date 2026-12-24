import { config } from '../config';

// Performance HUD, toggled with F3. Frame intervals and CPU time are kept apart:
// vsync pins the interval, so only CPU time shows how much headroom is left.

const WINDOW = 1024; // frames
const SAMPLES = 64; // timings kept per mark label
const BUCKETS = 400;
const BUCKET_MS = 0.25;

interface Timing {
  samples: Float32Array;
  next: number;
  size: number;
}

export class Metrics {
  private readonly intervals = new Float32Array(WINDOW);
  private readonly cpu = new Float32Array(WINDOW);
  private readonly histogram = new Uint16Array(BUCKETS);
  private next = 0;
  private size = 0;
  private intervalSum = 0;
  private cpuSum = 0;
  private frameStart = -1;
  private skip = true;

  private readonly timings = new Map<string, Timing>();
  private readonly counters = new Map<string, number>();
  private readonly panel = document.createElement('pre');
  private lastRender = 0;

  constructor() {
    this.panel.id = 'metrics';
    this.panel.hidden = true;
    document.body.append(this.panel);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'F3') return;
      e.preventDefault(); // F3 is "find" in browsers
      this.panel.hidden = !this.panel.hidden;
    });
    // Time spent hidden is not a frame.
    document.addEventListener('visibilitychange', () => {
      this.skip = true;
    });
  }

  beginFrame(): void {
    const now = performance.now();
    const interval = now - this.frameStart;
    this.frameStart = now;
    if (this.skip) {
      this.skip = false;
      this.intervals[this.next] = 0;
      return;
    }
    if (this.size === WINDOW) {
      const old = this.intervals[this.next]!;
      this.intervalSum -= old;
      this.histogram[this.bucket(old)]!--;
    }
    this.intervals[this.next] = interval;
    this.intervalSum += interval;
    this.histogram[this.bucket(interval)]!++;

    // CPU time for this slot is filled in by endFrame.
    if (this.size === WINDOW) this.cpuSum -= this.cpu[this.next]!;
    this.cpu[this.next] = 0;
  }

  endFrame(): void {
    if (this.intervals[this.next] === 0) return; // first frame after a skip
    const cpu = performance.now() - this.frameStart;
    this.cpu[this.next] = cpu;
    this.cpuSum += cpu;
    this.next = (this.next + 1) % WINDOW;
    if (this.size < WINDOW) this.size++;
  }

  /** Records one timing; the HUD shows the recent mean and maximum. */
  mark(label: string, ms: number): void {
    let t = this.timings.get(label);
    if (!t) {
      t = { samples: new Float32Array(SAMPLES), next: 0, size: 0 };
      this.timings.set(label, t);
    }
    t.samples[t.next] = ms;
    t.next = (t.next + 1) % SAMPLES;
    if (t.size < SAMPLES) t.size++;
  }

  /** Records the current value of a counter. */
  count(label: string, n: number): void {
    this.counters.set(label, n);
  }

  get p99(): number {
    let remaining = Math.floor(this.size * 0.01);
    for (let b = BUCKETS - 1; b >= 0; b--) {
      remaining -= this.histogram[b]!;
      if (remaining < 0) return (b + 1) * BUCKET_MS;
    }
    return 0;
  }

  render(): void {
    const now = performance.now();
    if (this.panel.hidden || now - this.lastRender < config.metrics.refreshMs) return;
    this.lastRender = now;

    const n = Math.max(1, this.size);
    let max = 0;
    for (let i = 0; i < this.size; i++) max = Math.max(max, this.intervals[i]!);
    // Chrome only, and coarse unless started with --enable-precise-memory-info.
    const memory = (performance as { memory?: { usedJSHeapSize: number } }).memory;

    let text =
      `frame p99      ${this.p99.toFixed(1)} ms\n` +
      `frame mean     ${(this.intervalSum / n).toFixed(1)} ms\n` +
      `frame max      ${max.toFixed(1)} ms\n` +
      `cpu mean       ${(this.cpuSum / n).toFixed(2)} ms\n`;
    for (const label of config.metrics.timings) {
      const t = this.timings.get(label);
      text += label.padEnd(15);
      if (!t) {
        text += 'n/a\n';
        continue;
      }
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < t.size; i++) {
        sum += t.samples[i]!;
        peak = Math.max(peak, t.samples[i]!);
      }
      text += `${(sum / t.size).toFixed(2)} ms  max ${peak.toFixed(2)}\n`;
    }
    for (const label of config.metrics.counters) {
      const value = this.counters.get(label);
      text += label.padEnd(15);
      text += value === undefined ? 'n/a\n' : `${Number.isInteger(value) ? value : value.toFixed(1)}\n`;
    }
    text += `js heap        ${memory ? `${(memory.usedJSHeapSize / 1048576).toFixed(0)} MB` : 'n/a'}`;
    this.panel.textContent = text;
  }

  private bucket(ms: number): number {
    return Math.min(BUCKETS - 1, Math.floor(ms / BUCKET_MS));
  }
}
