// Teknik resim çizim yardımcıları: sayfa çizim listesi oluşturucu (B), balon, kutulu not numarası, ölçü çizgisi.
import { MeasureMm, Page, Prim, PT_TO_MM } from './display';

export const BODY = 8; // pt — çizim etiketleri ve tablo için alt sınır
export const SMALL = 7; // pt — yalnız gri alt başlıklar (title block, tablo başlıklarının İngilizce satırı)
export const GRAY = '#555555';
export const WARN = '#8A5200';
export const ERR = '#A61B2B';
export const FILL = '#D9D9D9';

export interface Rect { x: number; y: number; w: number; h: number }

export const lh = (pt: number) => pt * PT_TO_MM * 1.45;

export class B {
  prims: Prim[] = [];
  refs: Page['refs'] = {};
  minPt = 99;
  constructor(readonly m: MeasureMm) {}
  text(x: number, y: number, s: string, pt = BODY, o: { bold?: boolean; anchor?: 'start' | 'middle' | 'end'; c?: string; ref?: string; maxW?: number; rot?: 90 } = {}) {
    let str = s;
    if (o.maxW && this.m(str, pt, o.bold) > o.maxW) {
      while (str.length > 1 && this.m(str + '…', pt, o.bold) > o.maxW) str = str.slice(0, -1);
      str += '…';
    }
    this.prims.push({ t: 'text', x, y, s: str, pt, bold: o.bold, anchor: o.anchor, c: o.c, ref: o.ref, rot: o.rot });
    if (str.trim()) this.minPt = Math.min(this.minPt, pt);
    if (o.ref && !o.rot) {
      const w = this.m(str, pt, o.bold), h = pt * PT_TO_MM;
      const x0 = o.anchor === 'middle' ? x - w / 2 : o.anchor === 'end' ? x - w : x;
      this.ref(o.ref, { x: x0, y: y - h * 0.8, w, h });
    }
    return this.m(str, pt, o.bold);
  }
  ref(ref: string, r: Rect) { (this.refs[ref] ??= []).push(r); }
  line(x1: number, y1: number, x2: number, y2: number, w = 0.25, dash?: number[], c?: string) { this.prims.push({ t: 'line', x1, y1, x2, y2, w, dash, c }); }
  rect(x: number, y: number, w: number, h: number, o: { lw?: number; fill?: string; stroke?: string; dash?: number[] } = {}) { this.prims.push({ t: 'rect', x, y, w, h, ...o }); }
  circle(cx: number, cy: number, r: number, o: { lw?: number; fill?: string; stroke?: string } = {}) { this.prims.push({ t: 'circle', cx, cy, r, ...o }); }
  image(x: number, y: number, w: number, h: number, dataUrl: string) { this.prims.push({ t: 'image', x, y, w, h, dataUrl }); }
  pdf(x: number, y: number, w: number, h: number, data: string, name: string) { this.prims.push({ t: 'pdf', x, y, w, h, data, name }); }
  poly(pts: [number, number][], o: { lw?: number; fill?: string; closed?: boolean } = {}) { this.prims.push({ t: 'poly', pts, lw: o.lw ?? 0.25, fill: o.fill, closed: o.closed }); }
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
  /** Daire içinde BOM kalem numarası (balon). Lider çizgisi (lx, ly) noktasına gider. */
  balloon(cx: number, cy: number, n: number | string, leader?: [number, number]) {
    const r = 2.6;
    if (leader) {
      const dx = leader[0] - cx, dy = leader[1] - cy, d = Math.hypot(dx, dy);
      if (d > r) {
        this.line(cx + (dx / d) * r, cy + (dy / d) * r, leader[0], leader[1], 0.2);
        this.circle(leader[0], leader[1], 0.45, { fill: '#000000' });
      }
    }
    this.circle(cx, cy, r, { lw: 0.3, fill: '#FFFFFF' });
    this.text(cx, cy + 1.05, String(n), BODY, { anchor: 'middle', bold: true });
    return r;
  }
  /** Kutulu not numarası (not bayrağı). Sol üst köşe (x, y - 3.2). Genişliği döner. */
  flag(x: number, y: number, n: number) {
    const s = String(n);
    const w = Math.max(3.4, this.m(s, BODY, true) + 1.4);
    this.rect(x, y - 3.1, w, 3.8, { lw: 0.3, fill: '#FFFFFF' });
    this.text(x + w / 2, y - 0.2, s, BODY, { anchor: 'middle', bold: true });
    return w;
  }
  arrow(x: number, y: number, ux: number, uy: number, len = 2.4) {
    const px = -uy, py = ux;
    this.poly([[x, y], [x + ux * len + px * 0.85, y + uy * len + py * 0.85], [x + ux * len - px * 0.85, y + uy * len - py * 0.85]], { lw: 0.2, fill: '#000000', closed: true });
  }
  /** Yatay ölçü: uzatma çizgileri, oklar, ortada değer. */
  dimH(x1: number, x2: number, y: number, yFrom: number, label: string, c?: string) {
    this.line(x1, yFrom, x1, y + 1.2, 0.18); this.line(x2, yFrom, x2, y + 1.2, 0.18);
    this.line(x1, y, x2, y, 0.2);
    if (x2 - x1 > 6) { this.arrow(x1, y, 1, 0); this.arrow(x2, y, -1, 0); }
    const tw = this.m(label, BODY);
    this.rect((x1 + x2) / 2 - tw / 2 - 0.8, y - 3.2, tw + 1.6, 3.6, { fill: '#FFFFFF', lw: 0 });
    this.text((x1 + x2) / 2, y - 0.8, label, BODY, { anchor: 'middle', c });
  }
  /** Dikey ölçü: değer aşağıdan yukarı okunur. */
  dimV(x: number, y1: number, y2: number, xFrom: number, label: string, c?: string) {
    const dir = x >= xFrom ? 1 : -1;
    this.line(xFrom, y1, x + dir * 1.2, y1, 0.18); this.line(xFrom, y2, x + dir * 1.2, y2, 0.18);
    this.line(x, y1, x, y2, 0.2);
    if (Math.abs(y2 - y1) > 6) { const s = Math.sign(y2 - y1); this.arrow(x, y1, 0, s); this.arrow(x, y2, 0, -s); }
    const tw = this.m(label, BODY);
    const my = (y1 + y2) / 2;
    this.rect(x - 3.2, my - tw / 2 - 0.8, 3.6, tw + 1.6, { fill: '#FFFFFF', lw: 0 });
    this.text(x - 0.8, my, label, BODY, { anchor: 'middle', rot: 90, c });
  }
}

