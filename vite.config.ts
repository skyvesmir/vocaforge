import build from '@hono/vite-build/cloudflare-pages'
import devServer from '@hono/vite-dev-server'
import adapter from '@hono/vite-dev-server/cloudflare'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { defineConfig, type Plugin } from 'vite'

function tailwindStyles(): Plugin {
  const fileName = 'static/tailwind.css'
  const run = promisify(execFile)
  const compile = async () => {
    const { stdout } = await run(process.execPath, [
      'node_modules/tailwindcss/lib/cli.js', '--input', 'src/tailwind.css', '--minify'
    ])
    return stdout
  }

  return {
    name: 'vocaforge-tailwind',
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName, source: await compile() })
    },
    configureServer(server) {
      let css: Promise<string> | undefined
      server.watcher.on('all', (_event, path) => {
        if (/(?:\/src\/|\/public\/static\/|\/tailwind\.config\.cjs$)/.test(path)) css = undefined
      })
      server.middlewares.use('/' + fileName, (_req, res, next) => {
        css ??= compile()
        css.then(body => {
          res.setHeader('Content-Type', 'text/css; charset=utf-8')
          res.end(body)
        }, error => {
          css = undefined
          next(error)
        })
      })
    }
  }
}

export default defineConfig({
  plugins: [
    tailwindStyles(),
    build(),
    devServer({
      adapter,
      entry: 'src/index.tsx'
    })
  ]
})
