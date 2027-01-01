import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Proxy API, admin, media, and static routes to Django (:8000) so the SPA stays
// same-origin in development and session cookies + CSRF work without CORS.
const backend = process.env.BACKEND_URL ?? 'http://127.0.0.1:8000'

/**
 * Names the files of every page in index.html. The page that was asked for then loads together with
 * the app and not after it, and the service worker (public/sw.js) knows what to keep for offline.
 * The editor is large and not named: it is fetched once someone is signed in (App.tsx).
 */
function namePages(): Plugin {
  return {
    name: 'folio-pages',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        if (!bundle) return
        const pages: Record<string, string[]> = {}
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue
          const page = chunk.facadeModuleId?.match(/\/pages\/(\w+)Page\.tsx$/)?.[1]
          if (!page || page === 'ManualEditor') continue
          const files = new Set<string>()
          const add = (name: string) => {
            const part = bundle[name]
            if (part?.type !== 'chunk' || files.has(name)) return
            files.add(name)
            part.viteMetadata?.importedCss.forEach((css) => files.add(css))
            part.imports.forEach(add)
          }
          add(chunk.fileName)
          pages[page] = [...files].map((file) => `/${file}`).filter((file) => !html.includes(file))
        }
        const script = `;(function (pages) {
        var path = location.pathname.replace(/\\/+$/, '')
        var name =
          path === '/app' ? 'Dump'
          : /^\\/app\\/articles\\//.test(path) ? 'ArticleRead'
          : { '/app/calendar': 'Calendar', '/app/log': 'Log', '/app/projects': 'Projects', '/app/settings': 'Settings', '': 'Landing' }[path]
        ;(pages[name] || []).forEach(function (file) {
          var link = document.createElement('link')
          link.rel = /\\.css$/.test(file) ? 'preload' : 'modulepreload'
          if (link.rel === 'preload') link.as = 'style'
          link.href = file
          document.head.appendChild(link)
        })
      })(${JSON.stringify(pages)})`
        return [{ tag: 'script', children: script, injectTo: 'head' }]
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), namePages()],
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
