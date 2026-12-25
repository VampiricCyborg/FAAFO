import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './Game';
import { loadCarModel } from './vehicle/carModel';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

await RAPIER.init();
const game = new Game(canvas);
await loadCarModel(game.vehicle);
game.start();

// For the console and automated drives.
(window as { game?: Game }).game = game;
