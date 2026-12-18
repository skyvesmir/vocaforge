// The old outbox and row gateway have been retired. Exercise the shared codec and real
// HTTP/SQLite gateway in ephemeral profiles. Browser durability runs separately.
import { execFileSync } from 'node:child_process';
for (const script of ['test-schema', 'test-gateway', 'test-gateway-google']) {
  execFileSync(process.execPath, ['scripts/' + script + '.mjs'], {stdio:'inherit'});
}
