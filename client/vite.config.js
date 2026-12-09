import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    fs: { allow: ['..'] },
    proxy: { '/api': 'http://localhost:5080' },
  },
})
