import { indexOf, natCmp } from '../model/index';
import { formatLength, modelHash } from '../model/project';
import { CatalogPart, HarnessEnd, Id, KIND_LABEL, Project, Wire } from '../model/types';
import { effectiveStatus, openItems } from '../rules/production';
import { MeasureMm, Page, PAPER, PaperSize, Prim, PT_TO_MM } from './display';

export interface SheetOptions { paper: PaperSize; generatedAt?: string; appVersion?: string }
export interface SheetResult { pages: Page[]; wireIndex: Record<Id, { page: number }>; branchIndex: Record<Id, { page: number }>; status: string; warnings: string[]; fontMinPt: number }

const TOTAL = '\u0000N';
const BODY = 8; // pt — çizim etiketleri ve tablo için alt sınır
const SMALL = 7; // pt — yalnız title block alt başlıkları
const GRAY = '#555555';

class B {
  prims: Prim[] = [];
  refs: Page['refs'] = {};
  minPt = 99;
  constructor(readonly m: MeasureMm) {}
  text(x: number, y: number, s: string, pt = BODY, o: { bold?: boolean; anchor?: 'start' | 'middle' | 'end'; c?: string; ref?: string; maxW?: number } = {}) {
    let str = s;
    if (o.maxW && this.m(str, pt, o.bold) > o.maxW) {
      while (str.length > 1 && this.m(str + '…', pt, o.bold) > o.maxW) str = str.slice(0, -1);
      str += '…';
    }
    this.prims.push({ t: 'text', x, y, s: str, pt, bold: o.bold, anchor: o.anchor, c: o.c, ref: o.ref });
    if (str.trim()) this.minPt = Math.min(this.minPt, pt);
    if (o.ref) {
      const w = this.m(str, pt, o.bold), h = pt * PT_TO_MM;
      const x0 = o.anchor === 'middle' ? x - w / 2 : o.anchor === 'end' ? x - w : x;
      this.ref(o.ref, { x: x0, y: y - h * 0.8, w, h });
    }
    return this.m(str, pt, o.bold);
  }
  ref(ref: string, r: { x: number; y: number; w: number; h: number }) { (this.refs[ref] ??= []).push(r); }
  line(x1: number, y1: number, x2: number, y2: number, w = 0.25, dash?: number[], c?: string) { this.prims.push({ t: 'line', x1, y1, x2, y2, w, dash, c }); }
  rect(x: number, y: number, w: number, h: number, o: { lw?: number; fill?: string; stroke?: string; dash?: number[] } = {}) { this.prims.push({ t: 'rect', x, y, w, h, ...o }); }
  circle(cx: number, cy: number, r: number, o: { lw?: number; fill?: string; stroke?: string } = {}) { this.prims.push({ t: 'circle', cx, cy, r, ...o }); }
  wrap(s: string, pt: number, w: number, bold = false): string[] {
    const words = s.split(/(\s+|(?<=,))/).filter((x) => x !== '');
    const lines: string[] = []; let cur = '';
    for (const wd of words) {
      const cand = cur + wd;
      if (this.m(cand.trimEnd(), pt, bold) <= w || !cur) cur = cand;
      else { lines.push(cur.trim()); cur = wd.trimStart(); }
      while (this.m(cur, pt, bold) > w && cur.length > 1) { // tek kelime sığmıyorsa böl
        let k = cur.length; while (k > 1 && this.m(cur.slice(0, k), pt, bold) > w) k--;
        lines.push(cur.slice(0, k)); cur = cur.slice(k);
      }
    }
    if (cur.trim()) lines.push(cur.trim());
    return lines.length ? lines : [''];
  }
}
const union = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const lh = (pt: number) => pt * PT_TO_MM * 1.45;

interface Ctx {
  p: Project; hId: Id; paper: PaperSize; W: number; H: number; L: number; R: number; T: number; Bt: number;
  m: MeasureMm; total: () => number; opts: SheetOptions; status: string;
}

