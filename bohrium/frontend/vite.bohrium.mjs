import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
const here = path => fileURLToPath(new URL(path, import.meta.url))
export default defineConfig({
  plugins: [react()],
  publicDir: false,
  base: './',
  resolve: { alias: [
    { find: '@/api/client', replacement: here('./src/bohrium/client.ts') },
    { find: '@', replacement: here('./src') },
  ] },
  build: { emptyOutDir: false, rolldownOptions: {
    input: here('./src/bohrium/panel.tsx'),
    external: ['./app.js'],
    output: { entryFileNames: 'workbench.js', assetFileNames: 'workbench.[ext]' },
  } },
})
