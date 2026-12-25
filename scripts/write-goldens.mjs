// Records the golden heights for the current TERRAIN_VERSION. Never overwrites a
// version that is already recorded: changed terrain needs a new version.
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({ logLevel: 'error', server: { middlewareMode: true, ws: false } });
try {
  const { TERRAIN_VERSION } = await server.ssrLoadModule('/src/config.ts');
  const { goldenFile, goldenHeights } = await server.ssrLoadModule('/tests/goldens/heights.ts');
  const file = goldenFile(TERRAIN_VERSION);
  if (existsSync(file)) {
    console.error(`${file} already exists. If the terrain changed, increment TERRAIN_VERSION in src/config.ts first.`);
    process.exitCode = 1;
  } else {
    writeFileSync(file, `${JSON.stringify(goldenHeights(), null, 2)}\n`, { flag: 'wx' });
    console.log(`Wrote ${file}`);
  }
} finally {
  await server.close();
}
