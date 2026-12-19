// Run after Vite and after any tester config replacement. No production credentials in previews.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, renameSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
const env = process.env;
const tester = process.argv.includes('--tester');
const production = env.VF_RELEASE === 'vf32-1' && !tester &&
  (!env.CF_PAGES || env.CF_PAGES_BRANCH === 'main');
if (env.CF_PAGES && env.CF_PAGES_BRANCH === 'main' && env.VF_RELEASE !== 'vf32-1')
  throw Error('Production build disabled until release approval');
const config = 'dist/static/config.js';
const offline = 'window.VF_CONFIG = { SUPABASE_URL: "", SUPABASE_ANON_KEY: "", PREVIEW: true };';
if (!tester) {
  const source = readFileSync(config, 'utf8');
  writeFileSync(config, production
    ? "if (location.origin === 'https://vocaforgestudyedition.pages.dev') {\n" + source + '\n} else { ' + offline + ' }'
    : offline);
}
const digest = data => createHash('sha384').update(data).digest('base64');
const worker = 'dist/_worker.js';
let html = readFileSync(worker, 'utf8');
const paths = [...new Set(html.match(/\/static\/[\w-]+\.js\b/g))];
if (!paths.includes('/static/app.js') || !paths.includes('/static/config.js')) throw Error('unexpected worker assets');
const hash = createHash('sha256').update(html);
for (const path of paths) hash.update(readFileSync('dist' + path));
const version = hash.digest('hex').slice(0,24);
// Hono preserves previous output. Never publish stale, previously sealed bundles.
for (const entry of readdirSync('dist/static', {withFileTypes:true})) {
  if (entry.isDirectory() && /^[a-f0-9]{24}$/.test(entry.name))
    rmSync('dist/static/' + entry.name, {recursive:true});
}
mkdirSync('dist/static/' + version);
for (const path of paths) {
  const url = path.replace('/static/', '/static/' + version + '/');
  // The archived fixed-path client must not pick up pieces from this release.
  if (path.endsWith('/config.js')) copyFileSync('dist' + path, 'dist' + url);
  else renameSync('dist' + path, 'dist' + url);
  const integrity = digest(readFileSync('dist' + url));
  html = html.replaceAll('src="' + path + '"', 'integrity="sha384-' + integrity + '" src="' + url + '"');
  if (!html.includes(url)) throw Error('unsealed script: ' + path);
}
writeFileSync(worker, html);
writeFileSync('dist/_headers', '/static/*\n  Cache-Control: no-store\n  X-Content-Type-Options: nosniff\n');
console.log('Sealed', version, tester ? 'tester' : production ? 'release' : 'offline preview');
