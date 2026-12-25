import { config } from '../config';
import { hashCoords, mulberry32 } from '../core/rng';
import type { RoadData } from '../world/Roads';
import { CITY_HALF, cityWeight } from '../world/cityLayout';

// Life in Kessler Null: fixers who hand out contracts, doctors who fit implants,
// and what both cost. Rules only; StreetHud and Beacons show them.

const s = config.street;
const STORAGE_KEY = 'faafo.street';

export interface Spot {
  kind: 'fixer' | 'doctor' | 'stop';
  x: number;
  z: number;
  name: string;
}

export interface Contract {
  fixer: string;
  title: string;
  brief: string;
  stops: Spot[];
  seconds: number;
  pay: number;
  cred: number;
  /** The cargo is lost on a knock harder than this, in m/s. Infinity when it can take anything. */
  fragile: number;
}

/** What is kept between visits. */
export interface Runner {
  money: number;
  cred: number;
  humanity: number; // 0..100
  implants: string[]; // names in config.street.implants
  jobs: number; // contracts ended, one way or the other
}

export class Street {
  readonly runner: Runner = loadRunner();
  /** Fixers and doctors, always in the same places. */
  readonly spots: Spot[] = [
    ...s.fixers.map((f): Spot => ({ kind: 'fixer', name: f.name, ...address(f.at) })),
    ...s.doctors.map((d): Spot => ({ kind: 'doctor', name: d.name, ...address(d.at) })),
  ];
  contract: Contract | null = null;
  /** The next of the contract's stops. */
  stop = 0;
  timeLeft = 0;
  /** The fixer or doctor the car has pulled up to. */
  near: Spot | null = null;
  /** Goes up whenever something worth redrawing changes. */
  version = 0;
  private sinceThought = 0;
  private readonly turning: number; // where on the loop the road to the city begins

  constructor(
    private readonly seed: number,
    private readonly roads: RoadData,
    private readonly tell: (text: string) => void,
  ) {
    const highway = roads.polylines.at(-1)!;
    this.turning = nearestIndex(roads.polylines[0]!, highway.at(-3)!, highway.at(-1)!);
  }

  has(implant: string): boolean {
    return this.runner.implants.includes(implant);
  }

  get rank(): string {
    let name = s.ranks[0]!.name;
    for (const rank of s.ranks) if (this.runner.cred >= rank.cred) name = rank.name;
    return name;
  }

  /** Once per physics step or slower. `impact` is the hardest knock since the last call. */
  update(x: number, z: number, speedKmh: number, impact: number, dt: number): void {
    const before = this.near;
    this.near = null;
    if (!this.contract && speedKmh < s.talkKmh) {
      for (const spot of this.spots) {
        if (Math.hypot(spot.x - x, spot.z - z) < s.reach) this.near = spot;
      }
    }
    if (this.near !== before) this.version++;

    this.sinceThought += dt;
    const { humanity } = this.runner;
    if (humanity < s.uneasy && this.sinceThought > s.thoughtSeconds * (0.3 + humanity / 100)) {
      this.sinceThought = 0;
      this.tell(s.thoughts[hashCoords(this.seed, this.version, this.runner.jobs) % s.thoughts.length]!);
      this.version++;
    }

    const { contract } = this;
    if (!contract) return;
    this.timeLeft -= dt;
    if (impact > contract.fragile) return this.fail('You broke it. They will find someone who does not.');
    if (this.timeLeft <= 0) return this.fail('Too slow. Your name just got cheaper.');
    const target = contract.stops[this.stop]!;
    if (Math.hypot(target.x - x, target.z - z) > s.reach) return;
    this.stop++;
    this.version++;
    if (this.stop < contract.stops.length) {
      this.tell(`${target.name}: done. ${contract.stops.length - this.stop} to go.`);
      return;
    }
    this.runner.money += contract.pay;
    this.runner.cred += contract.cred;
    this.tell(`${contract.fixer} pays €${contract.pay}. ${s.praise[this.runner.jobs % s.praise.length]!}`);
    this.end();
  }

  /** What a fixer has on the table. The same until a contract has ended. */
  offer(fixer: Spot): Contract {
    const index = s.fixers.findIndex((f) => f.name === fixer.name);
    const f = s.fixers[index]!;
    const random = mulberry32(hashCoords(hashCoords(this.seed, 500, 0), index, this.runner.jobs));
    const job = f.jobs[Math.floor(random() * f.jobs.length)]!;
    const stops: Spot[] = [];
    let from: { x: number; z: number } = fixer;
    let metres = 0;
    for (const name of job.stops) {
      let to = from;
      // Far enough away to be worth the trip.
      for (let tries = 0; tries < 40 && Math.hypot(to.x - from.x, to.z - from.z) < s.minTrip; tries++) {
        to = job.away
          ? this.roadside((random() - 0.5) * 2 * s.awayReach)
          : address([Math.floor(random() * (config.city.blocks + 1)), Math.floor(random() * config.city.blocks)]);
      }
      metres += this.roadMetres(from, to);
      stops.push({ kind: 'stop', name, ...to });
      from = to;
    }
    const better = 1 + Math.min(1.5, this.runner.cred * s.payPerCred);
    const slack = this.has('SLOW CLOCK') ? s.slowClock : 1;
    return {
      fixer: f.name,
      title: job.title,
      brief: job.brief,
      stops,
      seconds: Math.round((s.startSeconds + metres / (job.away ? s.awayPace : s.cityPace)) * slack),
      pay: Math.round(((job.pay + metres * s.payPerMetre) * better) / 10) * 10,
      cred: job.cred,
      fragile: job.fragile ? s.fragileImpact : Infinity,
    };
  }

