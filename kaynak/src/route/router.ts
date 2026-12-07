// DOM'dan bağımsız dik açılı rotalayıcı. Izgara tabanlı A*, dönüş cezası, koridor doluluğu.
// Bağımsız iki güzergâh aynı doğrultuda aynı hücreyi paylaşamaz (pozitif uzunlukta çakışma yasak).

export interface Rect { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }
export interface RouteRequest {
  id: string; from: Pt; fromDir: 1 | -1; to: Pt; toDir: 1 | -1;
  /** Aynı demete ait hatlar yan yana toplanır (harness / tür) */ group?: string;
  /** Uç bir düğüm noktası (splice/hub): port çıkışı yok, hat noktaya dört yönden de girebilir */
  fromAny?: boolean; toAny?: boolean;
  /** Aynı düğüme bağlı hatlar (splice/hub kimliği): aynı hücreyi paylaşabilir, gövde (trunk) oluşur */
  family?: string;
}
export interface RouteResult { id: string; points: Pt[]; ok: boolean; attempts: number }

/** Varsayılan ızgara adımı (px). Snap açıkken sahne 16 px ızgarayla kurulur. */
export const GRID = 8;
/** Demet aralığı: aynı gruptaki paralel hatlar bu aralıkla yan yana gider (port aralığıyla aynı). */
export const BUNDLE_PITCH = 16;

/**
 * Maliyetler piksel eşdeğeri. Öncelik: kesişmeden git, sonra az dönüş, sonra kısa yol.
 *  turn  : her dönüş bu kadar ek yol gibi sayılır
 *  cross : bir kesişim bu kadar ek yol gibi sayılır (kesişimden kaçmak için en çok bu kadar dolanılır)
 *  near  : başka demetten hatla bitişik koridorda yürüme cezası (px / adım)
 *  bundle: aynı demetten hattın yanında yürürken adım indirimi (0..1)
 */
