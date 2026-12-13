/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// Relative asset paths, so the build runs from any folder (GitHub Pages serves it under /<repo>/).
// Generating a Rugged world takes a second or two locally and several times that on CI.
export default defineConfig({ base: './', test: { hookTimeout: 60_000, testTimeout: 30_000, setupFiles: ['src/testSetup.ts'] } });
