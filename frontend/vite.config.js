import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': process.env.NEST_MES_API_URL || 'http://127.0.0.1:18002',
    },
  },
});
