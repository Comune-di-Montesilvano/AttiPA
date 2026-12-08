import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Solo dev: /api passa dal server Vite al backend sulla rete Docker, come fa nginx in
// produzione. Il browser resta sulla stessa origine: niente CORS, nessuna porta del backend
// da esporre sull'host: unica porta ADMIN_PORT.
const backend = process.env.VITE_BACKEND_URL || 'http://backend:8080'

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        // Librerie in chunk separati: cambiano di rado e restano in cache tra un rilascio e l'altro.
        codeSplitting: {
          groups: [
            { name: 'mantine', test: /node_modules[\\/]@mantine/ },
            { name: 'react', test: /node_modules[\\/](react|react-dom|react-router|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 3000,
    host: '0.0.0.0',
    watch: {
      usePolling: true,
    },
    proxy: {
      '/api': {
        target: backend,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
})