function titleBlock(b: B, c: Ctx, pageNo: number, subtitle: string) {
  const { p, L, R, T } = c;
  const h = p.harnesses[c.hId];
  const th = 17;
  b.rect(L, T, R - L, th, { lw: 0.5 });
  const cells: [string, string, number, boolean?][] = [
    ['PROJE', `${p.name} · ${p.number}`, 0.24],
    ['HARNESS', `${h.code} — ${h.name}`, 0.2],
    ['PARÇA NO', h.partNumber || 'GİRİLMEDİ', 0.13],
    ['SHEET NO', h.drawingNo || '—', 0.13],
    ['REV', h.revision || p.revision, 0.05],
    ['DURUM', c.status, 0.1, true],
    ['SAYFA', `${pageNo} / ${TOTAL}`, 0.07],
    ['ÖLÇEK', 'ÖLÇEKSİZ', 0.08],
  ];
  let x = L;
  const logoW = p.settings.logoDataUrl ? 28 : 0;
  if (logoW) { b.prims.push({ t: 'image', x: x + 1.5, y: T + 1.5, w: logoW - 3, h: th - 3, dataUrl: p.settings.logoDataUrl! }); b.line(x + logoW, T, x + logoW, T + th, 0.25); x += logoW; }
  const avail = R - L - logoW;
  cells.forEach(([cap, val, frac, strong], i) => {
    const w = avail * frac;
    if (i > 0) b.line(x, T, x, T + th, 0.25);
    b.text(x + 1.8, T + 4.2, cap, SMALL, { c: GRAY });
    const lines = b.wrap(val, 9, w - 3.6, true).slice(0, 2);
    lines.forEach((ln, k) => b.text(x + 1.8, T + 9.6 + k * 4.3, ln, 9, { bold: true, c: strong && c.status === 'TASLAK' ? '#8A5200' : '#000', maxW: w - 3.6 }));
    x += w;
  });
  // kaynak satırı
  const cat = [...new Set(Object.values(p.catalog).map((x) => x.catalogPackage || x.source.document))].slice(0, 3).join(', ') || 'yok';
  const info = `Kaynak model ${modelHash(p)} · model rev ${p.modelRev} · katalog: ${cat} · kural paketi ${p.rulePack.id} v${p.rulePack.version} · ${c.opts.generatedAt ?? ''} · Demet ${c.opts.appVersion ?? ''}`;
  b.text(L, T + th + 4, info, SMALL, { c: GRAY, maxW: (R - L) * 0.72 });
  b.text(R, T + th + 4, subtitle, BODY, { anchor: 'end', bold: true });
  return T + th + 8;
}

function partOf(p: Project, id?: Id): CatalogPart | undefined { return id ? p.catalog[id] : undefined; }

function endPins(p: Project, hId: Id, e: HarnessEnd) {
  const idx = indexOf(p);
  const rows: { cavity: string; wire: Wire; signal: string; other: string }[] = [];
  for (const w of idx.wiresOfHarness(hId)) for (const [me, ot] of [[w.a, w.b], [w.b, w.a]] as const) {
    if (me.kind === 'pin' && me.connectorId === e.connectorId) rows.push({ cavity: p.pins[me.pinId].cavity, wire: w, signal: p.pins[me.pinId].signal, other: idx.endPath(ot) });
  }
  return rows.sort((a, b) => natCmp(a.cavity, b.cavity));
}

