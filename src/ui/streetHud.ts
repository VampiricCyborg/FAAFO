import { config } from '../config';
import type { Street } from '../street/Street';

const s = config.street;

/** Money, street cred, humanity, the running contract, and the panel of whoever you pulled up to. */
export class StreetHud {
  private readonly root = add('div', 'street', document.body);
  private readonly standing = add('p', 'street-standing', this.root);
  private readonly job = add('p', 'street-job', this.root);
  private readonly panel = add('section', 'street-panel', document.body);
  private shownVersion = -1;
  private sinceDraw = 0;

  constructor(private readonly street: Street) {
    this.panel.hidden = true;
  }

  update(x: number, z: number, visible: boolean, dt: number): void {
    const { street } = this;
    if (this.root.hidden === visible) this.root.hidden = !visible;
    this.sinceDraw += dt;
    if (this.shownVersion === street.version && this.sinceDraw < 0.2) return;
    this.sinceDraw = 0;
    const { contract } = street;
    let goal: { x: number; z: number; name: string } | null = contract?.stops[street.stop] ?? null;
    if (!goal) {
      let nearest = Infinity;
      for (const spot of street.spots) {
        const d = Math.hypot(spot.x - x, spot.z - z);
        if (spot.kind === 'fixer' && d < nearest) [goal, nearest] = [spot, d];
      }
    }
    const metres = Math.hypot(goal!.x - x, goal!.z - z);
    const far = metres < 1000 ? `${Math.round(metres / 10) * 10} m` : `${(metres / 1000).toFixed(1)} km`;
    this.job.textContent = contract
      ? `${contract.title} · ${goal!.name} · ${far} · ${Math.max(0, Math.ceil(street.timeLeft))} s`
      : `Work: ${goal!.name}, fixer · ${far}`;
    this.job.classList.toggle('late', contract !== null && street.timeLeft < 10);
    if (this.shownVersion === street.version) return;

    this.shownVersion = street.version;
    const { runner } = street;
    this.standing.textContent = `€${runner.money} · ${street.rank} (${runner.cred}) · Humanity ${runner.humanity}%`;
    document.body.classList.toggle('uneasy', runner.humanity < s.uneasy);
    document.body.classList.toggle('hollow', runner.humanity < s.hollow);
    this.drawPanel();
  }

  private drawPanel(): void {
    const { street, panel } = this;
    const { near, runner } = street;
    panel.hidden = near === null;
    panel.replaceChildren();
    if (!near) return;
    add('h2', '', panel).textContent = near.name;
    if (near.kind === 'fixer') {
      const about = s.fixers.find((f) => f.name === near.name)!.about;
      const offer = street.offer(near);
      add('p', '', panel).textContent = about;
      add('h3', '', panel).textContent = offer.title;
      add('p', '', panel).textContent = offer.brief;
      const stops = offer.stops.length === 1 ? '1 stop' : `${offer.stops.length} stops`;
      const care = offer.fragile < Infinity ? ' · fragile, do not hit anything' : '';
      add('p', 'street-terms', panel).textContent = `€${offer.pay} · ${stops} · ${offer.seconds} seconds${care}`;
      button(panel, 'E', 'Take the contract', true, () => street.accept());
      return;
    }
    add('p', '', panel).textContent = s.doctors.find((d) => d.name === near.name)!.about;
    s.implants.forEach((implant, i) => {
      const owned = street.has(implant.name);
      const can = !owned && runner.money >= implant.price && runner.humanity > implant.humanity;
      const cost = owned ? 'fitted' : `€${implant.price}, −${implant.humanity}% humanity`;
      button(panel, String(i + 1), `${implant.name}: ${implant.does} (${cost})`, can, () => street.buy(i));
    });
    const therapy = s.implants.length;
    button(
      panel, String(therapy + 1), `Therapy: +${s.therapyGain}% humanity (€${s.therapyPrice})`,
      runner.money >= s.therapyPrice && runner.humanity < 100, () => street.buy(therapy),
    );
  }
}

function add<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, to: HTMLElement): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (name) made.id = name;
  to.append(made);
  return made;
}

function button(to: HTMLElement, key: string, label: string, enabled: boolean, press: () => void): void {
  const made = add('button', '', to);
  add('kbd', '', made).textContent = key;
  made.append(label);
  made.disabled = !enabled;
  made.addEventListener('click', () => {
    press();
    made.blur();
  });
}
