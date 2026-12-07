import { MeasureMm, Page, PAPER, PaperSize, Prim, PT_TO_MM } from '../drawing/display';
import { indexOf } from '../model/index';
import { modelHash } from '../model/project';
import { Id, Project } from '../model/types';

export interface TestStep { no: number; kind: 'Süreklilik'; from: string; to: string; net: string; via: string; wires: string[]; branches: string[]; expected: string; limit: string; equipment: string; condition: string }
export interface CoverageRow { end: string; branch: string; cavity: string; signal: string; used: boolean; wire: string }
export interface TestPlan { harness: string; steps: TestStep[]; coverage: CoverageRow[]; branchCoverage: { branch: string; tested: boolean; steps: number[] }[]; unusedCount: number; scope: string }

const OPEN = 'AÇIK — kurum şablonu';

/** Seçili harness’ın fiziksel uç ve segmentlerinden test procedure. Limit ve teçhizat kurum şablonuyla belirlenir. */
export function buildTestPlan(p: Project, harnessId: Id, scope: 'all' | 'operational' | 'test' = 'all'): TestPlan {
  const idx = indexOf(p);
  const h = p.harnesses[harnessId];
  const wires = idx.wiresOfHarness(harnessId);
  const nets = [...new Set(wires.map((w) => w.netId))];
  const steps: TestStep[] = [];
  const pinScope = (id: Id) => scope === 'all' || (p.pins[id]?.scope ?? 'operational') === scope;
  for (const netId of nets) {
    const tr = idx.traceNet(netId);
    const pins = tr.pins.filter((id) => tr.wires.some((w) => w.harnessId === harnessId && [w.a, w.b].some((e) => e.kind === 'pin' && e.pinId === id))).filter(pinScope);
    if (pins.length < 2) continue;
    const root = pins[0];
    for (const other of pins.slice(1)) {
      const ws = tr.wires.filter((w) => w.harnessId === harnessId);
      const via = tr.splices.map((s) => `${h.code}/${p.splices[s]?.code}`).join(', ');
      const branches = [root, other].map((id) => { const c = p.pins[id].connectorId; return idx.endsOf(harnessId).find((e) => e.connectorId === c)?.branchCode ?? '?'; });
      steps.push({ no: steps.length + 1, kind: 'Süreklilik', from: idx.pinPath(root), to: idx.pinPath(other), net: p.nets[netId]?.label ?? '?', via: via || '—', wires: ws.map((w) => idx.wireCode(w)), branches, expected: OPEN, limit: OPEN, equipment: OPEN, condition: OPEN });
    }
  }
  const coverage: CoverageRow[] = [];
  for (const e of idx.endsOf(harnessId)) {
    for (const pin of idx.pins(e.connectorId)) {
      if (!pinScope(pin.id) && idx.wiresOfPin(pin.id).length) continue;
      const ws = idx.wiresOfPin(pin.id).filter((w) => w.harnessId === harnessId);
      coverage.push({ end: idx.connectorPath(e.connectorId), branch: e.branchCode, cavity: pin.cavity, signal: pin.signal, used: ws.length > 0, wire: ws.map((w) => idx.wireCode(w)).join(', ') });
    }
  }
  // Varsayılan: eksik (kullanılmayan) pinler önce
  coverage.sort((a, b) => Number(a.used) - Number(b.used));
  const branchCoverage = idx.endsOf(harnessId).map((e) => {
    const s = steps.filter((st) => st.branches.includes(e.branchCode)).map((st) => st.no);
    return { branch: `${e.branchCode} (${idx.connectorPath(e.connectorId)})`, tested: s.length > 0, steps: s };
  });
  return { harness: h.code, steps, coverage, branchCoverage, unusedCount: coverage.filter((c) => !c.used).length, scope: scope === 'all' ? 'İşletim + test bağlantıları' : scope === 'test' ? 'Yalnız test bağlantıları' : 'Yalnız işletim bağlantıları' };
}

export function testPlanCsv(tp: TestPlan): (string | number)[][] {
  return [
    ['Adım', 'Test tipi', 'Uç 1', 'Uç 2', 'Net', 'Splice', 'Wire’lar', 'Branch’ler', 'Beklenen sonuç', 'Limit', 'Teçhizat', 'Uygulama koşulu'],
    ...tp.steps.map((s) => [s.no, s.kind, s.from, s.to, s.net, s.via, s.wires.join(' '), s.branches.join(' '), s.expected, s.limit, s.equipment, s.condition]),
  ];
}

