import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './Game';
import { loadTerrainTextures } from './render/materials';
import { loadScatterAssets } from './render/scatterAssets';
import { loadCarModel } from './vehicle/carModel';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing #game canvas');

await Promise.all([RAPIER.init(), loadScatterAssets(), loadTerrainTextures()]);
const game = new Game(canvas);
await loadCarModel(game.vehicle);
game.start();
document.querySelector('#loading')?.remove();

// For the console and automated drives.
(window as { game?: Game }).game = game;