function drawFace(b: B, c: Ctx, part: CatalogPart, x: number, y: number, size: number, used: Map<string, number>) {
  const face = part.face!;
  const xs = face.cavities.map((q) => q.x), ys = face.cavities.map((q) => q.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, 1);
  const sc = Math.min((size - 10) / span, 7);
  const fh = (maxY - minY) * sc + 16;
  const cx = x + size / 2;
  b.rect(x, y, size, fh, { lw: 0.35 });
  const r = Math.max(1.6, Math.min(2.6, sc * 0.4));
  // anahtar işareti (üst kenar ortası, dolu üçgen)
  b.prims.push({ t: 'poly', pts: [[cx - 2, y], [cx + 2, y], [cx, y + 2.5]], lw: 0.25, fill: '#000000', closed: true });
  for (const q of face.cavities) {
    const px = cx + (q.x - (minX + maxX) / 2) * sc, py = y + 6 + (q.y - minY) * sc;
    const wn = used.get(q.cavity);
    b.circle(px, py, r, { lw: 0.25, fill: wn ? '#000000' : undefined });
    b.text(px, py + r + 2.9, q.cavity, BODY, { anchor: 'middle' });
  }
  const view = face.view === 'mating' ? 'Eşleşme yüzünden bakış' : 'Kablo giriş (arka) yüzünden bakış';
  b.text(x + size + 2, y + 4, view, BODY, { bold: true });
  b.text(x + size + 2, y + 4 + lh(BODY), `${part.partNumber} rev ${part.revision}`, BODY, { c: GRAY });
  b.text(x + size + 2, y + 4 + 2 * lh(BODY), 'Üçgen: anahtar konumu', BODY, { c: GRAY });
  b.text(x + size + 2, y + 4 + 3 * lh(BODY), 'Dolu daire: kullanılan cavity', BODY, { c: GRAY });
  void c;
  return fh + 4;
}

/** Uç kutusu: başlık, cihaz/harness parçası, yüz (doğrulanmışsa) ve pin eşlemesi. */
function endBox(b: B, c: Ctx, e: HarnessEnd, label: string, x: number, y: number, w: number, maxH: number, full: boolean): { h: number; truncated: number } {
  const { p } = c;
  const idx = indexOf(p);
  const con = p.connectors[e.connectorId];
  const dev = partOf(p, con.catalogPartId);
  const mate = partOf(p, e.matingPartId ?? con.matingPartId);
  let yy = y + 5;
  b.rect(x, y, w, 1, { fill: '#000', lw: 0 });
  b.text(x + 2, yy + 1, `${label} · ${e.branchCode} · ${e.harnessLabel ?? ''}`, 10, { bold: true, ref: e.id });
  yy += 5.5;
  b.text(x + 2, yy, `Cihaz: ${idx.connectorPath(con.id)}  ${dev ? dev.partNumber : '(cihaz parça no yok)'}`, BODY, { maxW: w - 4 });
  yy += lh(BODY);
  b.text(x + 2, yy, `Harness side: ${mate ? `${mate.partNumber} rev ${mate.revision}` : 'MATING PART SEÇİLMEDİ'}`, BODY, { maxW: w - 4, bold: !mate, c: mate ? '#000' : '#A61B2B' });
  yy += lh(BODY);
  const rows = endPins(p, c.hId, e);
  const used = new Map(rows.map((r) => [r.cavity, r.wire.number]));
  if (mate?.face && mate.verification.face === 'verified' && mate.verification.partNumber === 'verified') {
    yy += 1;
    yy += drawFace(b, c, mate, x + 2, yy, Math.min(42, w * 0.5), used);
  } else {
    b.text(x + 2, yy, 'Yüz görünümü yok: doğrulanmış parça yüzü bulunmadı. Aşağıdaki pin listesini kullanın.', BODY, { c: '#8A5200', maxW: w - 4 });
    yy += lh(BODY);
  }
  // pin eşleme tablosu
  yy += 1;
  const cols = [w * 0.14, w * 0.18, w * 0.34, w * 0.34];
  const heads = ['Cavity', 'Wire', 'Sinyal', 'Karşı uç'];
  let cx = x;
  b.line(x, yy - 3.4, x + w, yy - 3.4, 0.2);
  heads.forEach((hd, i) => { b.text(cx + 1.2, yy, hd, BODY, { bold: true }); cx += cols[i]; });
  yy += 1.4; b.line(x, yy, x + w, yy, 0.2); yy += 3.4;
  const rowH = lh(BODY);
  const avail = Math.floor((y + maxH - yy) / rowH);
  const n = full ? rows.length : Math.min(rows.length, Math.max(0, avail));
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    const code = idx.wireCode(r.wire);
    cx = x;
    const vals = [r.cavity, code, r.signal, r.other];
    vals.forEach((v, k) => { b.text(cx + 1.2, yy, v, BODY, { maxW: cols[k] - 2, ref: k === 1 ? r.wire.id : undefined, bold: k === 1 }); cx += cols[k]; });
    yy += rowH;
  }
  const trunc = rows.length - n;
  if (trunc > 0) { b.text(x + 1.2, yy, `+${trunc} satır: Uç detayları sayfasına bakın`, BODY, { c: GRAY }); yy += rowH; }
  b.rect(x, y, w, yy - y, { lw: 0.35 });
  return { h: yy - y, truncated: trunc };
}

