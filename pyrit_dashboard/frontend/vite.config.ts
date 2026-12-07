import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  build: { rollupOptions: { input: ['index.html', 'research.html'] } },
  server: {
    proxy: {
      '/api/console': 'http://127.0.0.1:8001',
      '^/(health|research|result|session|diff|evaluate|run-evaluation|stats|auth|usage|docs|openapi\\.json)(/|[?]|$)': 'http://127.0.0.1:8000',
    },
  },
})
