// DOM'dan bağımsız çekirdek testleri: her test dosyası esbuild ile paketlenip node:test ile çalıştırılır.
import { readdirSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, '.build', 'tests');
mkdirSync(outDir, { recursive: true });
const files = readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.ts'));
const built = [];
for (const f of files) {
  const out = join(outDir, f.replace(/\.ts$/, '.mjs'));
  const r = spawnSync(process.execPath, [join(root, 'scripts/build.mjs'), 'node', `tests/${f}`, `.build/tests/${f.replace(/\.ts$/, '.mjs')}`], { stdio: 'inherit' });
  if (r.status) process.exit(r.status);
  built.push(out);
}
const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...built], { stdio: 'inherit' });
process.exit(r.status ?? 1);
