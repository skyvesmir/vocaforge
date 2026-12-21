import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const vendor = fileURLToPath(new URL('../public/static/vendor/', import.meta.url));
const icons = join(vendor, 'fontawesome');
const fonts = join(vendor, 'fonts');
const iconPackage = dirname(require.resolve('@fortawesome/fontawesome-free/package.json'));

await Promise.all([
  mkdir(join(icons, 'css'), { recursive: true }),
  mkdir(join(fonts, 'files'), { recursive: true }),
]);

await Promise.all([
  copyFile(join(iconPackage, 'css/all.min.css'), join(icons, 'css/all.min.css')),
  cp(join(iconPackage, 'webfonts'), join(icons, 'webfonts'), { recursive: true }),
  copyFile(join(iconPackage, 'LICENSE.txt'), join(icons, 'LICENSE.txt')),
  copyFile(require.resolve('tailwindcss/LICENSE'), join(vendor, 'tailwind-LICENSE.txt')),
]);

const families = [
  { name: 'space-grotesk', weights: [500, 700] },
  { name: 'zen-kaku-gothic-new', weights: [400, 500, 700, 900] },
];
const stylesheets = [];
for (const { name, weights } of families) {
  const source = dirname(require.resolve(`@fontsource/${name}/package.json`));
  await copyFile(join(source, 'LICENSE'), join(fonts, `${name}-LICENSE.txt`));

  for (const weight of weights) {
    const stylesheet = await readFile(join(source, `${weight}.css`), 'utf8');
    const woff2 = stylesheet.replace(/, url\(\.\/files\/[^)]+\.woff\) format\('woff'\)/g, '');
    const files = Array.from(woff2.matchAll(/url\(\.\/files\/([\w-]+\.woff2)\)/g), ([, file]) => file);
    if (files.length === 0 || woff2.includes('.woff)')) {
      throw new Error(`Unexpected Fontsource CSS format: ${name} ${weight}`);
    }
    await Promise.all(files.map((file) => copyFile(join(source, 'files', file), join(fonts, 'files', file))));
    stylesheets.push(woff2);
  }
}

await writeFile(join(fonts, 'fonts.css'), stylesheets.join('\n'));
