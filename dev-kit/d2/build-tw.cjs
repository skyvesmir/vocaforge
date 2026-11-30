// Tailwind の CSS を、手元で作る（本物のアプリは cdn.tailwindcss.com から読むが、撮影のときは外に出ない）。
// 設定は src/index.tsx の中の `tailwind.config = {...}` をそのまま読む。UI を変えたら、撮る前にもう一度これを走らせる（shoot.cjs が自動で走らせる）。
// 使い方: node d2/build-tw.cjs [リポジトリのパス]
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const KIT = __dirname;
const REPO = path.resolve(process.argv[2] || process.env.VF_REPO || path.join(KIT, '..', 'vocaforge'));
const src = fs.readFileSync(path.join(REPO, 'src/index.tsx'), 'utf8');
const i = src.indexOf('tailwind.config');
let cfgText = '{ darkMode: "class" }';
if (i >= 0) {
  const s = src.indexOf('{', i);
  let depth = 0, e = s;
  for (; e < src.length; e++) { if (src[e] === '{') depth++; else if (src[e] === '}') { depth--; if (depth === 0) break; } }
  cfgText = src.slice(s, e + 1);
}
const content = [path.join(REPO, 'public/static/*.js'), path.join(REPO, 'src/**/*.tsx'), path.join(REPO, 'src/**/*.ts')];
fs.writeFileSync(path.join(KIT, 'tw.config.cjs'), `const cfg = ${cfgText};\ncfg.content = ${JSON.stringify(content)};\nmodule.exports = cfg;\n`);
fs.writeFileSync(path.join(KIT, 'in.css'), '@tailwind base;@tailwind components;@tailwind utilities;\n');
const bin = path.join(KIT, 'node_modules/.bin/tailwindcss');
execFileSync(bin, ['-c', path.join(KIT, 'tw.config.cjs'), '-i', path.join(KIT, 'in.css'), '-o', path.join(KIT, 'tw.css')], { stdio: 'pipe' });
console.log('tw.css', fs.statSync(path.join(KIT, 'tw.css')).size, 'bytes');
