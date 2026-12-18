// Release manifest guards against accidentally mixing build directories.
// It is not a signature. Trust the checked-out source and the build machine.
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, lstat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const hash = data => createHash('sha256').update(data).digest('hex');
const manifest = '.astra-release.json';
async function capture(dist, verify) {
  const entry = resolve(dist, '_worker.js');
  const root = resolve(dist, 'static');
  if (!(await lstat(entry)).isFile() || !(await lstat(root)).isDirectory()) throw new Error('invalid release root');
  const worker = hash(await readFile(entry));
  const expected = verify ? JSON.parse(await readFile(resolve(dist, manifest), 'utf8')) : null;
  const assets = new Map();
  const files = {};
  async function walk(path) {
    const entries = await readdir(path, {withFileTypes:true});
    for (const file of entries) {
      if (file.name.startsWith('.')) throw new Error('unexpected hidden asset');
      const full = resolve(path, file.name);
      if (file.isDirectory()) { await walk(full); continue; }
      if (!file.isFile() || /^(config|outbox|cloud-sync|supabase-auth)\.js$|\.(sqlite|db|env|pem|key)$/i.test(file.name))
        throw new Error('unexpected legacy or private asset');
      const name = full.slice(root.length + 1).split(sep).join('/');
      const bytes = await readFile(full);
      const digest = hash(bytes);
      if (verify && expected.files[name] !== digest) throw new Error('mixed asset revision');
      files[name] = digest;
      if (verify) assets.set(name, bytes);
    }
  }
  await walk(root);
  if (verify && (expected.worker !== worker || Object.keys(expected.files).length !== assets.size))
    throw new Error('incomplete or mixed release');
  if (!verify) await writeFile(resolve(dist,manifest), JSON.stringify({ worker, files }) + '\n');
  return { assets, worker, entry };
}
export const seal = dist => capture(dist, false);
export const openRelease = dist => capture(dist, true);
if (process.argv[1] === fileURLToPath(import.meta.url)) await seal(resolve('dist'));
