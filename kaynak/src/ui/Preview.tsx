import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { pageToSvg } from '../drawing/display';
import { sceneToPage, sceneToSvg } from '../drawing/sceneSvg';
import { buildHarnessSheet } from '../drawing/sheet';
import { BOM_HEADERS, bomMeta, bomTable, buildBom, toCsv } from '../export/bom';
import { fontFaceCss, fontMeasure } from '../export/fonts';
import { pagesToPdf } from '../export/pdf';
import { buildTestPlan, testPlanCsv, testPlanPages } from '../export/testplan';
import { xlsx, zip } from '../export/xlsx';
import { buildDocPackage, harnessFiles } from '../export/package';
import { modelHash } from '../model/project';
import { Id } from '../model/types';
import { effectiveStatus, openItems } from '../rules/production';
import { buildScene, VIEW_LABEL, ViewKind } from '../route/schematic';
import { act, downloadBlob, idx, S, select, set, toast, useStore } from './store';
import { Icon } from './icons';

const today = () => new Date().toISOString().slice(0, 10);
const genOpts = () => ({ generatedAt: today(), appVersion: __YADA_VERSION__ });

export function Preview() {
  const s = useStore();
  return s.preview!.kind === 'harness' ? <HarnessPreview id={s.preview!.id} focus={(s.preview as any).focus} /> : <ArchPreview />;
}

