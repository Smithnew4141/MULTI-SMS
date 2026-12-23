import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
              { name: 'vendor-firebase', test: /node_modules[\\/](firebase|@firebase)[\\/]/ },
              { name: 'vendor-xlsx', test: /node_modules[\\/]xlsx/ },
              { name: 'vendor-charts', test: /node_modules[\\/]recharts/ },
              { name: 'vendor-zip', test: /node_modules[\\/]jszip/ },
              { name: 'vendor-qrcode', test: /node_modules[\\/]qrcode/ },
              { name: 'vendor-icons', test: /node_modules[\\/]lucide-react/ },
            ],
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio iframe runtime to avoid failed WebSocket rejections.
      hmr: process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true',
      watch: process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true' ? {} : null,
    },
  };
});