  accept(): void {
    if (this.contract || this.near?.kind !== 'fixer') return;
    this.contract = this.offer(this.near);
    this.stop = 0;
    this.timeLeft = this.contract.seconds;
    this.near = null;
    this.version++;
  }

  /** Buys an implant, or for the last item, some humanity back. Returns whether anything was bought. */
  buy(item: number): boolean {
    if (this.near?.kind !== 'doctor') return false;
    const { runner } = this;
    const implant = s.implants[item];
    if (implant) {
      if (this.has(implant.name) || runner.money < implant.price || runner.humanity <= implant.humanity) return false;
      runner.money -= implant.price;
      runner.humanity -= implant.humanity;
      runner.implants.push(implant.name);
      this.tell(implant.after);
    } else if (item === s.implants.length) {
      if (runner.money < s.therapyPrice || runner.humanity >= 100) return false;
      runner.money -= s.therapyPrice;
      runner.humanity = Math.min(100, runner.humanity + s.therapyGain);
      this.tell('An hour of someone listening. You almost remember your own voice.');
    } else return false;
    this.changed();
    return true;
  }

  /** After a crash: the contract is gone, and so is the money for the repairs. */
  wrecked(): void {
    const bill = Math.min(this.runner.money, s.wreckBill);
    this.runner.money -= bill;
    if (this.contract) this.fail(`Scraped off the road. Repairs: €${bill}.`);
    else this.changed();
  }

  /** Cheating a contract, for example by jumping across the map. */
  abandon(): void {
    if (this.contract) this.fail('Contract void: you were not supposed to do that.');
  }

  private fail(why: string): void {
    this.runner.cred = Math.max(0, this.runner.cred - 1);
    this.tell(why);
    this.end();
  }

  private end(): void {
    this.contract = null;
    this.runner.jobs++;
    this.changed();
  }

  private changed(): void {
    this.version++;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.runner));
    } catch {
      // Storage is blocked: it lasts until the page closes.
    }
  }

  /** A place on the loop road, this many metres past the turning to the city. */
  private roadside(metres: number): { x: number; z: number } {
    const loop = this.roads.polylines[0]!;
    const n = loop.length / 3 - 1; // the last point repeats the first
    const i = (((this.turning + Math.round(metres / config.roads.pointSpacing)) % n) + n) % n;
    return { x: loop[i * 3]!, z: loop[i * 3 + 2]! };
  }

  /** How far it is to drive: along the streets, out through the gate and round the loop. */
  private roadMetres(a: { x: number; z: number }, b: { x: number; z: number }): number {
    const inA = cityWeight(a.x, a.z) === 1;
    const inB = cityWeight(b.x, b.z) === 1;
    const highway = this.roads.polylines.at(-1)!;
    const gate = { x: highway[0]!, z: highway[2]! };
    const streets = (p: { x: number; z: number }, q: { x: number; z: number }): number =>
      Math.abs(p.x - q.x) + Math.abs(p.z - q.z);
    if (inA && inB) return streets(a, b);
    const { pointSpacing } = config.roads;
    const out = (highway.length / 3) * pointSpacing;
    const loop = this.roads.polylines[0]!;
    const n = loop.length / 3 - 1;
    const i = inA ? this.turning : nearestIndex(loop, a.x, a.z);
    const j = inB ? this.turning : nearestIndex(loop, b.x, b.z);
    const round = Math.min(Math.abs(i - j), n - Math.abs(i - j)) * pointSpacing;
    return round + (inA ? streets(a, gate) + out : 0) + (inB ? streets(b, gate) + out : 0);
  }
}

function nearestIndex(line: Float32Array, x: number, z: number): number {
  let index = 0;
  let best = Infinity;
  for (let i = 0; i < line.length; i += 3) {
    const d = Math.hypot(line[i]! - x, line[i + 2]! - z);
    if (d < best) [best, index] = [d, i / 3];
  }
  return index;
}

/** Half way along a block: `line` counts streets from the west, `row` blocks from the north. */
function address([line, row]: readonly number[]): { x: number; z: number } {
  const { x, z, pitch } = config.city;
  return { x: x - CITY_HALF + line! * pitch, z: z - CITY_HALF + (row! + 0.5) * pitch };
}

function loadRunner(): Runner {
  const fresh: Runner = { money: s.startMoney, cred: 0, humanity: 100, implants: [], jobs: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Runner> | null;
    if (!saved) return fresh;
    for (const key of ['money', 'cred', 'humanity', 'jobs'] as const) {
      if (typeof saved[key] !== 'number' || !(saved[key] >= 0)) return fresh;
    }
    if (!Array.isArray(saved.implants)) return fresh;
    const known = s.implants.map((i) => i.name).filter((name) => saved.implants!.includes(name));
    return { money: saved.money!, cred: saved.cred!, humanity: Math.min(100, saved.humanity!), implants: known, jobs: saved.jobs! };
  } catch {
    return fresh;
  }
}