export function HarnessPreview({ id, focus, embedded }: { id: Id; focus?: Id; embedded?: boolean }) {
  const s = useStore(); const p = s.project!; const ix = idx();
  const h = p.harnesses[id];
  const m = fontMeasure();
  const t0 = performance.now();
  const sheet = useMemo(() => buildHarnessSheet(p, id, m, { paper: s.paper, ...genOpts() }), [p.modelRev, id, s.paper]);
  const ms = performance.now() - t0;
  const [hl, setHl] = useState<Id | undefined>(focus);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'all' | 'operational' | 'test'>('all');
  const items = openItems(p, id);
  const st = effectiveStatus(p, id);
  const pagesRef = useRef<HTMLDivElement>(null);
  const fontCss = useMemo(() => fontFaceCss(), []);
  // Inspector açılır listesinde üzerinde durulan nesne drawing'de de vurgulanır
  const pk = s.peek;
  const peekIds: Id[] = !pk ? [] : pk.type === 'wire' || pk.type === 'branch' || pk.type === 'splice' || pk.type === 'harness' ? [pk.id]
    : pk.type === 'pin' ? ix.wiresOfPin(pk.id).map((w) => w.id)
    : pk.type === 'connector' ? ix.endsOf(id).filter((e) => e.connectorId === pk.id).map((e) => e.id) : [];
  const hlIds = [...(hl ? [hl] : []), ...peekIds];
  // seçili wire/branch/splice'ın sayfasına git
  useEffect(() => {
    if (!hl) return;
    const pg = sheet.pages.findIndex((pg) => pg.refs[hl]);
    const el = pagesRef.current?.querySelectorAll('.page')[pg >= 0 ? pg : 0] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [hl, sheet]);
  const pdf = async () => {
    const bytes = await pagesToPdf(sheet.pages, { title: `${p.name} — ${h.code} kablaj drawing`, subject: `Kaynak model ${modelHash(p)} · ${st.status}`, keywords: [h.code, p.number], creationDate: new Date() });
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${h.code}-${s.paper}-${st.status === 'TASLAK' ? 'TASLAK' : 'URETIM'}.pdf`);
    toast(`PDF indirildi: ${h.code} ${s.paper}, ${sheet.pages.length} sayfa, durum ${st.status}`);
  };
  const find = (txt: string) => {
    const t = txt.trim().toLocaleUpperCase('tr');
    const w = ix.wiresOfHarness(id).find((x) => ix.wireCode(x).toLocaleUpperCase('tr') === t || String(x.number) === t);
    const e = ix.endsOf(id).find((x) => x.branchCode.toLocaleUpperCase('tr') === t || `${h.code}/${x.branchCode}`.toLocaleUpperCase('tr') === t);
    const sp = ix.splicesOf(id).find((x) => x.code.toLocaleUpperCase('tr') === t);
    const hit = w?.id ?? e?.id ?? sp?.id;
    if (hit) setHl(hit); else toast(`${txt} bu kablajda bulunamadı.`, 'warn');
  };
  const wireRow = hl && p.wires[hl] ? p.wires[hl] : null;
  return (
    <div class={embedded ? 'preview embedded' : 'preview'} role={embedded ? 'region' : 'dialog'} aria-modal={embedded ? undefined : true} aria-label={`${h.code} drawing önizlemesi`}>
      <header class="top">
        {embedded && <button class="btn ghost sm" onClick={() => select(null)} title="Tüm kablajlar"><Icon n="back" /><span class="lbl">Kablajlar</span></button>}
        <b style="font-size:16px">{h.code} · Kablaj drawing</b>
        <span class={`chip ${st.status === 'TASLAK' ? 'warn' : 'ok'}`}>{st.status}</span>
        <span class="small muted hide-narrow">{sheet.pages.length} sayfa · {ms.toFixed(0)} ms</span>
        <div class="spacer" />
        <div class="seg" role="group" aria-label="Kâğıt"><button aria-pressed={s.paper === 'A3'} onClick={() => set({ paper: 'A3' })}>A3</button><button aria-pressed={s.paper === 'A4'} onClick={() => set({ paper: 'A4' })}>A4</button></div>
        <button class="btn primary" onClick={() => downloadHarnessPackage(id)} title="Drawing PDF, wire list, BOM ve test procedure tek ZIP">Üretim paketi</button>
        <button class="btn" onClick={pdf}><Icon n="doc" />PDF</button>
        <button class="btn hide-narrow" onClick={() => exportWireList(id)}>Wire list</button>
        <button class="btn hide-narrow" onClick={() => exportBom(id, 'xlsx')}>BOM</button>
        <button class="btn hide-narrow" onClick={() => exportTest(id, scope)}>Test procedure</button>
        {!embedded && <button class="btn ghost" onClick={() => set({ preview: null })} aria-label="Kapat (Esc)"><Icon n="close" />Kapat</button>}
      </header>
      <div class="pbody">
        <div class="pages" ref={pagesRef}>
          {sheet.pages.map((pg, i) => <div class="page" aria-label={`Sayfa ${i + 1}`} dangerouslySetInnerHTML={{ __html: pageToSvg(pg, { fontFace: i === 0 ? fontCss : undefined, highlight: hlIds }) }} />)}
        </div>
        <aside class="pside">
          <div class="insp-s">
            <h4>Wire, branch veya splice bul</h4>
            <form onSubmit={(e) => { e.preventDefault(); find(q); }} style="display:flex;gap:6px"><input aria-label="Wire No" placeholder={`${h.code}-23, D4, SP1`} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} style="flex:1;height:32px;border:1px solid var(--border);border-radius:6px;padding:0 8px" /><button class="btn sm">Bul</button></form>
            {wireRow && <div class="small" style="margin-top:8px"><b>{ix.wireCode(wireRow)}</b>: {ix.endPath(wireRow.a)} ({ix.branchOf(id, wireRow.a)?.branchCode ?? 'splice'}) → {ix.endPath(wireRow.b)} ({ix.branchOf(id, wireRow.b)?.branchCode ?? 'splice'}) · sayfa {sheet.wireIndex[wireRow.id]?.page}</div>}
          </div>
          <div class="insp-s"><h4>Branch’ler</h4>
            {ix.endsOf(id).map((e) => <div class="linkrow" style={hl === e.id ? 'background:var(--sel)' : ''} onClick={() => setHl(e.id)}><b>{e.branchCode}</b><span>{ix.connectorPath(e.connectorId)}</span><span class="small muted">s.{sheet.branchIndex[e.id]?.page}</span></div>)}
          </div>
          <div class="insp-s"><h4>Açık üretim maddeleri ({items.length})</h4>
            <div class="small muted" style="margin-bottom:6px">Taslak çıktı her zaman alınabilir. Üretime esas statü yalnız açık engel kalmadığında ve onay kaydı bu model revizyonuna bağlıysa verilir.</div>
            {items.map((it) => <div class={`finding ${it.severity === 'block' ? 'block' : ''}`} role="button" tabIndex={0} style="cursor:pointer" onClick={() => { set({ preview: null }); it.refType === 'wire' ? select({ type: 'wire', id: it.refId }, { push: true }) : it.refType === 'branch' ? select({ type: 'branch', id: it.refId }, { push: true }) : select({ type: 'harness', id: it.refId }, { push: true }); }}>{it.text}</div>)}
          </div>
          <Approval id={id} blocking={items.filter((i) => i.severity === 'block').length} />
          <div class="insp-s"><h4>Test kapsamı</h4>
            <select aria-label="Test kapsamı" value={scope} onChange={(e) => setScope((e.target as HTMLSelectElement).value as any)}><option value="all">İşletim + test bağlantıları</option><option value="operational">Yalnız işletim</option><option value="test">Yalnız test</option></select>
          </div>
          <div class="insp-s small muted">Kaynak model {modelHash(p)} · model rev {p.modelRev} · kural paketi {p.rulePack.id} v{p.rulePack.version}. PDF, BOM ve test procedure aynı wire, pin ve splice kayıtlarını kullanır. En küçük yazı: {sheet.fontMinPt} pt (title block alt başlıkları), çizim ve tablo 8 pt.</div>
        </aside>
      </div>
    </div>
  );
}

function Approval({ id, blocking }: { id: Id; blocking: number }) {
  const p = S.project!; const h = p.harnesses[id];
  const [by, setBy] = useState('');
  return (
    <div class="insp-s"><h4>Onay kaydı</h4>
      {h.approval ? <div class="small">{h.approval.by} · {h.approval.date} · rev {h.approval.revision} · model {h.approval.modelHash}{h.approval.modelHash !== modelHash(p) && <div class="finding block">Onaydan sonra model değişti; statü TASLAK’a döndü.</div>}</div> : <div class="small muted">Onay kaydı yok.</div>}
      <div style="display:flex;gap:6px;margin-top:6px">
        <input aria-label="Onaylayan" placeholder="Onaylayan (kurum kaydı)" value={by} onInput={(e) => setBy((e.target as HTMLInputElement).value)} style="flex:1;height:32px;border:1px solid var(--border);border-radius:6px;padding:0 8px" />
        <button class="btn sm" disabled={!by || blocking > 0} title={blocking ? `${blocking} engelleyici madde var` : ''} onClick={() => act('Onay kaydı', (w) => w.patch('harnesses', id, { status: 'released', approval: { by, date: today(), revision: h.revision ?? p.revision, modelHash: modelHash(p) } }))}>Onayı bağla</button>
      </div>
      {blocking > 0 && <div class="small muted">{blocking} engelleyici madde kapanmadan onay bağlanamaz.</div>}
    </div>
  );
}

/** Tek tık: bütün projenin doküman paketi (ZIP). */
export async function downloadDocPackage() {
  const p = S.project!;
  toast('Doküman paketi hazırlanıyor…');
  await new Promise((r) => setTimeout(r, 30));
  try {
    const pkg = await buildDocPackage(p, fontMeasure(), { date: today(), version: __YADA_VERSION__, paper: S.paper });
    const name = `${p.name.replace(/[\\/:*?"<>|]+/g, '_')}-dokuman-paketi-${today()}.zip`;
    downloadBlob(new Blob([pkg.zip], { type: 'application/zip' }), name);
    toast(`İndirildi: ${name} · ${pkg.summary}`);
  } catch (e) { toast(`Paket oluşturulamadı: ${(e as Error).message}`, 'err'); }
}

/** Tek harness: teknisyene verilecek üretim paketi. */
export async function downloadHarnessPackage(hId: Id) {
  const p = S.project!; const h = p.harnesses[hId];
  const files = await harnessFiles(p, hId, fontMeasure(), { date: today(), version: __YADA_VERSION__, paper: S.paper });
  const name = `${h.code}-uretim-paketi-${today()}.zip`;
  downloadBlob(new Blob([zip(files)], { type: 'application/zip' }), name);
  toast(`İndirildi: ${name} (drawing, wire list, BOM, test procedure)`);
}

export function exportWireList(hId: Id) {
  const p = S.project!; const ix = idx(); const h = p.harnesses[hId];
  const rows: (string | number | null)[][] = [['Wire No', 'A ucu', 'A branch', 'B ucu', 'B branch', 'Net', 'Tür', 'Wire type', 'Gauge', 'Renk', 'Cut length (mm)', 'Boy kaynağı']];
  for (const w of ix.wiresOfHarness(hId)) rows.push([ix.wireCode(w), ix.endPath(w.a), ix.branchOf(hId, w.a)?.branchCode ?? 'SP', ix.endPath(w.b), ix.branchOf(hId, w.b)?.branchCode ?? 'SP', p.nets[w.netId]?.label ?? '', p.nets[w.netId]?.kind ?? '', w.wireType ?? '', w.gauge ?? '', w.color ?? '', w.lengthMm ?? null, w.lengthSource ?? '']);
  downloadBlob(new Blob([toCsv(rows)], { type: 'text/csv' }), `${h.code}-wire-listesi.csv`);
  toast(`Wire list indirildi: ${h.code}-wire-listesi.csv`);
}

export function exportBom(hId: Id | null, fmt: 'csv' | 'xlsx') {
  const p = S.project!;
  const rows = buildBom(p, hId ? { harnessId: hId } : { includeUnits: true });
  const scope = hId ? p.harnesses[hId].code : 'proje';
  const table = [BOM_HEADERS, ...bomTable(p, rows)];
  if (fmt === 'csv') downloadBlob(new Blob([toCsv(table)], { type: 'text/csv' }), `BOM-${scope}.csv`);
  else downloadBlob(new Blob([xlsx([{ name: 'BOM', rows: table, widths: [6, 22, 6, 40, 9, 7, 10, 34, 26, 40] }, { name: 'Kaynak', rows: [['Alan', 'Değer'], ...bomMeta(p, scope)], widths: [16, 50] }])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `BOM-${scope}.xlsx`);
  toast(`BOM indirildi: BOM-${scope}.${fmt}`);
}

export async function exportTest(hId: Id, scope: 'all' | 'operational' | 'test') {
  const p = S.project!; const h = p.harnesses[hId];
  const tp = buildTestPlan(p, hId, scope);
  const bytes = await pagesToPdf(testPlanPages(p, tp, fontMeasure(), 'A4'), { title: `${h.code} test prosedürü taslağı`, creationDate: new Date() });
  downloadBlob(new Blob([bytes], { type: 'application/pdf' }), `${h.code}-test-taslagi.pdf`);
  downloadBlob(new Blob([toCsv(testPlanCsv(tp))], { type: 'text/csv' }), `${h.code}-test-taslagi.csv`);
  toast(`Test procedure indirildi: ${tp.steps.length} süreklilik adayı, ${tp.unusedCount} kullanılmayan pin.`);
}

function svgToPng(svg: string, k = 2): Promise<Blob> {
  return new Promise((res, rej) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width * k; c.height = img.height * k;
      const g = c.getContext('2d')!; g.scale(k, k); g.drawImage(img, 0, 0);
      c.toBlob((b) => { URL.revokeObjectURL(url); b ? res(b) : rej(new Error('png')); }, 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('svg')); };
    img.src = url;
  });
}

function ArchPreview() {
  const s = useStore(); const p = s.project!; const ix = idx();
  const [view, setView] = useState<ViewKind>(s.schemaView === 'physical' ? 'general' : s.schemaView);
  const [scope, setScope] = useState<string>(s.schemaScope.harnessId ? 'h:' + s.schemaScope.harnessId : s.schemaScope.subsystemId ? 's:' + s.schemaScope.subsystemId : '');
  const sc = scope.startsWith('h:') ? { harnessId: scope.slice(2) } : scope.startsWith('s:') ? { subsystemId: scope.slice(2) } : {};
  const scene = useMemo(() => buildScene(p, view, sc), [p.modelRev, view, scope, JSON.stringify(p.layout)]);
  const title = `${p.name} — ${VIEW_LABEL[view]}${scope ? ' · ' + (scope.startsWith('h:') ? p.harnesses[scope.slice(2)]?.code : p.subsystems[scope.slice(2)]?.name) : ''}`;
  const svg = useMemo(() => sceneToSvg(scene, { forExport: true, title, fontFace: fontFaceCss() }), [scene, title]);
  const base = `architecture-${view}`;
  const png = async () => {
    try { const b = await svgToPng(svg); downloadBlob(b, base + '.png'); toast(`PNG indirildi: ${base}.png`); } catch { toast('PNG oluşturulamadı.', 'err'); }
  };
  const copy = async () => {
    try {
      const b = await svgToPng(svg);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]);
      toast('Görsel panoya kopyalandı. Word/PowerPoint’te Ctrl+V ile yapıştırın.');
    } catch { await png(); toast('Tarayıcı panoya görsel yazmaya izin vermedi; PNG olarak indirildi.', 'warn'); }
  };
  const pdf = async () => {
    const bytes = await pagesToPdf([sceneToPage(scene, 'A3', title, `Kaynak model ${modelHash(p)} · ${today()}`)], { title, creationDate: new Date() });
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), base + '.pdf');
    toast(`PDF indirildi: ${base}.pdf`);
  };
  return (
    <div class="preview" role="dialog" aria-modal="true" aria-label="Architecture çıktı önizlemesi">
      <header class="top">
        <b style="font-size:16px">Architecture çıktı</b>
        <div class="seg" role="group" aria-label="Görünüm">{(['general', 'comm', 'power', 'ground', 'physical'] as ViewKind[]).map((v) => <button aria-pressed={view === v} onClick={() => setView(v)}>{VIEW_LABEL[v]}</button>)}</div>
        <select aria-label="Kapsam" value={scope} onChange={(e) => setScope((e.target as HTMLSelectElement).value)} class="sel-sm">
          <option value="">Tüm proje</option>
          {Object.values(p.subsystems).map((x) => <option value={'s:' + x.id}>Alt sistem: {x.name}</option>)}
          {ix.harnesses.map((h) => <option value={'h:' + h.id}>Kablaj: {h.code}</option>)}
        </select>
        <div class="spacer" />
        <button class="btn primary" onClick={copy} title="Dokümana yapıştırmak için yüksek çözünürlüklü PNG'yi panoya kopyalar">Görseli kopyala</button>
        <button class="btn" onClick={() => { downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), base + '.svg'); toast(`SVG indirildi: ${base}.svg`); }}>SVG</button>
        <button class="btn" onClick={png}>PNG</button>
        <button class="btn" onClick={pdf}>PDF</button>
        <button class="btn" onClick={() => exportBom(null, 'xlsx')}>Proje BOM</button>
        <button class="btn ghost" onClick={() => set({ preview: null })}><Icon n="close" />Kapat</button>
      </header>
      <div class="pages" style="overflow:auto;padding:24px;display:flex;justify-content:center;align-items:flex-start">
        <div class="archwrap" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </div>
  );
}
