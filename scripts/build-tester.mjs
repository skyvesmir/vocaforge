// No remote credentials or login client belong in a tester build.
import { build } from 'vite';
await build({mode: 'tester'});
import { writeFile } from 'node:fs/promises';
await writeFile('dist/static/astra-sync.js', `// Tester has no authentication, cloud API or request transport.
window.VFAuth = Object.freeze({current: () => null, cloudAvailable: false});
window.VFSync = Object.freeze({
  init: () => VFVault.open(null), verify() {}, onChange() {}, schedule() {}
});
`);