export interface RouteCost { turn: number; cross: number; near: number; bundle: number }
export const DEFAULT_COST: RouteCost = { turn: 128, cross: 160, near: 4, bundle: 0.25 };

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
  /** güzergâh numarası → demet grubu */
  private groups: (string | undefined)[] = [undefined];
  /** güzergâh numarası → düğüm ailesi */
  private fams: (string | undefined)[] = [undefined];
  private gBuf?: Float64Array; private pBuf?: Int32Array; private sBuf?: Uint32Array; private stamp = 0;

  constructor(bounds: Rect, obstacles: Rect[], readonly margin = 8, readonly grid = GRID, readonly cost: RouteCost = DEFAULT_COST) {
    const G = grid;
    this.ox = Math.floor(bounds.x / G) * G; this.oy = Math.floor(bounds.y / G) * G;
    this.cols = Math.ceil(bounds.w / G) + 2; this.rows = Math.ceil(bounds.h / G) + 2;
    const n = this.cols * this.rows;
    this.blocked = new Uint8Array(n); this.occH = new Int32Array(n); this.occV = new Int32Array(n);
    for (const r of obstacles) this.block(r);
  }
  cell(x: number, y: number) { return [Math.round((x - this.ox) / this.grid), Math.round((y - this.oy) / this.grid)] as const; }
  block(r: Rect) {
    const m = this.margin, G = this.grid;
    const x0 = Math.max(0, Math.floor((r.x - m - this.ox) / G)), x1 = Math.min(this.cols - 1, Math.ceil((r.x + r.w + m - this.ox) / G));
    const y0 = Math.max(0, Math.floor((r.y - m - this.oy) / G)), y1 = Math.min(this.rows - 1, Math.ceil((r.y + r.h + m - this.oy) / G));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.blocked[y * this.cols + x] = 1;
  }
  private no(id: string, group?: string, family?: string) {
    let n = this.routeNo.get(id);
    if (!n) { n = this.routeNo.size + 1; this.routeNo.set(id, n); }
    this.groups[n] = group;
    if (family !== undefined) this.fams[n] = family;
    return n;
  }
  private reserveStubs(r: RouteRequest, no: number, stub: number) {
    for (const [pt, dir, any] of [[r.from, r.fromDir, r.fromAny], [r.to, r.toDir, r.toAny]] as const) {
      if (any) continue;
      const [cx, cy] = this.cell(pt.x, pt.y);
      // stub hücresi iki doğrultuda da sahibine ayrılır: başka hat port çıkışının üzerinden dikey geçemez
      for (let k = 1; k <= stub; k++) { const x = cx + dir * k; if (x >= 0 && x < this.cols && cy >= 0 && cy < this.rows) { const i = cy * this.cols + x; if (!this.occH[i]) this.occH[i] = no; if (!this.occV[i]) this.occV[i] = no; } }
    }
  }

  /** İstek sırasıyla rotala. Başarısız olanlar `ok:false` ve düz ön izleme noktalarıyla döner. */
  route(reqs: RouteRequest[], stub = 3): RouteResult[] {
    const out: RouteResult[] = [];
    for (const r of reqs) this.no(r.id, r.group, r.family);
    // Port çıkışlarını (stub) baştan sahibine ayır: sonradan gelen hat başka bir portun çıkışını kapatamaz
    for (const r of reqs) this.reserveStubs(r, this.routeNo.get(r.id)!, stub);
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

  /**
   * Sök ve yeniden çiz: kesişimi olan güzergâhlar, diğer tüm hatlar yerindeyken tek tek yeniden aranır.
   * Yeni güzergâh yalnız daha az kesişim (eşitse daha az dönüş, eşitse daha kısa) veriyorsa kabul edilir.
   * Süre değil yeniden arama sayısı sınırlıdır: aynı girdi her makinede aynı sonucu verir (deterministik).
   */
  improve(reqs: RouteRequest[], results: RouteResult[], stub = 3, passes = 3, maxReroutes = 200): RouteResult[] {
    let reroutes = 0;
    const byId = new Map(results.map((r) => [r.id, r]));
    const reqOf = new Map(reqs.map((r) => [r.id, r]));
    for (let pass = 0; pass < passes; pass++) {
      const ok = [...byId.values()].filter((r) => r.ok);
      const cnt = new Map<string, number>();
      for (const c of crossings(ok)) { cnt.set(c.over, (cnt.get(c.over) ?? 0) + 1); cnt.set(c.under, (cnt.get(c.under) ?? 0) + 1); }
      const bad = [...cnt.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
      if (!bad.length) break;
      let changed = false;
      for (const id of bad) {
        if (reroutes >= maxReroutes) return reqs.map((r) => byId.get(r.id)!).filter(Boolean);
        const r = reqOf.get(id), old = byId.get(id);
        if (!r || !old?.ok) continue;
        const no = this.routeNo.get(id)!;
        const others = [...byId.values()].filter((x) => x.ok && x.id !== id);
        const score = (pts: Pt[]) => {
          const c = crossings([{ id, points: pts }, ...others]).filter((x) => x.over === id || x.under === id).length;
          return [c, pts.length - 2, pathLen(pts)];
        };
        const before = score(old.points);
        if (before[0] === 0) continue;
        reroutes++;
        this.release(old.points, no);
        this.reserveStubs(r, no, stub);
        const nw = this.astar(r, no, stub, false);
        const cand = nw ? simplify(nw) : null;
        const after = cand ? score(cand) : null;
        if (cand && after && (after[0] < before[0] || (after[0] === before[0] && (after[1] < before[1] || (after[1] === before[1] && after[2] < before[2]))))) {
          this.occupy(nw!, no); byId.set(id, { ...old, points: cand }); changed = true;
        } else this.occupy(old.points, no);
      }
      if (!changed) break;
    }
    return reqs.map((r) => byId.get(r.id)!).filter(Boolean);
  }

  /** Önceden bulunmuş bir rotayı doluluğa işle (yeniden rotalamadan). */
  reserve(id: string, pts: Pt[], group?: string, family?: string) {
    this.occupy(pts, this.no(id, group, family));
  }
  /** Tek hücreyi kapat (düğüm noktası): yalnız o noktada biten hat girebilir */
  blockPoint(pt: Pt) {
    const [x, y] = this.cell(pt.x, pt.y);
    if (x >= 0 && y >= 0 && x < this.cols && y < this.rows) this.blocked[y * this.cols + x] = 1;
  }
  private release(pts: Pt[], no: number) { this.walk(pts, (i, horiz) => { const a = horiz ? this.occH : this.occV; if (a[i] === no) a[i] = 0; }); }
  private occupy(pts: Pt[], no: number) { this.walk(pts, (i, horiz) => { const a = horiz ? this.occH : this.occV; if (!a[i] || !this.fams[no] || this.fams[a[i]] !== this.fams[no]) a[i] = no; }); }
  private walk(pts: Pt[], f: (i: number, horiz: boolean) => void) {
    const C = this.cols, N = C * this.rows;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = this.cell(pts[i - 1].x, pts[i - 1].y), [bx, by] = this.cell(pts[i].x, pts[i].y);
      if (ay === by) { for (let x = Math.min(ax, bx); x <= Math.max(ax, bx); x++) { const k = ay * C + x; if (k >= 0 && k < N) f(k, true); } }
      else { for (let y = Math.min(ay, by); y <= Math.max(ay, by); y++) { const k = y * C + ax; if (k >= 0 && k < N) f(k, false); } }
    }
  }

  private astar(r: RouteRequest, no: number, stub: number, relaxed: boolean): Pt[] | null {
    const C = this.cols, R = this.rows, G = this.grid;
    const [fx0, fy] = this.cell(r.from.x, r.from.y), [tx0, ty] = this.cell(r.to.x, r.to.y);
    // Port çıkış kısa yolu (stub) kart dışına doğru
    // düğüm ucu (any): çıkış parçası yok, hat doğrudan noktadan başlar / noktada biter
    const fs = r.fromAny ? 0 : stub, ts = r.toAny ? 0 : stub;
    const sx = fx0 + r.fromDir * fs, ex = tx0 + r.toDir * ts;
    if (sx < 0 || sx >= C || ex < 0 || ex >= C) return null;
    const blocked = this.blocked, NC = C * R;
    const target = ty * C + ex;
    // stub hücreleri doluysa başka hat aynı port çıkışını kullanıyor demektir
    for (let k = 1; k <= fs; k++) { const a = this.occH[fy * C + fx0 + r.fromDir * k]; if (a && a !== no) return null; }
    for (let k = 1; k <= ts; k++) { const b = this.occH[ty * C + tx0 + r.toDir * k]; if (b && b !== no) return null; }
    // durum = hücre*4 + yön (0:+x 1:-x 2:+y 3:-y)
    const N = C * R * 4;
    // dizileri her aramada doldurmak yerine damga: g[s] yalnız stamp[s] === cur iken geçerli
    if (!this.gBuf || this.gBuf.length !== N) { this.gBuf = new Float64Array(N); this.pBuf = new Int32Array(N); this.sBuf = new Uint32Array(N); this.stamp = 0; }
    const g = this.gBuf, prev = this.pBuf!, st = this.sBuf!;
    const cur = ++this.stamp;
    const G_ = (k: number) => (st[k] === cur ? g[k] : Infinity);
    const heap = new Heap();
    const startDirs = r.fromAny ? [0, 1, 2, 3] : [r.fromDir === 1 ? 0 : 1];
    for (const d0 of startDirs) { const s0 = (fy * C + sx) * 4 + d0; g[s0] = 0; prev[s0] = -1; st[s0] = cur; heap.push(0, s0); }
    const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
    // maliyetler hücre biriminde
    const turn = this.cost.turn / G, cross = relaxed ? 1 : this.cost.cross / G, near = relaxed ? 0 : this.cost.near / G;
    const disc = relaxed ? 0 : this.cost.bundle;
    const myGroup = this.groups[no];
    const myFam = this.fams[no];
    const fams = this.fams;
    /** başka hat mı (aynı düğüm ailesinden olan paylaşılabilir) */
    const foreign = (o: number) => o !== 0 && o !== no && (myFam === undefined || fams[o] !== myFam);
    const pitch = Math.max(1, Math.round(BUNDLE_PITCH / G));
    const hk = 1 - disc;
    const h = (x: number, y: number) => (Math.abs(x - ex) + Math.abs(y - ty)) * hk;
    let found = -1, iter = 0;
    const maxIter = Math.min(N, relaxed ? 250000 : 400000);
    while (heap.size && iter++ < maxIter) {
      const s = heap.pop();
      const cellIdx = s >> 2, d = s & 3;
      const x = cellIdx % C, y = (cellIdx / C) | 0;
      const gs = g[s];
      if (x === ex && y === ty) { found = s; break; }
      for (let nd = 0; nd < 4; nd++) {
        if ((d ^ 1) === nd && (d >> 1) === (nd >> 1)) continue; // geri dönüş yok
        const nx = x + DX[nd], ny = y + DY[nd];
        if (nx < 0 || ny < 0 || nx >= C || ny >= R) continue;
        const ni = ny * C + nx;
        if (blocked[ni] && ni !== target) continue;
        const horiz = nd < 2;
        const occ = horiz ? this.occH : this.occV;
        // aynı doğrultuda başka hat → yasak (çakışma)
        const occSame = occ[ni];
        // düğüm noktasının kendisi paylaşılır (dallar orada birleşir); bitişik hücreler paylaşılmaz
        if (foreign(occSame) && ni !== target) continue;
        // dönüş hücresi her iki doğrultuyu da kullanır
        if (nd !== d && !(r.fromAny && cellIdx === fy * C + sx)) {
          const curOther = horiz ? this.occH[cellIdx] : this.occV[cellIdx];
          if (foreign(curOther)) continue;
        }
        let step = 1;
        // demetleme: bir demet aralığı ötede aynı gruptan paralel hat varsa adım ucuzlar; başka gruptan bitişik hat hafif ceza
        if (disc || near) {
          const stride = horiz ? C : 1;
          let same = false, other = false;
          const j1 = ni + pitch * stride, j2 = ni - pitch * stride;
          const m1 = j1 < NC ? occ[j1] : 0, m2 = j2 >= 0 ? occ[j2] : 0;
          if (m1 && m1 !== no) { if (myGroup !== undefined && this.groups[m1] === myGroup) same = true; else other = true; }
          if (m2 && m2 !== no) { if (myGroup !== undefined && this.groups[m2] === myGroup) same = true; else other = true; }
          if (pitch > 1 && !other) {
            const k1 = ni + stride, k2 = ni - stride;
            if ((k1 < NC && occ[k1] && occ[k1] !== no) || (k2 >= 0 && occ[k2] && occ[k2] !== no)) other = true;
          }
          if (same) step -= disc;
          else if (other) step += near;
        }
        let c = step + (nd !== d ? turn : 0);
        const occOther = horiz ? this.occV[ni] : this.occH[ni];
        if (foreign(occOther) && ni !== target) c += cross;
        const ns = ni * 4 + nd;
        const ng = gs + c;
        if (ng < G_(ns)) { g[ns] = ng; prev[ns] = s; st[ns] = cur; heap.push(ng + h(nx, ny), ns); }
      }
    }
    if (found < 0) return null;
    const cells: Pt[] = [];
    for (let s = found; s >= 0; s = prev[s]) { const ci = s >> 2; cells.push({ x: ci % C, y: (ci / C) | 0 }); }
    cells.reverse();
    const toPt = (c: Pt) => ({ x: this.ox + c.x * G, y: this.oy + c.y * G });
    return [r.from, ...cells.map(toPt), r.to];
  }
}

const pathLen = (pts: Pt[]) => { let n = 0; for (let i = 1; i < pts.length; i++) n += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y); return n; };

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
export function overlapReport(routes: { id: string; points: Pt[]; family?: string }[]): { total: number; pairs: { a: string; b: string; length: number }[] } {
  const segs = segments(routes);
  // aynı düğüme bağlı hatların ortak gövdesi çakışma sayılmaz
  const fam = new Map(routes.map((r) => [r.id, r.family]));
  const pairs: { a: string; b: string; length: number }[] = [];
  let total = 0;
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.routeId === t.routeId) continue;
    const fs = fam.get(s.routeId);
    if (fs !== undefined && fs === fam.get(t.routeId)) continue;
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