interface Col { key: string; title: string; min: number; flex: number }

function wireRows(c: Ctx) {
  const { p } = c;
  const idx = indexOf(p);
  return idx.wiresOfHarness(c.hId).map((w) => {
    const ba = idx.branchOf(c.hId, w.a), bb = idx.branchOf(c.hId, w.b);
    const net = p.nets[w.netId];
    return {
      wire: w,
      cells: {
        no: idx.wireCode(w), a: idx.endPath(w.a), da: ba?.branchCode ?? (w.a.kind === 'splice' ? 'SP' : '—'),
        b: idx.endPath(w.b), db: bb?.branchCode ?? (w.b.kind === 'splice' ? 'SP' : '—'),
        net: net?.label ?? '?', kind: KIND_LABEL[net?.kind ?? 'unknown'], type: w.wireType || 'AÇIK', gauge: w.gauge || 'AÇIK', color: w.color || 'AÇIK',
        len: formatLength(w.lengthMm ?? null) + (w.lengthSource ? ` (${w.lengthSource})` : ''),
      } as Record<string, string>,
    };
  });
}

function wireTable(b: B, c: Ctx, rows: ReturnType<typeof wireRows>, x: number, y: number, w: number, maxY: number, start: number): number {
  const cols: Col[] = [
    { key: 'no', title: 'Wire No', min: 14, flex: 0 }, { key: 'a', title: 'A ucu', min: 22, flex: 1 }, { key: 'da', title: 'Branch', min: 8, flex: 0 },
    { key: 'b', title: 'B ucu', min: 22, flex: 1 }, { key: 'db', title: 'Branch', min: 8, flex: 0 }, { key: 'net', title: 'Net / sinyal', min: 20, flex: 2 },
    { key: 'kind', title: 'Tür', min: 14, flex: 0 }, { key: 'type', title: 'Wire type', min: 16, flex: 1 }, { key: 'gauge', title: 'Gauge', min: 10, flex: 0 },
    { key: 'color', title: 'Renk', min: 10, flex: 0 }, { key: 'len', title: 'Cut length', min: 14, flex: 1 },
  ];
  // içerik genişliği (ilk 200 satırdan)
  const need = cols.map((col) => Math.max(b.m(col.title, BODY, true), ...rows.slice(0, 200).map((r) => b.m(r.cells[col.key], BODY, col.key === 'no'))) + 2.6);
  const widths = need.map((n, i) => Math.max(cols[i].min, n));
  let sum = widths.reduce((s, v) => s + v, 0);
  if (sum > w) { // esnek sütunları daralt, metin sarılır
    const flexTotal = cols.reduce((s, col, i) => s + (col.flex ? widths[i] : 0), 0);
    const fixed = sum - flexTotal;
    const k = Math.max(0.2, (w - fixed) / flexTotal);
    cols.forEach((col, i) => { if (col.flex) widths[i] = Math.max(col.min, widths[i] * k); });
    sum = widths.reduce((s, v) => s + v, 0);
  }
  if (sum < w) { const extra = (w - sum) / cols.filter((x) => x.flex).length; cols.forEach((col, i) => { if (col.flex) widths[i] += extra; }); }
  const rowH = lh(BODY);
  let yy = y;
  b.rect(x, yy, w, rowH + 1.2, { fill: '#EEEEEE', lw: 0 });
  let cx = x;
  cols.forEach((col, i) => { b.text(cx + 1.3, yy + rowH - 0.6, col.title, BODY, { bold: true }); cx += widths[i]; });
  yy += rowH + 1.2;
  b.line(x, yy, x + w, yy, 0.35);
  let i = start;
  for (; i < rows.length; i++) {
    const r = rows[i];
    const lines = cols.map((col, k) => b.wrap(r.cells[col.key], BODY, widths[k] - 2.4, col.key === 'no'));
    const nl = Math.max(...lines.map((l) => l.length));
    const hgt = nl * rowH + 0.8;
    if (yy + hgt > maxY) break;
    if (i % 2 === 1) b.rect(x, yy, w, hgt, { fill: '#F5F5F5', lw: 0 });
    cx = x;
    cols.forEach((col, k) => {
      lines[k].forEach((ln, li) => b.text(cx + 1.3, yy + rowH * (li + 1) - 0.6, ln, BODY, { bold: col.key === 'no', ref: col.key === 'no' ? r.wire.id : undefined, c: ln === 'AÇIK' ? '#8A5200' : '#000' }));
      cx += widths[k];
    });
    yy += hgt;
    b.line(x, yy, x + w, yy, 0.12, undefined, '#999999');
  }
  cx = x;
  for (let k = 0; k <= cols.length; k++) { b.line(cx, y, cx, yy, 0.15, undefined, '#777777'); cx += widths[k] ?? 0; }
  b.rect(x, y, w, yy - y, { lw: 0.35 });
  return i;
}

