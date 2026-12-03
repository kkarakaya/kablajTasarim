// Örnek projeleri ve uygulamanın çıktı modülleriyle üretilen teslim dosyalarını yazar.
// Uygulama arayüzü aynı modülleri (sheet, pdf, bom, xlsx, testplan, sceneSvg) kullanır.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject } from '../src/model/project';
import { indexOf } from '../src/model/index';
import { serialize } from '../src/io/projectFile';
import { sampleBranched, sampleDense, sampleLegacyJson, sampleTwoEnded, SAMPLE_PIN_TABLE } from '../src/samples';
import { buildHarnessSheet } from '../src/drawing/sheet';
import { pageToSvg } from '../src/drawing/display';
import { fontFaceCss, fontMeasure } from '../src/export/fonts';
import { pagesToPdf } from '../src/export/pdf';
import { buildScene, VIEW_LABEL } from '../src/route/schematic';
import { sceneToPage, sceneToSvg } from '../src/drawing/sceneSvg';
import { BOM_HEADERS, bomMeta, bomTable, buildBom, toCsv } from '../src/export/bom';
import { xlsx } from '../src/export/xlsx';
import { buildTestPlan, testPlanCsv, testPlanPages } from '../src/export/testplan';
import { modelHash } from '../src/model/project';
import { SEED_CATALOG } from '../src/catalog/seed';
import { sampleAvionics } from '../src/sampleAvionics';
import { buildDocPackage } from '../src/export/package';

const root = process.cwd();
const S = join(root, 'samples'), O = join(root, 'outputs'), DBG = join(root, '.build', 'preview');
for (const d of [S, O, DBG]) mkdirSync(d, { recursive: true });
const m = fontMeasure();
const date = new Date('2026-11-27T09:00:00Z');
const gen = { generatedAt: '2026-11-27', appVersion: '1.2.0' };

const empty = createProject('Boş proje', date);
const two = sampleTwoEnded(), br = sampleBranched(), dense = sampleDense();
writeFileSync(join(S, 'bos-proje.demet.json'), serialize(empty));
writeFileSync(join(S, 'iki-uclu-W2.demet.json'), serialize(two));
writeFileSync(join(S, 'dalli-W1.demet.json'), serialize(br));
writeFileSync(join(S, 'yogun-fanout.demet.json'), serialize(dense));
writeFileSync(join(S, 'eski-surum-ornek.ulgen.json'), sampleLegacyJson());
writeFileSync(join(S, 'pin-tablosu-ornek.tsv'), SAMPLE_PIN_TABLE);
writeFileSync(join(S, 'katalog-ornek.csv'), '﻿Parça no;Rev;Parça adı;Aile;Pin sayısı;Kaynak;Tür\r\nKURUM-KON-001;B;Kurum içi dairesel fiş 19 pin;Kurum;19;KURUM-STD-12 rev B s.4;connector\r\nKURUM-KON-002;A;Kurum içi dairesel priz 19 pin;Kurum;19;KURUM-STD-12 rev B s.5;connector\r\n');

async function sheetPdf(p: any, code: string, paper: 'A3' | 'A4', name: string) {
  const h = indexOf(p).harnesses.find((x: any) => x.code === code)!;
  const r = buildHarnessSheet(p, h.id, m, { paper, ...gen });
  const pdf = await pagesToPdf(r.pages, { title: `${p.name} — ${code} harness drawing`, subject: `Kaynak model ${modelHash(p)}`, keywords: [code, p.number], creationDate: date });
  writeFileSync(join(O, name), pdf);
  r.pages.forEach((pg, i) => writeFileSync(join(DBG, name.replace('.pdf', `-s${i + 1}.svg`)), pageToSvg(pg, { fontFace: fontFaceCss() })));
  console.log(`${name}: ${r.pages.length} sayfa, durum ${r.status}, en küçük ${r.fontMinPt} pt, ${(pdf.length / 1024).toFixed(0)} KB`);
  return r;
}

await sheetPdf(two, 'W2', 'A3', 'W2-A3.pdf');
await sheetPdf(two, 'W2', 'A4', 'W2-A4.pdf');
await sheetPdf(br, 'W1', 'A3', 'W1-A3.pdf');
await sheetPdf(two, 'W3', 'A3', 'W3-yuz-eksik-taslak-A3.pdf');

