import { beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config';
import { Street } from '../src/street/Street';
import { onStreet, planCity } from '../src/world/cityLayout';
import { initHeightfield } from '../src/world/heightfield';
import { generateRoads } from '../src/world/roadNetwork';

const { seed } = config.world;
const s = config.street;
const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
});
initHeightfield(seed);
const roads = generateRoads(seed);
initHeightfield(seed, roads);
const said: string[] = [];
const open = (): Street => new Street(seed, roads, (text) => said.push(text));
const visit = (street: Street, kind: 'fixer' | 'doctor', which = 0): void => {
  const spot = street.spots.filter((p) => p.kind === kind)[which]!;
  street.update(spot.x, spot.z, 0, 0, 0.1);
};

beforeEach(() => storage.clear());

describe('street', () => {
  it('puts everyone on a street, clear of anything solid', () => {
    const { solids } = planCity(seed);
    for (const { x, z } of open().spots) {
      expect(onStreet(x, z)).toBe(true);
      for (const w of solids) {
        expect(Math.abs(w.x - x) > w.width / 2 + 2 || Math.abs(w.z - z) > w.depth / 2 + 2).toBe(true);
      }
    }
  });

  it('offers the same contract every time it is asked, with time for the distance', () => {
    const [a, b] = [open(), open()];
    for (let jobs = 0; jobs < 30; jobs++) {
      a.runner.jobs = b.runner.jobs = jobs;
      for (const fixer of a.spots.filter((p) => p.kind === 'fixer')) {
        const offer = a.offer(fixer);
        expect(b.offer(fixer)).toEqual(offer);
        let from = fixer;
        let metres = 0;
        for (const stop of offer.stops) {
          const leg = Math.hypot(stop.x - from.x, stop.z - from.z);
          expect(leg).toBeGreaterThanOrEqual(s.minTrip);
          metres += leg;
          from = stop;
        }
        expect(metres / offer.seconds).toBeLessThan(s.awayPace);
        expect(offer.pay).toBeGreaterThan(0);
      }
    }
  });

  it('pays for a finished contract and remembers it', () => {
    const street = open();
    visit(street, 'fixer');
    street.accept();
    const { pay, cred, stops } = street.contract!;
    for (const { x, z } of stops) street.update(x, z, 60, 0, 0.1);
    expect(street.contract).toBeNull();
    expect(street.runner).toMatchObject({ money: s.startMoney + pay, cred, jobs: 1 });
    expect(open().runner).toEqual(street.runner);
  });

  it('ends a contract that is late, broken or wrecked, without pay', () => {
    for (const ruin of [
      (street: Street) => street.update(0, 0, 60, 0, 9999),
      (street: Street) => {
        street.contract!.fragile = s.fragileImpact;
        street.update(0, 0, 60, s.fragileImpact + 1, 0.1);
      },
      (street: Street) => street.wrecked(),
    ]) {
      storage.clear();
      const street = open();
      street.runner.cred = 5;
      visit(street, 'fixer');
      street.accept();
      ruin(street);
      expect(street.contract).toBeNull();
      expect(street.runner.cred).toBe(4);
      expect(street.runner.money).toBeLessThanOrEqual(s.startMoney);
      expect(street.runner.money).toBeGreaterThanOrEqual(0);
    }
  });

  it('sells each implant once, for money and humanity', () => {
    const street = open();
    visit(street, 'doctor');
    expect(street.buy(0)).toBe(false); // too poor
    street.runner.money = 10000;
    expect(street.buy(0)).toBe(true);
    expect(street.buy(0)).toBe(false);
    expect(street.runner.humanity).toBe(100 - s.implants[0]!.humanity);
    for (let i = 1; i < s.implants.length; i++) expect(street.buy(i)).toBe(true);
    expect(street.runner.humanity).toBeGreaterThan(0);
    const before = street.runner.humanity;
    expect(street.buy(s.implants.length)).toBe(true);
    expect(street.runner.humanity).toBe(before + s.therapyGain);
    street.update(0, 0, 0, 0, 0.1);
    expect(street.buy(s.implants.length)).toBe(false); // nobody here
  });

  it('starts over from anything unreadable', () => {
    for (const bad of ['{oops', '[]', '{"money":-5}', '{"money":1,"cred":1,"humanity":1,"jobs":1}']) {
      storage.set('faafo.street', bad);
      expect(open().runner.money).toBe(s.startMoney);
    }
  });
});
