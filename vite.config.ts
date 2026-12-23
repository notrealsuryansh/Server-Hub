import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import { readFile } from 'node:fs/promises';
import { resolveReleaseVersion } from './scripts/release-version.mjs';

export default defineConfig(async () => {
  const packageJson = JSON.parse(await readFile(path.resolve(__dirname, 'package.json'), 'utf8'));
  // The resolver is JavaScript so its structural options are broader than TypeScript infers.
  // @ts-expect-error packageJson is an intentional resolver input.
  const appVersion = await resolveReleaseVersion({ packageJson });
  return {
    base: './',
    define: { __APP_VERSION__: JSON.stringify(appVersion) },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    esbuild: {
      drop: ['debugger' as const],
      pure: ['console.log', 'console.debug'],
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
