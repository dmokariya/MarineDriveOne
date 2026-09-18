import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
      dedupe: ['react', 'react-dom'],
    },
    build: {
      rollupOptions: {
        output: {
          // Measured baseline: the entry chunk was ~1.36 MB and Firebase was
          // ~50% of it. Isolating the heavy vendor groups into separately
          // cacheable chunks keeps the app shell small and lets the browser
          // fetch/cache Firebase, React, and Motion independently.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return;
            if (id.includes('node_modules/firebase/') || id.includes('node_modules/@firebase/')) return 'firebase';
            if (id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) return 'react';
            if (id.includes('node_modules/motion/') || id.includes('node_modules/framer-motion/')) return 'motion';
            if (id.includes('node_modules/lucide-react/')) return 'lucide';
            return 'vendor';
          }
        }
      }
    },
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'lucide-react',
        'motion',
        'motion/react',
      ],
    },
    server: {
      // HMR is disabled in preview environment via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