/** Basit tablo: başlık hücreleri (TR + gri EN alt satır), satırlar sarılır. Satır sığmazsa durur; çizilen son satır+1 döner. */
export interface TableCol { title: string; en?: string; w: number; bold?: boolean; ref?: (row: number) => string | undefined; c?: (v: string) => string | undefined }
export function table(b: B, x: number, y: number, cols: TableCol[], rows: string[][], maxY: number, start = 0, o: { headerAtBottom?: boolean } = {}): { next: number; y: number } {
  const rowH = lh(BODY);
  const W = cols.reduce((s, c) => s + c.w, 0);
  const headH = cols.some((c) => c.en) ? rowH * 2 : rowH + 1.2;
  const lines = (r: string[]) => cols.map((c, k) => b.wrap(r[k] ?? '', BODY, c.w - 2.4, c.bold));
  const header = (yy: number) => {
    b.rect(x, yy, W, headH, { fill: '#EEEEEE', lw: 0 });
    let cx = x;
    for (const c of cols) {
      b.text(cx + 1.2, yy + rowH - 0.6, c.title, BODY, { bold: true, maxW: c.w - 2 });
      if (c.en) b.text(cx + 1.2, yy + rowH * 2 - 1, c.en, SMALL, { c: GRAY, maxW: c.w - 2 });
      cx += c.w;
    }
    b.rect(x, yy, W, headH, { lw: 0.35 });
  };
  const drawRow = (r: string[], i: number, yy: number, ls: string[][], hgt: number) => {
    let cx = x;
    cols.forEach((c, k) => {
      ls[k].forEach((ln, li) => b.text(cx + 1.2, yy + rowH * (li + 1) - 0.6, ln, BODY, { bold: c.bold, ref: c.ref?.(i), c: c.c?.(ln) ?? (ln === 'AÇIK' ? WARN : '#000') }));
      cx += c.w;
    });
    b.line(x, yy + hgt, x + W, yy + hgt, 0.12, undefined, '#999999');
  };
  const vlines = (y0: number, y1: number) => { let cx = x; for (let k = 0; k <= cols.length; k++) { b.line(cx, y0, cx, y1, 0.15, undefined, '#777777'); cx += cols[k]?.w ?? 0; } b.rect(x, y0, W, y1 - y0, { lw: 0.35 }); };
  if (!o.headerAtBottom) {
    header(y);
    let yy = y + headH; let i = start;
    for (; i < rows.length; i++) {
      const ls = lines(rows[i]);
      const hgt = Math.max(...ls.map((l) => l.length)) * rowH + 0.8;
      if (yy + hgt > maxY) break;
      if (i % 2 === 1) b.rect(x, yy, W, hgt, { fill: '#F5F5F5', lw: 0 });
      drawRow(rows[i], i, yy, ls, hgt);
      yy += hgt;
    }
    vlines(y + headH, yy);
    return { next: i, y: yy };
  }
  // BOM düzeni: başlık altta, kalem 1 başlığın hemen üstünde, yukarı doğru büyür. y = alt kenar, maxY = üst sınır.
  const hy = y - headH;
  header(hy);
  let yy = hy; let i = start;
  for (; i < rows.length; i++) {
    const ls = lines(rows[i]);
    const hgt = Math.max(...ls.map((l) => l.length)) * rowH + 0.8;
    if (yy - hgt < maxY) break;
    yy -= hgt;
    if (i % 2 === 1) b.rect(x, yy, W, hgt, { fill: '#F5F5F5', lw: 0 });
    drawRow(rows[i], i, yy, ls, hgt);
  }
  if (yy < hy) vlines(yy, hy);
  return { next: i, y: yy };
}

