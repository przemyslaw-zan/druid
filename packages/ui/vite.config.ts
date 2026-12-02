import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // `pnpm dev` opens the UI in the default browser once, as Druid.exe does; restarts of
    // the API server after a change to the code don't.
    open: true,
    // The API runs separately during development (packages/server, port 4000).
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true },
    },
  },
});
