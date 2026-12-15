import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5178,
    strictPort: true,
    // When running `vite` standalone (without `netlify dev`), proxy the function
    // calls to a mocked endpoint or simply return 503s. The dev UX is to run
    // `netlify dev` so the functions are real; bare-vite is for the local-scan
    // preview which reads /latest-scan.json from public/.
  },
  build: {
    outDir: 'dist',
  },
});
