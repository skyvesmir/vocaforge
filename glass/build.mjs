import { build } from 'esbuild';
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const outdir = resolve('../public/static');
const { outputFiles } = await build({
  entryPoints: { glass: 'bootstrap.js' },
  bundle: true,
  splitting: true,
  outdir,
  chunkNames: 'glass-chunks/[name]-[hash]',
  format: 'esm',
  jsx: 'automatic',
  tsconfigRaw: { compilerOptions: { jsxImportSource: 'react' } },
  target: 'es2022',
  minify: true,
  legalComments: 'inline',
  write: false,
});

await rm(resolve(outdir, 'glass-chunks'), { recursive: true, force: true });
for (const file of outputFiles) {
  await mkdir(dirname(file.path), { recursive: true });
  await writeFile(file.path, file.contents);
}
const styles = await Promise.all(['settings.css', 'surfaces.css', 'motion.css', 'controls.css', 'dialogs.css', 'material.css'].map(path => readFile(path, 'utf8')));
await writeFile(resolve(outdir, 'glass.css'), styles.join('\n'));

const licenses = [
  ['Liquid Glass (GlassLayer, GlassCard, Switch, shared renderer)', 'vendor/LICENSE'],
  ['@ui-sdk/core', 'node_modules/@ui-sdk/core/LICENSE'],
  ['@ui-sdk/react', 'node_modules/@ui-sdk/react/LICENSE'],
  ['React', 'node_modules/react/LICENSE'],
  ['React DOM', 'node_modules/react-dom/LICENSE'],
  ['Scheduler', 'node_modules/scheduler/LICENSE'],
];

const notices = await Promise.all(licenses.map(async ([label, path]) => {
  return label + '\n\n' + (await readFile(path, 'utf8')).trim() + '\n';
}));
await writeFile(resolve(outdir, 'glass-LICENSE.txt'), notices.join('\n----------------------------------------\n\n'));
