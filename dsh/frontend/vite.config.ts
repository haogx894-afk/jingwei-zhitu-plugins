import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { defineConfig } from 'vite'

// 前端与后端通过 dev proxy 保持同源，httpOnly Cookie 与 SSE 因此无需任何跨源配置。
export default defineConfig({
  plugins: [react(), tailwindcss(), {
    name: 'jwzt-documentation',
    configureServer(server) {
      // Vite's SPA fallback otherwise turns /manual/zh/ into the login page.
      const root = fileURLToPath(new URL('./public/manual/', import.meta.url))
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url || '/', 'http://localhost')
        if (url.pathname !== '/manual' && !url.pathname.startsWith('/manual/')) return next()
        if (!url.pathname.endsWith('/') && !url.pathname.split('/').at(-1)?.includes('.')) {
          res.writeHead(302, { Location: url.pathname + '/' + url.search })
          return res.end()
        }
        if (url.pathname.endsWith('/')) url.pathname += 'index.html'
        let pathname: string
        try { pathname = decodeURIComponent(url.pathname.slice('/manual'.length)) }
        catch { res.writeHead(400); return res.end('Invalid path') }
        const file = resolve(root, '.' + pathname)
        if (!file.startsWith(resolve(root) + sep) || !existsSync(file)) {
          res.writeHead(404)
          return res.end('Documentation page not found')
        }
        req.url = url.pathname + url.search
        next()
      })
    },
  }],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    // 显式绑定 IPv4 回环，否则 Vite 只监听 ::1，127.0.0.1 直连会被拒绝
    host: '127.0.0.1',
    port: 7301,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://localhost:7302', changeOrigin: true },
      '/events': { target: 'http://localhost:7302', changeOrigin: true },
    },
  },
})