function frame(b: B, c: Ctx) { b.rect(c.L - 3, c.T - 3, c.R - c.L + 6, c.Bt - c.T + 6, { lw: 0.6 }); }

export function buildHarnessSheet(p: Project, harnessId: Id, m: MeasureMm, opts: SheetOptions): SheetResult {
  const idx = indexOf(p);
  const h = p.harnesses[harnessId];
  const { w: W, h: H } = PAPER[opts.paper];
  const margin = opts.paper === 'A3' ? 13 : 10;
  const pages: B[] = [];
  const status = effectiveStatus(p, harnessId).status;
  const ctx: Ctx = { p, hId: harnessId, paper: opts.paper, W, H, L: margin, R: W - margin, T: margin, Bt: H - margin, m, total: () => pages.length, opts, status };
  const ends = idx.endsOf(harnessId);
  const splices = idx.splicesOf(harnessId);
  const rows = wireRows(ctx);
  const warnings: string[] = [];
  const wireIndex: SheetResult['wireIndex'] = {}, branchIndex: SheetResult['branchIndex'] = {};
  const twoEnded = ends.length === 2 && splices.length === 0;
  const anyLength = ends.some((e) => e.branchLengthMm !== null && e.branchLengthMm !== undefined);
  const items = openItems(p, harnessId);

  // --- Sayfa 1
  const b1 = new B(m); pages.push(b1);
  frame(b1, ctx);
  let y = titleBlock(b1, ctx, 1, twoEnded ? 'Main sheet · iki uçlu' : `Main sheet · ${ends.length} branch, ${splices.length} splice`);
  const L = ctx.L, R = ctx.R;
  const detailEnds: HarnessEnd[] = [];
  if (twoEnded) {
    const boxW = opts.paper === 'A3' ? 128 : 96;
    const [ea, eb] = ends;
    const y0 = y + 2;
    // tablo için gereken yükseklik ayrıldıktan sonra kalan alan uç kutularına verilir
    const tableH = (rows.length + 1) * lh(BODY) + 4 + rows.length * 0.8;
    const maxBoxH = Math.max(60, ctx.Bt - 4 - tableH - y0 - 6);
    const ra = endBox(b1, ctx, ea, 'UÇ A', L, y0, boxW, maxBoxH, false);
    const rb = endBox(b1, ctx, eb, 'UÇ B', R - boxW, y0, boxW, maxBoxH, false);
    if (ra.truncated) detailEnds.push(ea); if (rb.truncated) detailEnds.push(eb);
    branchIndex[ea.id] = { page: 1 }; branchIndex[eb.id] = { page: 1 };
    // demet
    const by = y0 + 14;
    const x1 = L + boxW, x2 = R - boxW;
    b1.rect(x1, by - 1.6, x2 - x1, 3.2, { fill: '#D9D9D9', lw: 0.4 });
    b1.line(x1, by - 6, x1, by + 6, 0.35); b1.line(x2, by - 6, x2, by + 6, 0.35);
    b1.text((x1 + x2) / 2, by - 4, `${h.code} · ${rows.length} wire`, 10, { anchor: 'middle', bold: true, ref: h.id });
    const len = ea.branchLengthMm ?? eb.branchLengthMm;
    if (anyLength && len !== null && len !== undefined) {
      const src = ea.lengthSource || eb.lengthSource || 'kaynak belirtilmedi';
      b1.line(x1, by + 8, x2, by + 8, 0.25);
      arrow(b1, x1, by + 8, 1); arrow(b1, x2, by + 8, -1);
      b1.text((x1 + x2) / 2, by + 12, `${formatLength(len)} (${src})`, BODY, { anchor: 'middle' });
    } else {
      b1.text((x1 + x2) / 2, by + 9, 'ÖLÇEKSİZ · fiziksel boy verilmemiş', BODY, { anchor: 'middle', c: '#8A5200' });
    }
    b1.text(x1 + 2, by + 18, '< UÇ A', BODY, { c: GRAY });
    b1.text(x2 - 2, by + 18, 'UÇ B >', BODY, { anchor: 'end', c: GRAY });
    // açık üretim maddeleri özeti
    let oy = by + 26;
    if (items.length) {
      b1.text(x1 + 2, oy, `Açık üretim maddeleri (${items.length}):`, BODY, { bold: true, c: '#8A5200' });
      for (const it of items.slice(0, 6)) { oy += lh(BODY); b1.text(x1 + 4, oy, '• ' + it.text, BODY, { maxW: x2 - x1 - 6 }); }
      if (items.length > 6) { oy += lh(BODY); b1.text(x1 + 4, oy, `… ve ${items.length - 6} madde daha (önizlemede listelenir)`, BODY, { c: GRAY }); }
    }
    y = Math.max(y0 + ra.h, y0 + rb.h, oy) + 6;
  } else {
    // Dallı: ana güzergâh
    const LEG = 10;
    const legH = LEG + 5 + 6 + 6 * lh(BODY) + 3;
    const trunkY = y + legH + 2;
    const tx1 = L + 8, tx2 = R - 8;
    const n = Math.max(1, ends.length);
    const slot = (tx2 - tx1) / n;
    b1.rect(tx1, trunkY - 1.8, tx2 - tx1, 3.6, { fill: '#D9D9D9', lw: 0.4 });
    b1.text(tx1, trunkY - 3.2, `${h.code} · ${rows.length} wire`, 9, { bold: true, ref: h.id, maxW: slot / 2 - 6 });
    const boxW = Math.min(slot - 4, opts.paper === 'A3' ? 82 : 66);
    const pos = new Map<Id, number>();
    ends.forEach((e, i) => {
      const x = tx1 + slot * (i + 0.5);
      pos.set(e.id, x);
      const up = i % 2 === 0;
      const legEnd = up ? trunkY - LEG : trunkY + LEG;
      b1.line(x, trunkY, x, legEnd, 1.4, undefined, '#777777');
      // çağrı balonu
      const cy = up ? legEnd - 5 : legEnd + 5;
      b1.circle(x, cy, 4.6, { lw: 0.45, fill: '#FFFFFF' });
      b1.text(x, cy + 1.3, e.branchCode, 10, { anchor: 'middle', bold: true, ref: e.id });
      branchIndex[e.id] = { page: 1 };
      // kompakt uç kutusu
      const con = p.connectors[e.connectorId];
      const mate = partOf(p, e.matingPartId ?? con.matingPartId);
      const ws = endPins(p, harnessId, e);
      const lines: { s: string; bold?: boolean; c?: string }[] = [
        { s: `${e.harnessLabel ?? ''} / ${idx.connectorPath(con.id)}`, bold: true },
        { s: mate ? mate.partNumber : 'MATING PART SEÇİLMEDİ', c: mate ? '#000' : '#A61B2B' },
        { s: `${ws.length} kontak · boy ${formatLength(e.branchLengthMm ?? null)}` },
      ];
      const wl = b1.wrap('Wire’lar: ' + ws.map((r) => idx.wireCode(r.wire)).join(', '), BODY, boxW - 3);
      const shown = wl.slice(0, 3);
      if (wl.length > 3) shown[2] = shown[2].replace(/,?\s*\S*$/, '') + ' … (Uç detayı)';
      const bh = (lines.length + shown.length) * lh(BODY) + 3;
      const bx = Math.max(L, Math.min(R - boxW, x - boxW / 2));
      const byTop = up ? cy - 6 - bh : cy + 6;
      b1.rect(bx, byTop, boxW, bh, { lw: 0.35, fill: '#FFFFFF' });
      let ly = byTop + lh(BODY);
      for (const ln of lines) { b1.text(bx + 1.5, ly, ln.s, BODY, { bold: ln.bold, c: ln.c, maxW: boxW - 3 }); ly += lh(BODY); }
      for (const ln of shown) { b1.text(bx + 1.5, ly, ln, BODY, { maxW: boxW - 3 }); ly += lh(BODY); }
      // wire numarası kutuda listelenir; vurgu için kutunun "Wire’lar" satırları işaretlenir
      for (const r of ws) b1.ref(r.wire.id, { x: bx + 0.5, y: byTop + (lines.length) * lh(BODY) + 1, w: boxW - 1, h: shown.length * lh(BODY) });
      detailEnds.push(e);
    });
    // splice'lar: bağlı uçların ortalaması; etiket genişliğine göre en az aralık, gerekirse kademeli satır
    const spl = splices.map((s) => {
      const ws = idx.wiresOfHarness(harnessId).filter((w) => (w.a.kind === 'splice' && w.a.spliceId === s.id) || (w.b.kind === 'splice' && w.b.spliceId === s.id));
      const xs: number[] = [];
      for (const w of ws) for (const e of [w.a, w.b]) { const be = idx.branchOf(harnessId, e); if (be && pos.has(be.id)) xs.push(pos.get(be.id)!); }
      const want = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : (tx1 + tx2) / 2;
      const text = ws.map((w) => idx.wireCode(w)).join(', ');
      return { s, ws, want, text, w: Math.max(b1.m(s.code, 9, true), Math.min(40, b1.m(text, BODY))) + 6, x: 0, row: 0 };
    }).sort((a, b) => a.want - b.want);
    const legs = [...pos.values()];
    let lastX = -Infinity, lastW = 0;
    for (const it of spl) {
      let x = Math.max(it.want, lastX + (lastW + it.w) / 2);
      const downLegs = legs.filter((_, i) => i % 2 === 1);
      for (let k = 0; k < 60 && (legs.some((lx) => Math.abs(lx - x) < 5) || downLegs.some((lx) => Math.abs(lx - x) < it.w / 2 + 6)); k++) x += 4;
      it.x = Math.min(tx2 - it.w / 2, x);
      lastX = it.x; lastW = it.w;
    }
    // sağ kenara sıkışanlar varsa kademeli satır
    spl.forEach((it, i) => { if (i > 0 && Math.abs(it.x - spl[i - 1].x) < (it.w + spl[i - 1].w) / 2) it.row = spl[i - 1].row ? 0 : 1; });
    for (const it of spl) {
      const x = it.x;
      b1.circle(x, trunkY, 2.2, { fill: '#000000' });
      b1.circle(x, trunkY, 3.4, { lw: 0.35 });
      const ty = trunkY + 8 + it.row * 11;
      b1.text(x, ty, it.s.code, 9, { anchor: 'middle', bold: true, ref: it.s.id });
      const wl = b1.wrap(it.text, BODY, it.w - 4);
      wl.slice(0, 2).forEach((ln, k) => b1.text(x, ty + 3.6 + k * lh(BODY), ln, BODY, { anchor: 'middle' }));
      for (const w of it.ws) b1.ref(w.id, { x: x - 4, y: trunkY - 4, w: 8, h: 8 });
    }
    const below = Math.max(legH, 8 + (spl.some((s) => s.row) ? 11 : 0) + 3 * lh(BODY));
    const legend = anyLength ? 'Boylar branch kayıtlarındaki kaynaklı değerlerdir.' : 'ÖLÇEKSİZ: fiziksel boy verilmemiş. Branch çağrıları (D) uç detay sayfalarına bağlanır.';
    b1.text(L, trunkY + below + 4, legend, BODY, { c: '#8A5200' });
    y = trunkY + below + 4 + lh(BODY);
    if (items.length) {
      b1.text(L, y, `Açık üretim maddeleri: ${items.length} (ilk: ${items[0].text})`, BODY, { c: '#8A5200', maxW: R - L });
      y += lh(BODY) + 2;
    }
  }
  // wire tablosu
  let next = wireTable(b1, ctx, rows, L, y, R - L, ctx.Bt - 2, 0);
  for (let i = 0; i < next; i++) wireIndex[rows[i].wire.id] = { page: 1 };
  while (next < rows.length) {
    const bp = new B(m); pages.push(bp);
    frame(bp, ctx);
    const pn = pages.length;
    let yy = titleBlock(bp, ctx, pn, 'Wire list (devam)');
    bp.text(L, yy, `Devam sayfası. Dallanma geometrisi ve çağrılar: Sayfa 1. Branch sütunu main sheetdaki çağrıyı gösterir.`, BODY, { c: GRAY });
    yy += 4;
    const start = next;
    next = wireTable(bp, ctx, rows, L, yy, R - L, ctx.Bt - 2, next);
    for (let i = start; i < next; i++) wireIndex[rows[i].wire.id] = { page: pn };
    if (next === start) { warnings.push('Wire tablosu satırı sayfaya sığmadı.'); break; }
  }
  // uç detay sayfaları
  if (detailEnds.length) {
    let bp: B | null = null; let yy = 0; let col = 0;
    const colW = (R - L - 8) / 2;
    for (const e of detailEnds) {
      const nRows = endPins(p, harnessId, e).length;
      const face = partOf(p, e.matingPartId ?? p.connectors[e.connectorId].matingPartId);
      const estH = 30 + nRows * lh(BODY) + (face?.face && face.verification.face === 'verified' ? 40 : 0);
      if (!bp || yy + estH > ctx.Bt - 4) {
        if (bp && col === 0) { col = 1; yy = yTop; }
        else {
          bp = new B(m); pages.push(bp); frame(bp, ctx); col = 0;
          yy = titleBlock(bp, ctx, pages.length, 'Uç detayları');
          bp.text(L, yy, 'Her uç main sheetdaki branch çağrısıyla eşleşir (Sayfa 1).', BODY, { c: GRAY });
          yy += 5; yTop = yy;
        }
      }
      const x = L + col * (colW + 8);
      const r = endBox(bp, ctx, e, `${e.branchCode} detayı (Sayfa 1 çağrısı)`, x, yy, colW, 9999, true);
      branchIndex[e.id] = branchIndex[e.id] ?? { page: pages.length };
      yy += r.h + 6;
    }
  }
  const fontMinPt = Math.min(...pages.map((pg) => pg.minPt));
  for (const pg of pages) for (const pr of pg.prims) if (pr.t === 'text' && pr.s.includes(TOTAL)) pr.s = pr.s.replace(TOTAL, String(pages.length));
  return {
    pages: pages.map((pg, i) => ({ wMm: W, hMm: H, prims: pg.prims, refs: pg.refs, title: `${h.code} sayfa ${i + 1}` })),
    wireIndex, branchIndex, status, warnings, fontMinPt,
  };
}
let yTop = 0;

function arrow(b: B, x: number, y: number, dir: 1 | -1) {
  b.prims.push({ t: 'poly', pts: [[x, y], [x + dir * 2.4, y - 1], [x + dir * 2.4, y + 1]], lw: 0.2, fill: '#000', closed: true });
}
