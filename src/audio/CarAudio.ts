import { config } from '../config';
import { mulberry32 } from '../core/rng';
import type { Vehicle } from '../vehicle/Vehicle';

// Synthesised engine, wind and tyre noise. Browsers only allow sound after a
// click, so nothing is created until the volume is first raised.

interface Nodes {
  context: AudioContext;
  master: GainNode;
  engine: OscillatorNode[];
  engineFilter: BiquadFilterNode;
  engineGain: GainNode;
  windFilter: BiquadFilterNode;
  windGain: GainNode;
  tyreGain: GainNode;
}

export class CarAudio {
  private nodes: Nodes | null = null;

  setVolume(volume: number): void {
    if (volume > 0) {
      this.nodes ??= this.create();
      void this.nodes.context.resume();
    }
    this.nodes?.master.gain.setTargetAtTime(volume, this.nodes.context.currentTime, 0.05);
  }

  update(vehicle: Vehicle, throttle: number, playing: boolean): void {
    if (!this.nodes) return;
    const { context, engine, engineFilter, engineGain, windFilter, windGain, tyreGain } = this.nodes;
    const a = config.audio;
    const now = context.currentTime;
    const speed = vehicle.speedKmh;

    // Revs climb through each gear, then drop as the next one takes over.
    let gear = 0;
    while (gear < a.gearTops.length - 1 && speed > a.gearTops[gear]!) gear++;
    const from = gear === 0 ? 0 : a.gearTops[gear - 1]! * a.gearOverlap;
    const revs = Math.min(1, (speed - from) / (a.gearTops[gear]! - from));
    const pitch = a.idleHz + (a.topHz - a.idleHz) * Math.max(0, revs);

    const on = playing ? 1 : 0;
    engine.forEach((osc, i) => osc.frequency.setTargetAtTime(pitch * a.partials[i]!, now, 0.06));
    engineFilter.frequency.setTargetAtTime(250 + revs * 700 + throttle * 900, now, 0.08);
    engineGain.gain.setTargetAtTime(on * (0.1 + revs * 0.08 + throttle * 0.14), now, 0.08);
    const rush = Math.min(1, speed / 140);
    windFilter.frequency.setTargetAtTime(300 + rush * 900, now, 0.2);
    windGain.gain.setTargetAtTime(on * rush * rush * 0.4, now, 0.2);
    tyreGain.gain.setTargetAtTime(on * vehicle.skid * 0.25, now, 0.06);
  }

  private create(): Nodes {
    const context = new AudioContext();
    const master = new GainNode(context, { gain: 0 });
    master.connect(context.destination);

    const engineGain = new GainNode(context, { gain: 0 });
    const engineFilter = new BiquadFilterNode(context, { type: 'lowpass', frequency: 400 });
    engineFilter.connect(engineGain).connect(master);
    const engine = config.audio.partials.map((_, i) => {
      const osc = new OscillatorNode(context, { type: i === 0 ? 'sawtooth' : 'triangle' });
      osc.connect(engineFilter);
      osc.start();
      return osc;
    });

    const random = mulberry32(3);
    const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = random() * 2 - 1;
    const loop = (): AudioBufferSourceNode => {
      const source = new AudioBufferSourceNode(context, { buffer: noise, loop: true });
      source.start();
      return source;
    };
    const windFilter = new BiquadFilterNode(context, { type: 'bandpass', frequency: 400, Q: 0.6 });
    const windGain = new GainNode(context, { gain: 0 });
    loop().connect(windFilter).connect(windGain).connect(master);
    const tyreGain = new GainNode(context, { gain: 0 });
    loop()
      .connect(new BiquadFilterNode(context, { type: 'bandpass', frequency: 1100, Q: 3 }))
      .connect(tyreGain)
      .connect(master);

    return {
      context, master, engine, engineFilter, engineGain, windFilter, windGain, tyreGain,
    };
  }
}
