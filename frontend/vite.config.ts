import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import ui from '@nuxt/ui/vite'

export default defineConfig({
  // 單頁儀表板，不使用 vue-router
  plugins: [vue(), ui({ router: false, colorMode: false })],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  // 後端（FastAPI）預設在 8000 port；前端一律打同源的 /api，由 dev server 轉發，避免 CORS
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8000'
    }
  }
})
