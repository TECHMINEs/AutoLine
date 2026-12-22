import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Local development runs at / against the real API. Builds target the GitHub Pages demo at /AutoLine/;
// set BASE_URL=/ to build for a server that hosts the app at its root.
export default defineConfig(({ command, isPreview }) => ({
  base: process.env.BASE_URL || (command === 'serve' && !isPreview ? '/' : '/AutoLine/'),
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        // Libraries change less often than the app, so they get their own cached files.
        // They are still static imports: lazy chunks failed to load in Safari.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@remix-run)\//.test(id)) return 'react';
          if (/node_modules\/(recharts|recharts-scale|react-smooth|d3-[a-z-]+|victory-vendor|decimal\.js-light|lodash|es-toolkit|immer|@reduxjs|react-redux|redux|reselect)\//.test(id)) return 'charts';
          return 'vendor';
        },
      },
    },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: process.env.AUTOLINE_API_URL || 'http://localhost:8080',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, '')
      }
    }
  }
}))