for (const v of ['general', 'comm', 'power', 'ground', 'physical'] as const) {
  const s = buildScene(br, v);
  writeFileSync(join(O, `architecture-${v}.svg`), sceneToSvg(s, { forExport: true, fontFace: fontFaceCss(), title: `${br.name} — ${VIEW_LABEL[v]}` }));
  console.log(`architecture-${v}.svg: ${s.edges.length} bağlantı, rotasız ${s.unrouted.length}, örtüşme ${s.overlapPx} px`);
}
const archPdf = await pagesToPdf((['general', 'comm', 'power', 'ground'] as const).map((v) => sceneToPage(buildScene(br, v), 'A3', `${br.name} — ${VIEW_LABEL[v]}`, `Kaynak model ${modelHash(br)}`)), { title: 'Aviyonik architecture', creationDate: date });
writeFileSync(join(O, 'architecture-A3.pdf'), archPdf);

const bomRows = buildBom(br, { includeUnits: true });
writeFileSync(join(O, 'BOM-proje.xlsx'), xlsx([
  { name: 'BOM', rows: [BOM_HEADERS, ...bomTable(br, bomRows)], widths: [6, 22, 6, 40, 9, 7, 10, 34, 26, 40] },
  { name: 'Kaynak', rows: [['Alan', 'Değer'], ...bomMeta(br, 'Proje (tüm harness’lar + unit’ler)')], widths: [16, 50] },
]));
writeFileSync(join(O, 'BOM-proje.csv'), toCsv([BOM_HEADERS, ...bomTable(br, bomRows)]));
const w2 = indexOf(two).harnesses.find((x) => x.code === 'W2')!;
writeFileSync(join(O, 'BOM-W2.xlsx'), xlsx([{ name: 'BOM W2', rows: [BOM_HEADERS, ...bomTable(two, buildBom(two, { harnessId: w2.id }))], widths: [6, 22, 6, 40, 9, 7, 10, 34, 26, 40] }, { name: 'Kaynak', rows: [['Alan', 'Değer'], ...bomMeta(two, 'W2')] }]));

const tp = buildTestPlan(br, indexOf(br).harnesses[0].id);
writeFileSync(join(O, 'W1-test-taslagi.pdf'), await pagesToPdf(testPlanPages(br, tp, m, 'A4'), { title: 'W1 test prosedürü taslağı', creationDate: date }));
writeFileSync(join(O, 'W1-test-taslagi.csv'), toCsv(testPlanCsv(tp)));
console.log(`W1 test: ${tp.steps.length} adım, kullanılmayan pin ${tp.unusedCount}`);

// Kapsamlı örnek ve tek tıkla doküman paketi
const av = sampleAvionics();
writeFileSync(join(S, 'ornek-iha-aviyonik.demet.json'), serialize(av));
const pkg = await buildDocPackage(av, m, { date: '2026-11-27', version: '1.2.0' });
writeFileSync(join(O, 'ornek-iha-dokuman-paketi.zip'), pkg.zip);
console.log(`ornek-iha-dokuman-paketi.zip: ${pkg.summary}, ${(pkg.zip.length / 1024).toFixed(0)} KB`);
for (const f of pkg.files) if (['1-architecture/01-genel-aviyonik.svg', '1-architecture/02-haberlesme.svg', '1-architecture/architecture-A3.pdf', 'MANIFEST.txt', '4-ICD-arayuz-tablosu.xlsx'].includes(f.name)) writeFileSync(join(O, 'ornek-iha-' + f.name.split('/').pop()), f.data);
// FC–IMU harness’ı (RS-422 çaprazlaması + test connector izleme branchı) drawing
const fcImu = Object.values(av.harnesses).find((h) => h.name.includes('Ataletsel') && h.name.includes('Uçuş'));
if (fcImu) { const r = buildHarnessSheet(av, fcImu.id, m, { paper: 'A3', ...gen }); writeFileSync(join(O, `ornek-iha-${fcImu.code}-FC-IMU-A3.pdf`), await pagesToPdf(r.pages, { title: `${fcImu.code} FC–IMU`, creationDate: date })); }

writeFileSync(join(O, 'katalog-kapsami.csv'), toCsv([['Parça no', 'Rev', 'Aile', 'Ad', 'PN doğrulama', 'Eşleşme', 'Kontak sınırı', 'Yüz', 'Kaynak belge', 'Paket'],
  ...SEED_CATALOG.map((c) => [c.partNumber, c.revision, c.family ?? '', c.name, c.verification.partNumber, c.verification.mating, c.verification.contactLimit, c.verification.face, c.source.document, c.catalogPackage ?? ''])]));
