import { defineConfig } from 'vite';

// Relative paths, so the build works from any folder, such as a GitHub Pages project site.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 4000 } });
