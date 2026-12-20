import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      three: path.resolve(__dirname, '../../node_modules/three/src/Three.js'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/node_modules/three/src/renderers/shaders/')) return 'three-shaders';
          if (norm.includes('/node_modules/three/src/renderers/')) return 'three-renderers';
          if (
            norm.includes('/node_modules/three/src/math/') ||
            norm.includes('/node_modules/three/src/core/') ||
            norm.includes('/node_modules/three/src/geometries/')
          ) {
            return 'three-core';
          }
          if (norm.includes('/node_modules/three/')) return 'three-extras';
          if (norm.includes('/node_modules/react')) return 'vendor';
          return undefined;
        },
      },
    },
  },
});
