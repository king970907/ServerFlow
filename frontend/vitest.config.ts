import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  test: {
    include: ['tests/core/**/*.test.ts', 'tests/mock/**/*.test.ts'],
    // 測試一律用前端假資料，不受 .env.local 的 VITE_DATA_SOURCE 影響
    env: { VITE_DATA_SOURCE: 'mock' },
    passWithNoTests: true
  }
})
