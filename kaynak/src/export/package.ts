import { MeasureMm, PaperSize } from '../drawing/display';
import { sceneToPage, sceneToSvg } from '../drawing/sceneSvg';
import { buildHarnessSheet } from '../drawing/sheet';
import { serialize } from '../io/projectFile';
import { indexOf } from '../model/index';
import { modelHash } from '../model/project';
import { Id, Project } from '../model/types';
import { effectiveStatus, openItems } from '../rules/production';
import { buildScene, VIEW_LABEL, ViewKind } from '../route/schematic';
import { BOM_HEADERS, bomMeta, bomTable, buildBom, toCsv } from './bom';
import { fontFaceCss } from './fonts';
import { pagesToPdf } from './pdf';
import { buildTestPlan, testPlanCsv, testPlanPages } from './testplan';
import { xlsx, zip } from './xlsx';
import { icdXlsx } from './icd';

export interface PackageOpts { date: string; version: string; paper?: PaperSize }
type F = { name: string; data: Uint8Array };
const enc = new TextEncoder();
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_');

export function wireListRows(p: Project, hId: Id): (string | number | null)[][] {
  const ix = indexOf(p);
  const rows: (string | number | null)[][] = [['Wire No', 'A ucu', 'A branch', 'B ucu', 'B branch', 'Net', 'Tür', 'Wire type', 'Gauge', 'Renk', 'Cut length (mm)', 'Boy kaynağı']];
  for (const w of ix.wiresOfHarness(hId)) rows.push([ix.wireCode(w), ix.endPath(w.a), ix.branchOf(hId, w.a)?.branchCode ?? 'SP', ix.endPath(w.b), ix.branchOf(hId, w.b)?.branchCode ?? 'SP', p.nets[w.netId]?.label ?? '', p.nets[w.netId]?.kind ?? '', w.wireType ?? '', w.gauge ?? '', w.color ?? '', w.lengthMm ?? null, w.lengthSource ?? '']);
  return rows;
}

/** Tek harness için üretim paketi: drawing, wire list, BOM, test procedure. */
export async function harnessFiles(p: Project, hId: Id, m: MeasureMm, o: PackageOpts, dir = ''): Promise<F[]> {
  const h = p.harnesses[hId];
  const paper = o.paper ?? 'A3';
  const st = effectiveStatus(p, hId).status;
  const sheet = buildHarnessSheet(p, hId, m, { paper, generatedAt: o.date, appVersion: o.version });
  const base = `${dir}${safe(h.code)}`;
  const files: F[] = [];
  files.push({ name: `${base}-teknik-resim-${paper}-${st === 'TASLAK' ? 'TASLAK' : 'URETIM'}.pdf`, data: await pagesToPdf(sheet.pages, { title: `${p.name} — ${h.code} harness drawing`, subject: `Kaynak model ${modelHash(p)} · ${st}`, keywords: [h.code, p.number] }) });
  files.push({ name: `${base}-wire-listesi.csv`, data: enc.encode(toCsv(wireListRows(p, hId))) });
  files.push({ name: `${base}-BOM.csv`, data: enc.encode(toCsv([BOM_HEADERS, ...bomTable(p, buildBom(p, { harnessId: hId }))])) });
  const tp = buildTestPlan(p, hId);
  files.push({ name: `${base}-test-taslagi.pdf`, data: await pagesToPdf(testPlanPages(p, tp, m, 'A4'), { title: `${h.code} test prosedürü taslağı` }) });
  files.push({ name: `${base}-test-taslagi.csv`, data: enc.encode(toCsv(testPlanCsv(tp))) });
  return files;
}

const VIEWS: [ViewKind, string][] = [['general', '01-genel-aviyonik'], ['comm', '02-haberlesme'], ['power', '03-guc'], ['ground', '04-toprak-donus'], ['physical', '05-fiziksel-harness'], ['harness', '06-harness-haritasi']];

/** Tek tıkla doküman paketi: architecture görseller, bütün harness üretim dosyaları, proje BOM’u, kaynak model ve manifest. */
export async function buildDocPackage(p: Project, m: MeasureMm, o: PackageOpts): Promise<{ files: F[]; zip: Uint8Array; summary: string }> {
  const ix = indexOf(p);
  const files: F[] = [];
  const hash = modelHash(p);
  const css = fontFaceCss();
  const pages = [];
  for (const [v, n] of VIEWS) {
    const s = buildScene(p, v);
    files.push({ name: `1-architecture/${n}.svg`, data: enc.encode(sceneToSvg(s, { forExport: true, fontFace: css, title: `${p.name} — ${VIEW_LABEL[v]}` })) });
    if (v !== 'physical') pages.push(sceneToPage(s, 'A3', `${p.name} — ${VIEW_LABEL[v]}`, `Kaynak model ${hash} · ${o.date}`));
  }
  files.push({ name: '1-architecture/architecture-A3.pdf', data: await pagesToPdf(pages, { title: `${p.name} — aviyonik architecture` }) });
  for (const h of ix.harnesses) files.push(...await harnessFiles(p, h.id, m, o, `2-harness/${safe(h.code)}/`));
  const bom = buildBom(p, { includeUnits: true });
  files.push({ name: '3-BOM-proje.xlsx', data: xlsx([{ name: 'BOM', rows: [BOM_HEADERS, ...bomTable(p, bom)], widths: [6, 22, 6, 40, 9, 7, 10, 34, 26, 40] }, { name: 'Kaynak', rows: [['Alan', 'Değer'], ...bomMeta(p, 'Proje')], widths: [16, 50] }]) });
  files.push({ name: '4-ICD-arayuz-tablosu.xlsx', data: icdXlsx(p) });
  files.push({ name: `0-kaynak/${safe(p.name)}.demet.json`, data: enc.encode(serialize(p)) });
  const lines = [
    `DEMET DOKÜMAN PAKETİ`, `Proje: ${p.name} (${p.number}) rev ${p.revision}`, `Kaynak model: ${hash} · model rev ${p.modelRev}`,
    `Kural paketi: ${p.rulePack.id} v${p.rulePack.version} · Üretildi: ${o.date} · Demet ${o.version}`, '',
    `Unit ${ix.units.length} · harness ${ix.harnesses.length} · wire ${Object.keys(p.wires).length} · splice ${Object.keys(p.splices).length}`, '',
    'HARNESS DURUMU',
    ...ix.harnesses.map((h) => { const it = openItems(p, h.id); return `  ${h.code.padEnd(5)} ${effectiveStatus(p, h.id).status.padEnd(13)} ${String(ix.wiresOfHarness(h.id).length).padStart(3)} wire  açık madde ${it.length} (engel ${it.filter((x) => x.severity === 'block').length})  ${h.name}`; }),
    '', 'KATALOG DOĞRULAMA',
    ...[...new Set(Object.values(p.catalog).map((c) => `  ${c.partNumber}: PN ${c.verification.partNumber}, yüz ${c.verification.face}`))],
    '', 'Tüm çıktılar aynı kaynak modelden üretilmiştir. TASLAK sheet’ler üretime esas değildir.',
    '', 'İÇERİK', ...files.map((f) => `  ${f.name}`),
  ];
  files.push({ name: 'MANIFEST.txt', data: enc.encode(lines.join('\r\n') + '\r\n') });
  return { files, zip: zip(files), summary: `${files.length} dosya: ${VIEWS.length} architecture görünüm, ${ix.harnesses.length} harness paketi, proje BOM’u, ICD` };
}
