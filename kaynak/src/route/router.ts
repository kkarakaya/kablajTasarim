// DOM'dan bağımsız dik açılı rotalayıcı. Izgara tabanlı A*, dönüş cezası, koridor doluluğu.
// Bağımsız iki güzergâh aynı doğrultuda aynı hücreyi paylaşamaz (pozitif uzunlukta çakışma yasak).

export interface Rect { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }
export interface RouteRequest { id: string; from: Pt; fromDir: 1 | -1; to: Pt; toDir: 1 | -1 }
export interface RouteResult { id: string; points: Pt[]; ok: boolean; attempts: number }

export const GRID = 8;

class Heap {
  private k: number[] = []; private v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  pop(): number {
    const k = this.k, v = this.v; const top = v[0]; const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0; const n = k.length;
      for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

export class Router {
  ox: number; oy: number; cols: number; rows: number;
  blocked: Uint8Array;
  /** Yatay/dikey doluluk: hücreyi kullanan güzergâh numarası+1 (0 boş) */
  occH: Int32Array; occV: Int32Array;
  routeNo = new Map<string, number>();
  private gBuf?: Float64Array; private pBuf?: Int32Array;

  constructor(bounds: Rect, obstacles: Rect[], readonly margin = 8) {
    this.ox = Math.floor(bounds.x / GRID) * GRID; this.oy = Math.floor(bounds.y / GRID) * GRID;
    this.cols = Math.ceil(bounds.w / GRID) + 2; this.rows = Math.ceil(bounds.h / GRID) + 2;
    const n = this.cols * this.rows;
    this.blocked = new Uint8Array(n); this.occH = new Int32Array(n); this.occV = new Int32Array(n);
    for (const r of obstacles) this.block(r);
  }
  cell(x: number, y: number) { return [Math.round((x - this.ox) / GRID), Math.round((y - this.oy) / GRID)] as const; }
  block(r: Rect) {
    const m = this.margin;
    const x0 = Math.max(0, Math.floor((r.x - m - this.ox) / GRID)), x1 = Math.min(this.cols - 1, Math.ceil((r.x + r.w + m - this.ox) / GRID));
    const y0 = Math.max(0, Math.floor((r.y - m - this.oy) / GRID)), y1 = Math.min(this.rows - 1, Math.ceil((r.y + r.h + m - this.oy) / GRID));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.blocked[y * this.cols + x] = 1;
  }

  /** İstek sırasıyla rotala. Başarısız olanlar `ok:false` ve düz ön izleme noktalarıyla döner. */
  route(reqs: RouteRequest[], stub = 3): RouteResult[] {
    const out: RouteResult[] = [];
    for (const r of reqs) if (!this.routeNo.has(r.id)) this.routeNo.set(r.id, this.routeNo.size + 1);
    // Port çıkışlarını (stub) baştan sahibine ayır: sonradan gelen hat başka bir portun çıkışını kapatamaz
    for (const r of reqs) {
      const no = this.routeNo.get(r.id)!;
      for (const [pt, dir] of [[r.from, r.fromDir], [r.to, r.toDir]] as const) {
        const [cx, cy] = this.cell(pt.x, pt.y);
        for (let k = 1; k <= stub; k++) { const x = cx + dir * k; if (x >= 0 && x < this.cols && cy >= 0 && cy < this.rows) { const i = cy * this.cols + x; if (!this.occH[i]) this.occH[i] = no; } }
      }
    }
    for (const r of reqs) {
      const no = this.routeNo.get(r.id)!;
      let res: Pt[] | null = null, attempts = 0;
      for (const relax of [0, 1]) {
        attempts++;
        res = this.astar(r, no, stub, relax === 1);
        if (res) break;
      }
      if (res) { this.occupy(res, no); out.push({ id: r.id, points: simplify(res), ok: true, attempts }); }
      else out.push({ id: r.id, points: [r.from, r.to], ok: false, attempts });
    }
    return out;
  }

  /** Önceden bulunmuş bir rotayı doluluğa işle (yeniden rotalamadan). */
  reserve(id: string, pts: Pt[]) {
    if (!this.routeNo.has(id)) this.routeNo.set(id, this.routeNo.size + 1);
    this.occupy(pts, this.routeNo.get(id)!);
  }
  private occupy(pts: Pt[], no: number) {
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = this.cell(pts[i - 1].x, pts[i - 1].y), [bx, by] = this.cell(pts[i].x, pts[i].y);
      if (ay === by) { for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) this.occH[ay * this.cols + x] = no; }
      else { for (let y = Math.min(ay, by); y <= Math.max(ay, by); y++) this.occV[y * this.cols + ax] = no; }
    }
  }

