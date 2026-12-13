import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The dev server is published through the environment's edge as
// https://viewer.<environment id>.home: TLS terminates at the edge and plain HTTP
// arrives on 5173. HMR has to go back out through the same edge.
const envId = process.env.KUBECODER_ENVIRONMENT_ID ?? 'pvginkel-3dhouse-114593';
const publicHost = `viewer.${envId}.home`;

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');
const modelDir = path.join(repoRoot, 'model');

export default defineConfig({
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: [publicHost, 'localhost', '127.0.0.1'],
    // scripts/screenshots.ts runs its own local server and needs no HMR.
    hmr: process.env.VIEWER_SCREENSHOTS ? false : { protocol: 'wss', host: publicHost, clientPort: 443 },
    // The house file lives outside the viewer, in ../model.
    fs: { allow: [repoRoot] },
  },
  plugins: [
    {
      // Watch ../model so that creating house.yaml (not only editing it) reaches HMR.
      name: 'watch-model-dir',
      configureServer(server) {
        server.watcher.add(modelDir);
      },
    },
  ],
});
