import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [tailwindcss()],
  server:
    process.env.VITE_LOCAL_MONITOR === '1'
      ? {
          host: '127.0.0.1',
          proxy: {
            '^/shift-monitor/experiments(?:/|$)': {
              target: 'http://127.0.0.1:8080',
              changeOrigin: true,
              rewrite: (path) => path.replace(/^\/shift-monitor/, ''),
            },
          },
        }
      : undefined,
});