  private astar(r: RouteRequest, no: number, stub: number, relaxed: boolean): Pt[] | null {
    const C = this.cols, R = this.rows;
    const [fx0, fy] = this.cell(r.from.x, r.from.y), [tx0, ty] = this.cell(r.to.x, r.to.y);
    // Port çıkış kısa yolu (stub) kart dışına doğru
    const sx = fx0 + r.fromDir * stub, ex = tx0 + r.toDir * stub;
    if (sx < 0 || sx >= C || ex < 0 || ex >= C) return null;
    const free = (x: number, y: number) => x >= 0 && y >= 0 && x < C && y < R && !this.blocked[y * C + x];
    // stub hücreleri doluysa başka hat aynı port çıkışını kullanıyor demektir
    for (let k = 1; k <= stub; k++) {
      const a = this.occH[fy * C + fx0 + r.fromDir * k], b = this.occH[ty * C + tx0 + r.toDir * k];
      if ((a && a !== no) || (b && b !== no)) return null;
    }
    // durum = hücre*4 + yön (0:+x 1:-x 2:+y 3:-y)
    const N = C * R * 4;
    if (!this.gBuf) { this.gBuf = new Float64Array(N); this.pBuf = new Int32Array(N); }
    const g = this.gBuf.fill(Infinity);
    const prev = this.pBuf!.fill(-1);
    const heap = new Heap();
    const startDir = r.fromDir === 1 ? 0 : 1;
    const s0 = (fy * C + sx) * 4 + startDir;
    g[s0] = 0; heap.push(0, s0);
    const goalDir = r.toDir === 1 ? 1 : 0; // hedef stub'a girerken kart yönüne doğru hareket
    const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
    const turn = 6, cross = relaxed ? 1 : 4, near = relaxed ? 0 : 0.6;
    const h = (x: number, y: number) => Math.abs(x - ex) + Math.abs(y - ty);
    let found = -1, iter = 0;
    const maxIter = relaxed ? N : Math.min(N, 600000);
    while (heap.size && iter++ < maxIter) {
      const s = heap.pop();
      const cellIdx = s >> 2, d = s & 3;
      const x = cellIdx % C, y = (cellIdx / C) | 0;
      const gs = g[s];
      if (x === ex && y === ty) { found = s; break; }
      for (let nd = 0; nd < 4; nd++) {
        if ((d ^ 1) === nd && (d >> 1) === (nd >> 1)) continue; // geri dönüş yok
        const nx = x + DX[nd], ny = y + DY[nd];
        if (!free(nx, ny)) continue;
        const ni = ny * C + nx;
        const horiz = nd < 2;
        // aynı doğrultuda başka hat → yasak (çakışma)
        const occSame = horiz ? this.occH[ni] : this.occV[ni];
        if (occSame && occSame !== no) continue;
        // dönüş hücresi her iki doğrultuyu da kullanır
        if (nd !== d) {
          const curOther = horiz ? this.occH[cellIdx] : this.occV[cellIdx];
          if (curOther && curOther !== no) continue;
        }
        let c = 1 + (nd !== d ? turn : 0);
        const occOther = horiz ? this.occV[ni] : this.occH[ni];
        if (occOther && occOther !== no) c += cross;
        // komşu koridorda paralel hat varsa hafif ceza → boşluklu yerleşim
        if (near) {
          const side = horiz ? [ni - C, ni + C] : [ni - 1, ni + 1];
          for (const sIdx of side) if (sIdx >= 0 && sIdx < C * R && (horiz ? this.occH[sIdx] : this.occV[sIdx]) && (horiz ? this.occH[sIdx] : this.occV[sIdx]) !== no) c += near;
        }
        const ns = ni * 4 + nd;
        const ng = gs + c;
        if (ng < g[ns]) { g[ns] = ng; prev[ns] = s; heap.push(ng + h(nx, ny), ns); }
      }
    }
    if (found < 0) return null;
    // Hedefe hatalı yönden gelindiyse son dönüş stub'da olur; kabul edilir.
    void goalDir;
    const cells: Pt[] = [];
    for (let s = found; s >= 0; s = prev[s]) { const ci = s >> 2; cells.push({ x: ci % C, y: (ci / C) | 0 }); }
    cells.reverse();
    const toPt = (c: Pt) => ({ x: this.ox + c.x * GRID, y: this.oy + c.y * GRID });
    return [r.from, ...cells.map(toPt), r.to];
  }
}