/** Tablo yüksekliği (çizmeden). */
export function tableHeight(b: B, cols: TableCol[], rows: string[][]): number {
  const rowH = lh(BODY);
  const headH = cols.some((c) => c.en) ? rowH * 2 : rowH + 1.2;
  let h = headH;
  for (const r of rows) h += Math.max(...cols.map((c, k) => b.wrap(r[k] ?? '', BODY, c.w - 2.4, c.bold).length)) * rowH + 0.8;
  return h;
}

/** Halka dizilimi: n daire için merkezler (birim yarıçap aralığı `step`). */
export function ringLayout(n: number, step: number): [number, number][] {
  const out: [number, number][] = [];
  if (n <= 0) return out;
  if (n === 1) return [[0, 0]];
  // n küçükse tek halka, merkez boş
  if (n <= 6) {
    const r = n === 2 ? step / 2 : step * (n <= 4 ? 0.75 : 0.9);
    for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; out.push([r * Math.cos(a), r * Math.sin(a)]); }
    return out;
  }
  out.push([0, 0]);
  let k = 1;
  while (out.length < n) {
    const cap = 6 * k, left = n - out.length, cnt = Math.min(cap, left);
    for (let i = 0; i < cnt; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / cnt; out.push([k * step * Math.cos(a), k * step * Math.sin(a)]); }
    k++;
  }
  return out;
}
export const ringRadius = (pts: [number, number][]) => Math.max(0, ...pts.map(([x, y]) => Math.hypot(x, y)));
