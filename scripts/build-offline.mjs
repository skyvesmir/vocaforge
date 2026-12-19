import { createHash } from 'node:crypto';
import { rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { offlineShell, offlineWorkerSource } from '../server/cloud/offline.mjs';
import { openRelease } from '../server/release.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const types = new Map([
  ['js', 'text/javascript; charset=utf-8'], ['css', 'text/css; charset=utf-8'],
  ['json', 'application/json; charset=utf-8'], ['svg', 'image/svg+xml'],
  ['png', 'image/png'], ['webp', 'image/webp'], ['ico', 'image/x-icon'],
  ['woff2', 'font/woff2'], ['ttf', 'font/ttf']
]);
const unused = new Set(['data/words.json', 'data/phrases.json']);

export async function buildOffline(dist) {
  const { assets, entry, worker } = await openRelease(dist);
  const moduleUrl = pathToFileURL(entry);
  moduleUrl.searchParams.set('release', worker);
  const { default: app } = await import(moduleUrl.href);
  const response = await app.fetch(new Request('https://vocaforge.invalid/'));
  const html = await response.text();
  if (response.status !== 200 || !response.headers.get('Content-Type')?.startsWith('text/html') ||
      !html.includes('TESTER: false') || !html.includes('src="/static/astra-offline.js"')) {
    throw new Error('Expected the normal HTML entry with the offline bootstrap');
  }

  const files = [[offlineShell, sha256(html), 'text/html; charset=utf-8']];
  let bytes = Buffer.byteLength(html);
  for (const name of Array.from(assets.keys()).sort()) {
    const contents = assets.get(name);
    const type = types.get(name.split('.').at(-1));
    if (!type || unused.has(name)) continue;
    if (!/^[a-z0-9_./-]+$/i.test(name)) throw new Error(`Invalid offline asset path ${name}`);
    files.push(['/static/' + name, sha256(contents), type]);
    bytes += contents.length;
  }
  const paths = new Set(files.map(([path]) => path));
  for (const [, path] of html.matchAll(/(?:src|href)="(\/static\/[^"\s]+)"/g)) {
    if (!paths.has(path)) throw new Error(`Missing offline HTML dependency ${path}`);
  }
  const version = sha256(offlineWorkerSource({ version: '', files }));
  const shellPath = join(dist, offlineShell.slice(1));
  const workerPath = join(dist, 'sw.js');
  await writeFile(`${shellPath}.tmp`, html);
  await writeFile(`${workerPath}.tmp`, offlineWorkerSource({ version, files }));
  await rename(`${shellPath}.tmp`, shellPath);
  await rename(`${workerPath}.tmp`, workerPath);
  return { version, count: files.length, bytes };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { version, count, bytes } = await buildOffline(resolve(process.argv[2] || 'dist'));
  console.log(`Offline shell ${version}, ${count} resources, ${bytes} uncompressed bytes`);
}
