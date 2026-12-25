import { config } from '../config';

/** Live editor for every number in config.vehicle, toggled with F4. */
export function createTuningPanel(onChange: () => void): void {
  const values = config.vehicle as unknown as Record<string, number>;
  const panel = document.createElement('div');
  panel.id = 'tuning';
  panel.hidden = true;

  for (const key of Object.keys(values)) {
    if (typeof values[key] !== 'number') continue;
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'number';
    input.step = 'any';
    input.value = String(values[key]);
    input.addEventListener('input', () => {
      if (!Number.isFinite(input.valueAsNumber)) return;
      values[key] = input.valueAsNumber;
      onChange();
    });
    label.append(key, input);
    panel.append(label);
  }

  const copy = document.createElement('button');
  copy.textContent = 'Copy values';
  copy.addEventListener('click', () => {
    void navigator.clipboard.writeText(JSON.stringify(values, null, 2));
  });
  panel.append(copy);

  // Typing a number must not also drive the car.
  panel.addEventListener('keydown', (e) => {
    if (e.code !== 'F4') e.stopPropagation();
  });
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'F4') return;
    e.preventDefault();
    panel.hidden = !panel.hidden;
  });
  document.body.append(panel);
}
