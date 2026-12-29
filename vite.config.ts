import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  // ONNX Runtime builds its WASM URL from wasmPaths + a fixed filename. Give
  // the emitted WASM a stable name so PaddleOCR's worker can load it locally.
  build: {
    rollupOptions: {
      output: {
        assetFileNames(asset) {
          if (asset.name?.startsWith('ort-wasm-') && asset.name.endsWith('.wasm')) {
            return 'assets/ort-wasm-simd-threaded.jsep.wasm';
          }
          return 'assets/[name]-[hash][extname]';
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
