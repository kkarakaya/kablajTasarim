// Tek komutla yeniden üretilebilir derleme: `npm run build`
// Çıktı: dist/Demet/Demet.html (tüm JS, CSS ve yazı tipleri gömülü), yerel başlatıcı, talimat, lisanslar.
import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = join(root, 'dist', 'Demet');
const mode = process.argv[2] ?? 'app';

const common = {
  bundle: true, minify: mode === 'app', legalComments: 'none', target: ['chrome110', 'edge110'],
  loader: { '.ttf': 'binary', '.css': 'text' }, jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'warning',
  define: { __YADA_VERSION__: JSON.stringify(pkg.version), __BUILD_DATE__: JSON.stringify(process.env.SOURCE_DATE ?? new Date().toISOString().slice(0, 10)) },
};

async function buildApp() {
  if (existsSync(out)) rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const r = await esbuild.build({ ...common, entryPoints: [join(root, 'src/ui/main.tsx')], write: false, format: 'iife', platform: 'browser', metafile: true });
  const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  const css = readFileSync(join(root, 'src/ui/app.css'), 'utf8');
  const fontCss = ['Regular', 'Bold'].map((w, i) => `@font-face{font-family:"Noto Sans";font-weight:${i ? 700 : 400};font-display:block;src:url(data:font/ttf;base64,${readFileSync(join(root, `assets/fonts/NotoSans-${w}-sub.ttf`)).toString('base64')}) format("truetype")}`).join('');
  const html = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src blob:; frame-src blob:; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>Demet</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${readFileSync(join(root, 'assets/logo/demet-logo.svg')).toString('base64')}">
<style>${fontCss}${css}</style>
</head>
<body>
<div id="app"></div>
<script>${js}</script>
</body>
</html>`;
  writeFileSync(join(out, 'Demet.html'), html);
  for (const f of readdirSync(join(root, 'launcher'))) copyFileSync(join(root, 'launcher', f), join(out, f));
  copyFileSync(join(root, 'docs', 'ACILIS-TALIMATI.md'), join(out, 'ACILIS-TALIMATI.md'));
  mkdirSync(join(out, 'lisanslar'), { recursive: true });
  copyFileSync(join(root, 'assets/fonts/OFL.txt'), join(out, 'lisanslar', 'NotoSans-OFL.txt'));
  for (const [name, p] of [['preact', 'node_modules/preact/LICENSE'], ['pdf-lib', 'node_modules/pdf-lib/LICENSE.md'], ['fontkit', 'node_modules/@pdf-lib/fontkit/LICENSE']]) {
    if (existsSync(join(root, p))) copyFileSync(join(root, p), join(out, 'lisanslar', `${name}-LICENSE.txt`));
  }
  writeFileSync(join(out, 'lisanslar', 'BAGIMLILIKLAR.txt'), [
    'Demet çalışma zamanı bağımlılıkları (pakete gömülü):',
    `preact ${pkg.dependencies.preact} — MIT`,
    `pdf-lib ${pkg.dependencies['pdf-lib']} — MIT`,
    `@pdf-lib/fontkit ${pkg.dependencies['@pdf-lib/fontkit']} — MIT (pako: MIT/Zlib içerir)`,
    'Noto Sans (Latin/Türkçe alt kümesi) — SIL Open Font License 1.1',
    '', 'Derleme araçları (pakete girmez): esbuild — MIT, typescript — Apache-2.0',
  ].join('\r\n'));
  const size = statSync(join(out, 'Demet.html')).size;
  console.log(`Demet.html ${(size / 1024).toFixed(0)} KB → ${out}`);
}

async function buildNode(entry, outfile) {
  await esbuild.build({ ...common, target: 'node22', minify: false, entryPoints: [join(root, entry)], outfile: join(root, outfile), format: 'esm', platform: 'node', sourcemap: 'inline',
    banner: { js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);" } });
}

if (mode === 'app') await buildApp();
else if (mode === 'node') await buildNode(process.argv[3], process.argv[4]);
