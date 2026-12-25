import { config } from '../config';
import type { RoadData } from '../world/Roads';
import type { Spot } from '../street/Street';
import type { MapTiles, Tile } from './mapTiles';
import { CSS } from './minimap';

export interface MapCar {
  x: number;
  z: number;
  heading: number;
}

/** Full-screen map: drag to pan, wheel to zoom, north up. Draws only when something changed. */
export class WorldMap {
  private readonly root = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly hint = document.createElement('p');
  private readonly travelButton = document.createElement('button');
  private readonly g: CanvasRenderingContext2D;
  private readonly roads = new Path2D();
  /** Places worth marking, with their names. */
  spots: readonly Spot[] = [];
  private queued = false;
  private centreX = 0;
  private centreZ = 0;
  private metresPerPixel = config.worldMap.startScale;
  private car: MapCar = { x: 0, z: 0, heading: 0 };
  private creative = false;
  private dragged = 0;

  constructor(
    roadData: RoadData,
    private readonly tiles: MapTiles,
    private readonly onTravel: (x: number, z: number) => void,
    private readonly onCreative: (on: boolean) => void,
  ) {
    this.root.id = 'world-map';
    this.root.hidden = true;
    this.g = this.canvas.getContext('2d')!;
    const bar = document.createElement('div');
    const find = document.createElement('button');
    find.textContent = 'Find my car';
    find.addEventListener('click', () => this.centreOnCar());
    const close = document.createElement('button');
    close.textContent = 'Close map';
    close.addEventListener('click', () => this.close());
    this.travelButton.addEventListener('click', () => {
      this.onCreative(!this.creative);
      this.setCreative(!this.creative);
    });
    bar.append(this.hint, this.travelButton, find, close);
    this.root.append(this.canvas, bar);
    document.body.append(this.root);

    for (const line of roadData.polylines) {
      this.roads.moveTo(line[0]!, line[2]!);
      for (let i = 3; i < line.length; i += 3) this.roads.lineTo(line[i]!, line[i + 2]!);
    }

    tiles.onArrive = () => this.redraw();

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      this.dragged = 0;
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.buttons === 0) return;
      this.dragged += Math.abs(e.movementX) + Math.abs(e.movementY);
      this.centreX -= e.movementX * this.metresPerPixel;
      this.centreZ -= e.movementY * this.metresPerPixel;
      this.redraw();
    });
    this.canvas.addEventListener('click', (e) => {
      if (this.dragged > config.worldMap.clickSlack) return;
      if (!this.creative) {
        this.hint.textContent = 'To travel there, turn on creative mode first.';
        this.travelButton.focus();
        return;
      }
      const x = this.centreX + (e.clientX - innerWidth / 2) * this.metresPerPixel;
      const z = this.centreZ + (e.clientY - innerHeight / 2) * this.metresPerPixel;
      this.close();
      this.onTravel(x, z);
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const { minScale, maxScale, zoomSpeed } = config.worldMap;
        const before = this.metresPerPixel;
        const wanted = before * Math.exp(e.deltaY * zoomSpeed);
        this.metresPerPixel = Math.max(minScale, Math.min(maxScale, wanted));
        // Keep the place under the pointer where it is.
        this.centreX += (e.clientX - innerWidth / 2) * (before - this.metresPerPixel);
        this.centreZ += (e.clientY - innerHeight / 2) * (before - this.metresPerPixel);
        this.redraw();
      },
      { passive: false },
    );
    window.addEventListener('resize', () => this.redraw());
    // First in line, so Escape closes the map and does not also open the pause menu.
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.isOpen || e.repeat || (e.code !== 'Escape' && e.code !== 'KeyM')) return;
        e.stopImmediatePropagation();
        this.close();
      },
      { capture: true },
    );
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(car: MapCar, creative: boolean): void {
    this.car = car;
    this.setCreative(creative);
    this.root.hidden = false;
    this.tiles.startWorkers(config.worldMap.maxWorkers);
    this.centreOnCar();
  }

  private setCreative(on: boolean): void {
    this.creative = on;
    this.canvas.style.cursor = on ? 'crosshair' : '';
    this.travelButton.textContent = on ? 'Turn off creative mode' : 'Turn on creative mode';
    this.hint.textContent = on
      ? 'Click anywhere to travel there. Drag to move, scroll to zoom.'
      : 'Drag to move, scroll to zoom. Creative mode lets you travel by clicking.';
  }

  close(): void {
    this.root.hidden = true;
    // The game wants the keyboard back.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  private centreOnCar(): void {
    this.centreX = this.car.x;
    this.centreZ = this.car.z;
    this.redraw();
  }

  private redraw(): void {
    if (this.queued || !this.isOpen) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      if (this.isOpen) this.draw();
    });
  }

  private draw(): void {
    const { minLevel, maxLevel } = config.worldMap;
    const { g, canvas } = this;
    const ratio = Math.min(2, devicePixelRatio);
    const width = Math.round(innerWidth * ratio);
    const height = Math.round(innerHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const scale = ratio / this.metresPerPixel; // canvas pixels per metre
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#26352c';
    g.fillRect(0, 0, width, height);

    const wanted = Math.round(Math.log2(this.metresPerPixel));
    const level = Math.max(minLevel, Math.min(maxLevel, wanted));
    const left = this.centreX - width / 2 / scale;
    const top = this.centreZ - height / 2 / scale;
    // Coarse to fine, the wanted level last: the others stand in until its tiles arrive.
    for (let l = maxLevel; l >= minLevel - 1; l--) {
      const shown = l < minLevel ? level : l;
      if (l === level) continue;
      for (const tile of this.tiles.tiles.values()) {
        if (tile.level === shown) this.drawTile(tile, left, top, scale, width, height);
      }
    }
    // A rough view of everything comes first, and is quick.
    const right = left + width / scale;
    const bottom = top + height / scale;
    this.tiles.request(Math.min(maxLevel, level + 2), left, top, right, bottom);
    this.tiles.request(level, left, top, right, bottom);

    g.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    const roadWidth = Math.max(8, 3 * this.metresPerPixel);
    g.strokeStyle = '#2b2b2ecc';
    g.lineWidth = roadWidth * 1.7;
    g.stroke(this.roads);
    g.strokeStyle = '#ffe9b0';
    g.lineWidth = roadWidth;
    g.stroke(this.roads);

    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.font = '600 13px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.lineWidth = 3;
    g.lineJoin = 'round';
    g.strokeStyle = '#101318';
    for (const spot of this.spots) {
      const u = (spot.x - left) / this.metresPerPixel;
      const v = (spot.z - top) / this.metresPerPixel;
      g.fillStyle = CSS[spot.kind];
      g.beginPath();
      g.arc(u, v, 6, 0, Math.PI * 2);
      g.stroke();
      g.fill();
      if (this.metresPerPixel > 4.5) continue; // names would lie on top of each other
      g.strokeText(spot.name, u + 11, v);
      g.fillStyle = '#ffffff';
      g.fillText(spot.name, u + 11, v);
    }

    const { x, z, heading } = this.car;
    g.setTransform(ratio, 0, 0, ratio, (x - left) * scale, (z - top) * scale);
    g.rotate(Math.PI - heading);
    g.beginPath();
    g.moveTo(0, -15);
    g.lineTo(10, 12);
    g.lineTo(0, 6);
    g.lineTo(-10, 12);
    g.closePath();
    g.fillStyle = '#ff5a3c';
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = '#ffffff';
    g.stroke();
  }

  private drawTile(
    tile: Tile, left: number, top: number, scale: number, width: number, height: number,
  ): void {
    const { level, tx, tz } = tile;
    const span = config.worldMap.tilePixels * 2 ** level;
    // Whole pixels, or hairline gaps show between tiles.
    const x0 = Math.round((tx * span - left) * scale);
    const y0 = Math.round((tz * span - top) * scale);
    const x1 = Math.round(((tx + 1) * span - left) * scale);
    const y1 = Math.round(((tz + 1) * span - top) * scale);
    if (x1 <= 0 || y1 <= 0 || x0 >= width || y0 >= height) return;
    tile.used = performance.now();
    this.g.drawImage(tile.image, x0, y0, x1 - x0, y1 - y0);
  }
}
