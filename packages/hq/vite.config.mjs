import { execFileSync } from 'node:child_process';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

function applicationRevision() {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (sha && /^[a-f0-9]{40}$/.test(sha)) return sha;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export default defineConfig({
  define: {
    'import.meta.env.VITE_APP_REVISION': JSON.stringify(applicationRevision()),
  },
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
