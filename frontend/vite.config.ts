import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Proxy API, admin, media, and static routes to Django (:8000) so the SPA stays
// same-origin in development and session cookies + CSRF work without CORS.
const backend = process.env.BACKEND_URL ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': backend,
      '/admin': backend,
      '/media': backend,
      '/static': backend,
    },
  },
})
