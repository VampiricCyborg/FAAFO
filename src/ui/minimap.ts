import { config } from '../config';
import type { RoadData } from '../world/Roads';
import { SPOT_COLOURS } from '../street/Beacons';
import type { Spot } from '../street/Street';
import type { MapTiles, Tile } from './mapTiles';

const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;
export const CSS = { fixer: css(SPOT_COLOURS.fixer), doctor: css(SPOT_COLOURS.doctor), stop: css(SPOT_COLOURS.stop) };

/**
 * Terrain and roads around the player, turned so the car always points up.
 * Drag to look around, wheel to zoom; it drifts back to the car by itself.
 */
export class Minimap {
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly roads = new Path2D();
  private readonly pixelRatio = Math.min(2, window.devicePixelRatio);
  /** Places worth marking. */
  spots: readonly Spot[] = [];
  private range = config.minimap.range;
  // How far the view has been dragged from the car, in metres of the world.
  private awayX = 0;
  private awayZ = 0;
  private heading = 0;
  private held = false;
  private sinceDrag = 0;
  // Tiles in view, looked up again only when the view has moved on or new ones came.
  private shown: Tile[] = [];
  private shownLevel = NaN;
  private shownX = NaN;
  private shownZ = NaN;
  private shownVersion = -1;
  private shownRange = 0;

  constructor(
    roads: RoadData,
    private readonly tiles: MapTiles,
  ) {
    const { size } = config.minimap;
    this.canvas.id = 'minimap';
    this.canvas.title = 'Drag to look around, scroll to zoom';
    this.canvas.width = size * this.pixelRatio;
    this.canvas.height = size * this.pixelRatio;
    this.canvas.style.width = `${size}px`;
    this.canvas.style.height = `${size}px`;
    this.g = this.canvas.getContext('2d')!;
    document.body.append(this.canvas);
    // Built once; the browser clips it to the canvas when drawing.
    for (const line of roads.polylines) {
      this.roads.moveTo(line[0]!, line[2]!);
      for (let i = 3; i < line.length; i += 3) this.roads.lineTo(line[i]!, line[i + 2]!);
    }
    tiles.startWorkers(1);

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      this.held = true;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.held) return;
      const metres = this.range / (size / 2);
      const turn = this.heading + Math.PI;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      this.awayX -= (e.movementX * c + e.movementY * s) * metres;
      this.awayZ -= (e.movementY * c - e.movementX * s) * metres;
    });
    const release = (): void => {
      this.held = false;
      this.sinceDrag = 0;
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const { minRange, maxRange } = config.minimap;
        const wanted = this.range * Math.exp(e.deltaY * config.worldMap.zoomSpeed);
        this.range = Math.max(minRange, Math.min(maxRange, wanted));
        this.sinceDrag = 0;
      },
      { passive: false },
    );
  }

  /** `heading` is the yaw of the car: 0 faces +z. North is -z. */
  update(carX: number, carZ: number, heading: number, dt: number): void {
    const { size, holdSeconds, returnSeconds } = config.minimap;
    const { g } = this;
    // The map stays still under the pointer, whatever the car does.
    if (!this.held) this.heading = heading;
    this.sinceDrag += dt;
    if (!this.held && this.sinceDrag > holdSeconds) {
      const keep = Math.exp(-dt / returnSeconds);
      this.awayX *= keep;
      this.awayZ *= keep;
    }
    const x = carX + this.awayX;
    const z = carZ + this.awayZ;
    const turn = this.heading + Math.PI;
    const scale = ((size / 2) * this.pixelRatio) / this.range;
    const middle = (size / 2) * this.pixelRatio;
    this.findTiles(x, z, scale);

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.translate(middle, middle);
    g.rotate(turn);
    g.scale(scale, scale);
    g.translate(-x, -z);
    const overlap = 0.6 / scale; // or hairline gaps show between tiles
    for (const { level, tx, tz, image } of this.shown) {
      const span = config.worldMap.tilePixels * 2 ** level;
      g.drawImage(image, tx * span, tz * span, span + overlap, span + overlap);
    }
    g.lineJoin = 'round';
    g.strokeStyle = '#000000a0';
    g.lineWidth = 7 / (scale / this.pixelRatio);
    g.stroke(this.roads);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 3.5 / (scale / this.pixelRatio);
    g.stroke(this.roads);

    g.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, middle, middle);
    g.strokeStyle = '#101318';
    g.lineWidth = 1.5;
    for (const spot of this.spots) {
      const [dx, dz] = [spot.x - x, spot.z - z];
      const cos = Math.cos(turn) / (this.range / (size / 2));
      const sin = Math.sin(turn) / (this.range / (size / 2));
      const u = dx * cos - dz * sin;
      const v = dx * sin + dz * cos;
      const out = Math.hypot(u, v) / (size / 2 - 9);
      if (out > 1 && spot.kind === 'doctor') continue;
      const pull = Math.max(1, out); // the others wait at the rim
      g.fillStyle = CSS[spot.kind];
      g.beginPath();
      g.arc(u / pull, v / pull, spot.kind === 'stop' ? 6 : 4.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }

    // The car, kept at the rim while it is out of view.
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    let carU = -(this.awayX * c - this.awayZ * s) * scale;
    let carV = -(this.awayX * s + this.awayZ * c) * scale;
    const most = Math.min(1, ((size / 2 - 12) * this.pixelRatio) / Math.hypot(carU, carV));
    carU *= most;
    carV *= most;
    g.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, middle + carU, middle + carV);
    g.rotate(this.heading - heading);
    g.fillStyle = '#ff5a3c';
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, -9);
    g.lineTo(6, 7);
    g.lineTo(0, 3);
    g.lineTo(-6, 7);
    g.closePath();
    g.fill();
    g.stroke();

    const edge = size / 2 - 11;
    g.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, middle, middle);
    g.fillStyle = '#ffffff';
    g.strokeStyle = '#000000a0';
    g.lineWidth = 3;
    g.font = '600 12px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.strokeText('N', Math.sin(turn) * edge, -Math.cos(turn) * edge);
    g.fillText('N', Math.sin(turn) * edge, -Math.cos(turn) * edge);
  }

  private findTiles(x: number, z: number, scale: number): void {
    const { minLevel, maxLevel, tilePixels } = config.worldMap;
    const level = Math.max(minLevel, Math.min(maxLevel, Math.round(-Math.log2(scale))));
    const step = tilePixels * 2 ** level * 0.25;
    if (
      level === this.shownLevel && this.range === this.shownRange && this.tiles.version === this.shownVersion &&
      Math.abs(x - this.shownX) < step && Math.abs(z - this.shownZ) < step
    ) return;
    this.shownLevel = level;
    this.shownRange = this.range;
    this.shownVersion = this.tiles.version;
    this.shownX = x;
    this.shownZ = z;

    // Far enough around to last until the next look-up.
    const reach = this.range + step * 1.5;
    this.tiles.request(level, x - reach, z - reach, x + reach, z + reach);
    this.shown = [...this.tiles.tiles.values()].filter((tile) => {
      const span = tilePixels * 2 ** tile.level;
      return (
        tile.tx * span < x + reach && (tile.tx + 1) * span > x - reach &&
        tile.tz * span < z + reach && (tile.tz + 1) * span > z - reach
      );
    });
    // The right level last: others stand in until its tiles arrive.
    const order = (tile: Tile): number => (tile.level === level ? -1 : tile.level);
    this.shown.sort((a, b) => order(b) - order(a));
    const now = performance.now();
    for (const tile of this.shown) tile.used = now;
  }
}
