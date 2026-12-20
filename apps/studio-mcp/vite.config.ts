import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(__dirname, 'src/ui'),
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: path.resolve(__dirname, 'dist/ui'),
    emptyOutDir: true,
    target: 'esnext',
    // Evita o IPC de arquivo temporário (>1MB) do esbuild.transform no Windows durante vite:esbuild-transpile
    minify: false,
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
  },
});
