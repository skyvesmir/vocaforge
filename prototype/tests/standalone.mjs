// Single-file review copy for the private archive. Everything is resolved from the local Vite output.
import { readFileSync, writeFileSync } from 'node:fs'
const text = (path) => readFileSync('dist/' + path, 'utf8')
let page = text('index.html')
page = page
  .replace(
    /<link rel="stylesheet" crossorigin href="\/([^"]+)">/,
    (_, path) => '<style>' + text(path) + '</style>',
  )
  .replace(
    /<script type="module" crossorigin src="\/([^"]+)"><\/script>/,
    (_, path) =>
      '<script type="module">' + text(path).replaceAll('</script', '<\\/script') + '</script>',
  )
  .replace(
    /\/art\/([\w.-]+\.(woff2|webp))/g,
    (_, name, ext) =>
      'data:' +
      (ext === 'webp' ? 'image/webp' : 'font/woff2') +
      ';base64,' +
      readFileSync('dist/art/' + name).toString('base64'),
  )
const license = text('notices.txt') + '\n' + text('art/space-OFL.txt')
writeFileSync(
  process.argv[2] || 'dist/VocaForge.html',
  page + '\n<!--\n' + license.replaceAll('--', '—') + '\n-->',
)