/** Test procedurenı PDF sayfalarına diz. */
export function testPlanPages(p: Project, tp: TestPlan, m: MeasureMm, paper: PaperSize = 'A4'): Page[] {
  const { w: W, h: H } = PAPER[paper];
  const L = 12, R = W - 12, T = 12, B = H - 12;
  const pages: Page[] = [];
  let pr: Prim[] = []; let y = 0;
  const lh = 8 * PT_TO_MM * 1.5;
  const newPage = (title: string) => {
    pr = []; pages.push({ wMm: W, hMm: H, prims: pr, refs: {}, title });
    pr.push({ t: 'rect', x: L - 3, y: T - 3, w: R - L + 6, h: B - T + 6, lw: 0.5 });
    pr.push({ t: 'text', x: L, y: T + 5, s: `${tp.harness} kablaj test prosedürü — TASLAK`, pt: 12, bold: true });
    pr.push({ t: 'text', x: R, y: T + 5, s: `${p.name} · ${p.number} rev ${p.revision} · model ${modelHash(p)} · sayfa ${pages.length}`, pt: 7, anchor: 'end', c: '#555555' });
    pr.push({ t: 'text', x: L, y: T + 11, s: `Kapsam: ${tp.scope}. Beklenen sonuç, test tipi limitleri, teçhizat ve uygulama koşulu kurumun onaylı şablonuyla belirlenir; bu taslakta açık bırakılmıştır.`, pt: 8, c: '#8A5200' });
    y = T + 19;
  };
  const cell = (x: number, s: string, w: number, bold = false, c?: string) => {
    let str = s; while (str.length > 1 && m(str, 8, bold) > w - 1.5) str = str.slice(0, -2) + '…';
    pr.push({ t: 'text', x: x + 0.8, y, s: str, pt: 8, bold, c });
  };
  const table = (title: string, heads: string[], widths: number[], rows: string[][], colorCol?: number) => {
    if (y + lh * 3 > B) newPage('devam');
    pr.push({ t: 'text', x: L, y, s: title, pt: 10, bold: true }); y += lh + 1;
    const header = () => { let x = L; pr.push({ t: 'rect', x: L, y: y - lh + 1, w: R - L, h: lh, fill: '#EEEEEE', lw: 0 }); heads.forEach((hd, i) => { cell(x, hd, widths[i] * (R - L), true); x += widths[i] * (R - L); }); y += lh; };
    header();
    for (const r of rows) {
      if (y > B - 2) { newPage('devam'); header(); }
      let x = L;
      r.forEach((v, i) => { cell(x, v, widths[i] * (R - L), i === 0, colorCol === i && v === 'EKSİK' ? '#A61B2B' : undefined); x += widths[i] * (R - L); });
      pr.push({ t: 'line', x1: L, y1: y + 1.2, x2: R, y2: y + 1.2, w: 0.1, c: '#AAAAAA' });
      y += lh;
    }
    y += 4;
  };
  newPage('Test');
  table(`Pin kapsaması — kullanılmayan ${tp.unusedCount} pin önce`, ['Uç', 'Branch', 'Pin yuvası', 'Sinyal', 'Durum', 'Wire'], [0.16, 0.08, 0.1, 0.3, 0.12, 0.24], tp.coverage.map((c) => [c.end, c.branch, c.cavity, c.signal, c.used ? 'kullanılıyor' : 'EKSİK', c.wire]), 4);
  table('Branch kapsaması', ['Branch', 'Test edildi', 'Adımlar'], [0.4, 0.2, 0.4], tp.branchCoverage.map((b) => [b.branch, b.tested ? 'evet' : 'HAYIR', b.steps.join(', ')]));
  table('Süreklilik adayları', ['Adım', 'Uç 1', 'Uç 2', 'Net', 'Splice', 'Wire’lar', 'Beklenen / limit'], [0.06, 0.15, 0.15, 0.17, 0.1, 0.17, 0.2], tp.steps.map((s) => [String(s.no), s.from, s.to, s.net, s.via, s.wires.join(' '), 'AÇIK']));
  return pages;
}
