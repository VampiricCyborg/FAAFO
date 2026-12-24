import { config } from '../config';
import type { RoadData } from '../world/Roads';

/** Roads around the player, turned so the car always points up. */
export class Minimap {
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly roads = new Path2D();
  private readonly pixelRatio = Math.min(2, window.devicePixelRatio);

  constructor(roads: RoadData) {
    const { size } = config.minimap;
    this.canvas.id = 'minimap';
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
  }

  /** `heading` is the yaw of the car: 0 faces +z. North is -z. */
  update(x: number, z: number, heading: number): void {
    const { size, range } = config.minimap;
    const { g } = this;
    const scale = ((size / 2) * this.pixelRatio) / range;
    const middle = (size / 2) * this.pixelRatio;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.translate(middle, middle);
    g.rotate(heading + Math.PI);
    g.scale(scale, scale);
    g.translate(-x, -z);
    g.lineJoin = 'round';
    g.strokeStyle = '#00000080';
    g.lineWidth = 7 / (scale / this.pixelRatio);
    g.stroke(this.roads);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 3.5 / (scale / this.pixelRatio);
    g.stroke(this.roads);

    g.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, middle, middle);
    g.fillStyle = '#ff5a3c';
    g.beginPath();
    g.moveTo(0, -9);
    g.lineTo(6, 7);
    g.lineTo(0, 3);
    g.lineTo(-6, 7);
    g.fill();

    const north = heading + Math.PI;
    const edge = size / 2 - 11;
    g.fillStyle = '#ffffff';
    g.font = '600 12px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', Math.sin(north) * edge, -Math.cos(north) * edge);
  }
}