export function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    if (out.length && out[out.length - 1].x === p.x && out[out.length - 1].y === p.y) continue;
    if (out.length >= 2) {
      const a = out[out.length - 2], b = out[out.length - 1];
      if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) { out[out.length - 1] = p; continue; }
    }
    out.push(p);
  }
  return out;
}

export interface Segment { routeId: string; a: Pt; b: Pt }
export function segments(routes: { id: string; points: Pt[] }[]): Segment[] {
  const s: Segment[] = [];
  for (const r of routes) for (let i = 1; i < r.points.length; i++) s.push({ routeId: r.id, a: r.points[i - 1], b: r.points[i] });
  return s;
}

/** Farklı güzergâhların aynı doğrultuda pozitif uzunlukta çakışma toplamı (px). */
export function overlapReport(routes: { id: string; points: Pt[] }[]): { total: number; pairs: { a: string; b: string; length: number }[] } {
  const segs = segments(routes);
  const pairs: { a: string; b: string; length: number }[] = [];
  let total = 0;
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.routeId === t.routeId) continue;
    let len = 0;
    if (s.a.y === s.b.y && t.a.y === t.b.y && s.a.y === t.a.y) len = ov(s.a.x, s.b.x, t.a.x, t.b.x);
    else if (s.a.x === s.b.x && t.a.x === t.b.x && s.a.x === t.a.x) len = ov(s.a.y, s.b.y, t.a.y, t.b.y);
    if (len > 0) { total += len; pairs.push({ a: s.routeId, b: t.routeId, length: len }); }
  }
  return { total, pairs };
}
const ov = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, Math.min(Math.max(a1, a2), Math.max(b1, b2)) - Math.max(Math.min(a1, a2), Math.min(b1, b2)));

/** Dik kesişim noktaları (köprü/boşluk çizimi için). */
export function crossings(routes: { id: string; points: Pt[] }[]): { at: Pt; over: string; under: string }[] {
  const segs = segments(routes), out: { at: Pt; over: string; under: string }[] = [];
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.routeId === t.routeId) continue;
    const sh = s.a.y === s.b.y, th = t.a.y === t.b.y;
    if (sh === th) continue;
    const H = sh ? s : t, V = sh ? t : s;
    const x = V.a.x, y = H.a.y;
    if (x > Math.min(H.a.x, H.b.x) && x < Math.max(H.a.x, H.b.x) && y > Math.min(V.a.y, V.b.y) && y < Math.max(V.a.y, V.b.y)) out.push({ at: { x, y }, over: V.routeId, under: H.routeId });
  }
  return out;
}

export function intersects(a: Rect, b: Rect) { return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h; }
export function segmentHitsRect(a: Pt, b: Pt, r: Rect): boolean {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  return x1 > r.x && x0 < r.x + r.w && y1 > r.y && y0 < r.y + r.h;
}
