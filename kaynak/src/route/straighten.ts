import { Id, Project } from '../model/types';
import { autoLayoutPositions } from './autolayout';
import { buildScene, HEADER_C, HEADER_H, portOffKey, portStep, rowGapKey, rowHeight, Scene, SceneOpts, SceneScope, ViewKind } from './schematic';
import { Pt } from './router';
import { Quality, sceneQuality } from './optimize';

/**
 * “Hatları düzle” (düz çizim): hatlar dönüşsüz tek çizgidir; bu işlem karşılıklı connector'ları aynı yüksekliğe
 * getirerek olabildiğince çok hattı yatay yapar. Bir çip yerleşimi gibi: hat başka hattın üstünden geçebilir,
 * kartın içinden geçemez.
 *
 * Yöntem (kısıt grafı):
 *  - Her kart üstü, connector satırı başı/sonu, port ve splice/hub noktası bir değişkendir (y).
 *  - Kısıtlar `a + w ≤ b` biçimindedir: satır sırası, satırda port aralığı, aynı sütundaki kartların üst üste binmemesi,
 *    yatay hattın aradaki kartın üstünden ya da altından geçmesi, x aralığı çakışan iki yatay hattın ayrı yükseklikte olması.
 *  - Yatay yapılacak hattın iki ucu tek değişkende birleşir. Hatlar sırayla denenir (çok hatlı demet ve kısa hat önce);
 *    birleşme döngü (çelişki) yaratırsa ya da sabitlenmiş kartı oynatırsa o hat eğik kalır.
 *  - Çözüm en uzun yol ile bulunur: her değişken başlangıç konumundan yalnız aşağı iner (kartlar gerektiği kadar uzar).
 * Kart x konumları korunur; ikinci aday olarak katmanlı otomatik yerleşimin sütunları denenir. Deterministik.
 */
export interface StraightResult {
  positions: Record<Id, Pt>;
  rowGap: Record<string, number | undefined>;
  portOff: Record<string, number | undefined>;
  nodes: Record<Id, Pt>;
  before: Quality; after: Quality;
  /** Yatay (tam düz, karşı karşıya) hat sayısı */
  levelBefore: number; levelAfter: number; total: number;
  improved: boolean;
}

/** Yatay hat sayısı (iki uç aynı yükseklikte) */
export function levelCount(s: Scene): number {
  return s.edges.filter((e) => e.ok && e.points.length === 2 && e.points[0].y === e.points[1].y).length;
}

interface Block { T: number; B: number; x0: number; x1: number; cy: number; pinned: boolean; unitId?: Id }
interface Cand { positions: Record<Id, Pt>; rowGap: Record<string, number>; portOff: Record<string, number>; nodes: Record<Id, Pt> }

function solve(p: Project, view: ViewKind, scope: SceneScope, opts: SceneOpts, start: Partial<Cand> & { positions: Record<Id, Pt> }, variant = 0): Cand {
  const sc = buildScene(p, view, scope, undefined, { ...opts, style: 'straight', override: { ...opts.override, units: start.positions, nodes: start.nodes ?? opts.override?.nodes }, rowGap: start.rowGap ?? opts.rowGap, portOff: start.portOff ?? opts.portOff });
  // portun karşı ucunun yüksekliği: taraftaki portlar karşı uca göre sıralanır (yelpaze kesişmez)
  const otherEndY = new Map<string, number>();
  for (const e of sc.edges) {
    const a = e.points[0], b = e.points[e.points.length - 1];
    for (const [n, me, ot] of [[e.from, a, b], [e.to, b, a], [e.from, b, a], [e.to, a, b]] as const) {
      if (!n.connectorId) continue;
      const key = e.id + '|' + n.connectorId;
      if (otherEndY.has(key)) continue;
      const port = sc.cards.flatMap((c) => c.rows).find((r) => r.connectorId === n.connectorId)?.ports.find((q) => q.edgeId === e.id);
      if (port && port.x === me.x && port.y === me.y) otherEndY.set(key, ot.y);
    }
  }
  const G = sc.grid;
  const compact = !!sc.compact;
  const head = compact ? HEADER_C : HEADER_H;
  const pad = compact ? 8 : 16;
  const step = portStep(G);
  // değişkenler
  const init: number[] = [], onGrid: boolean[] = [];
  const nv = (v: number, grid: boolean) => { init.push(v); onGrid.push(grid); return init.length - 1; };
  const arcs: [number, number, number][] = [];
  const arc = (a: number, b: number, w: number) => arcs.push([a, b, w]);
  const blocks: Block[] = [];
  const portVar = new Map<string, number>();
  const rowVars: { cardIdx: number; R: number; E: number; ports: { key: string; v: number }[] }[][] = [];
  const blockOfPort = new Map<number, number>();
  const sideOfPort = new Map<number, 1 | -1>();
  sc.cards.forEach((c, ci) => {
    const pinned = !!p.layout.units[c.unitId]?.pinned;
    const T = nv(c.y, true);
    let prevE = -1;
    const rv: typeof rowVars[number] = [];
    for (const r of c.rows) {
      const R = nv(r.y, false), E = nv(r.y + r.h, false);
      if (prevE < 0) arc(T, R, head); else arc(prevE, R, 0);
      const oy = (q: { edgeId: string; y: number }) => otherEndY.get(q.edgeId + '|' + r.connectorId) ?? q.y;
      const L = r.ports.filter((q) => q.side === -1).sort((a, b) => oy(a) - oy(b) || a.y - b.y), Rr = r.ports.filter((q) => q.side === 1).sort((a, b) => oy(a) - oy(b) || a.y - b.y);
      arc(R, E, rowHeight(Math.max(L.length, Rr.length), null, compact));
      const ports: { key: string; v: number }[] = [];
      for (const list of [L, Rr]) {
        let prev = -1;
        for (const q of list) {
          const v = nv(q.y, true);
          arc(R, v, 8); arc(v, E, pad);
          if (prev >= 0) arc(prev, v, step);
          prev = v;
          const key = q.edgeId + '|' + r.connectorId;
          portVar.set(key, v); blockOfPort.set(v, ci); sideOfPort.set(v, q.side);
          ports.push({ key, v });
        }
      }
      rv.push({ cardIdx: ci, R, E, ports });
      prevE = E;
    }
    rowVars.push(rv);
    const B = nv(c.y + c.h, false);
    arc(T, B, head + (compact ? 8 : 24));
    const uh = (opts.sizes?.[c.unitId] ?? p.layout.units[c.unitId])?.h;
    if (typeof uh === 'number') arc(T, B, uh);
    if (prevE >= 0) arc(prevE, B, 8);
    blocks.push({ T, B, x0: c.x, x1: c.x + c.w, cy: c.y + c.h / 2, pinned, unitId: c.unitId });
  });
  const dotVar = new Map<Id, number>();
  const blockOfDot = new Map<number, number>();
  for (const s of sc.splices) {
    const D = nv(s.y, true), T = nv(s.y - 8, false), B = nv(s.y + 8, false);
    arc(T, D, 8); arc(D, B, 8);
    dotVar.set(s.spliceId, D);
    blockOfDot.set(D, blocks.length);
    blocks.push({ T, B, x0: s.x - 8, x1: s.x + 8, cy: s.y, pinned: false });
  }
  // sütun sırası: blok, bağlı olduğu uçların ortalama yüksekliğine göre sıralanır (barycenter); bağsız blok yerinde kalır
  const want = new Map<number, number[]>();
  const blkOfVar = (v: number) => blockOfPort.get(v) ?? blockOfDot.get(v);
  for (const e of sc.edges) {
    const a = e.points[0], b = e.points[e.points.length - 1];
    const vs = [e.from, e.to].map((nd) => (nd.connectorId ? portVar.get(e.id + '|' + nd.connectorId) : dotVar.get(nd.spliceId!)));
    if (vs[0] === undefined || vs[1] === undefined) continue;
    const [b0, b1] = [blkOfVar(vs[0])!, blkOfVar(vs[1])!];
    if (b0 === b1) continue;
    // uçların hangi noktaya denk geldiği: init değerine yakın olan
    const y0 = init[vs[0]], y1 = init[vs[1]];
    const [ya, yb] = Math.abs(a.y - y0) + Math.abs(b.y - y1) <= Math.abs(b.y - y0) + Math.abs(a.y - y1) ? [a.y, b.y] : [b.y, a.y];
    (want.get(b0) ?? want.set(b0, []).get(b0)!).push(blocks[b0].cy + (yb - ya));
    (want.get(b1) ?? want.set(b1, []).get(b1)!).push(blocks[b1].cy + (ya - yb));
  }
  const key = blocks.map((b, i) => { const w = want.get(i); return w && !b.pinned ? (b.cy + w.reduce((x, y) => x + y, 0) / w.length) / 2 : b.cy; });
  // aynı sütun: x aralığı çakışan bloklar üst üste binmez
  for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) {
    const a = blocks[i], b = blocks[j];
    if (!(a.x0 < b.x1 + 16 && b.x0 < a.x1 + 16)) continue;
    const gap = a.unitId && b.unitId ? 32 : 24;
    const ka = a.pinned && b.pinned ? a.cy : key[i], kb = a.pinned && b.pinned ? b.cy : key[j];
    if (ka < kb || (ka === kb && a.cy <= b.cy)) arc(a.B, b.T, gap); else arc(b.B, a.T, gap);
  }
  // yatay yapılabilecek hatlar
  type HEdge = { id: string; a: number; b: number; xl: number; xr: number; w: number; est: number; own: Set<number>; ka: number; kb: number; over: number };
  const cands: HEdge[] = [];
  for (const e of sc.edges) {
    if (e.points.length !== 2) continue;
    const endVar = (n: { connectorId?: Id; spliceId?: Id }) => (n.connectorId ? portVar.get(e.id + '|' + n.connectorId) : dotVar.get(n.spliceId!));
    let va = endVar(e.from), vb = endVar(e.to);
    if (va === undefined || vb === undefined) continue;
    let pa = e.points[0], pb = e.points[1];
    // nokta sırası: points[0] = from tarafı değil, geometriye göre; uçları x'e göre eşle
    const xOf = (v: number) => (blockOfPort.has(v) ? (sideOfPort.get(v) === 1 ? blocks[blockOfPort.get(v)!].x1 : blocks[blockOfPort.get(v)!].x0) : (blocks[blockOfDot.get(v)!].x0 + blocks[blockOfDot.get(v)!].x1) / 2);
    if (xOf(va) > xOf(vb)) [va, vb] = [vb, va];
    if (pa.x > pb.x) [pa, pb] = [pb, pa];
    const blkA = blockOfPort.get(va) ?? blockOfDot.get(va)!, blkB = blockOfPort.get(vb) ?? blockOfDot.get(vb)!;
    if (blkA === blkB) continue;
    // karşı karşıya bakmalı: soldaki uç sağa, sağdaki uç sola açılır
    if (blockOfPort.has(va) && sideOfPort.get(va) !== 1) continue;
    if (blockOfPort.has(vb) && sideOfPort.get(vb) !== -1) continue;
    const xl = xOf(va), xr = xOf(vb);
    if (xr - xl < 2 * G) continue;
    const over = blocks.filter((b, bi) => bi !== blkA && bi !== blkB && b.unitId && b.x0 < xr && b.x1 > xl).length;
    cands.push({ id: e.id, a: va, b: vb, xl, xr, w: e.wireIds.length || 1, est: (pa.y + pb.y) / 2, own: new Set([blkA, blkB]), ka: init[va], kb: init[vb], over });
  }
  // önce aradan kart geçmeyen (komşu sütun) hatlar, sonra çok hatlı demet, kısa hat, zaten hizaya yakın hat
  if (variant === 1) cands.sort((s, t) => Math.abs(s.ka - s.kb) - Math.abs(t.ka - t.kb) || s.over - t.over || t.w - s.w || (s.id < t.id ? -1 : 1));
  else cands.sort((s, t) => s.over - t.over || t.w - s.w || (s.xr - s.xl) - (t.xr - t.xl) || Math.abs(s.ka - s.kb) - Math.abs(t.ka - t.kb) || (s.id < t.id ? -1 : 1));

  const n = init.length;
  let parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const accepted: HEdge[] = [];
  let extra: [number, number, number][] = [];
  let val: number[] = init.slice();

  /** Kısıt grafını kur, döngü yoksa en uzun yolla çöz; çözüm yoksa null */
  const run = (all: [number, number, number][], late = false): number[] | null => {
    const root = new Int32Array(n);
    for (let i = 0; i < n; i++) root[i] = find(i);
    const head0 = new Int32Array(n).fill(-1), nxt = new Int32Array(all.length), indeg = new Int32Array(n);
    for (let k = 0; k < all.length; k++) {
      const a = root[all[k][0]], b = root[all[k][1]];
      if (a === b) { if (all[k][2] > 0) return null; continue; }
      nxt[k] = head0[a]; head0[a] = k; indeg[b]++;
    }
    const v = new Float64Array(n).fill(-Infinity);
    const grid = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const r = root[i]; v[r] = Math.max(v[r], init[i]); if (onGrid[i]) grid[r] = 1; }
    const q: number[] = [];
    for (let i = 0; i < n; i++) if (root[i] === i && indeg[i] === 0) q.push(i);
    let seen = 0;
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi]; seen++;
      if (grid[u]) v[u] = Math.ceil(v[u] / G - 1e-9) * G;
      for (let k = head0[u]; k >= 0; k = nxt[k]) {
        const b = root[all[k][1]];
        v[b] = Math.max(v[b], v[u] + all[k][2]);
        if (--indeg[b] === 0) q.push(b);
      }
    }
    let roots = 0; for (let i = 0; i < n; i++) if (root[i] === i) roots++;
    if (seen < roots) return null;
    if (late) {
      // geç yerleşim: her değişken ardıllarının izin verdiği en aşağı konuma iner (kart, portlarının yanına gelir;
      // satır gereksiz uzamaz). Sabitlenen kartın üstü yerinde kalır.
      const fixed = new Uint8Array(n);
      for (const b of blocks) if (b.pinned) fixed[root[b.T]] = 1;
      for (let qi = q.length - 1; qi >= 0; qi--) {
        const u = q[qi];
        if (fixed[u] || head0[u] < 0) continue;
        let m = Infinity;
        for (let k = head0[u]; k >= 0; k = nxt[k]) m = Math.min(m, v[root[all[k][1]]] - all[k][2]);
        if (grid[u]) m = Math.floor(m / G + 1e-9) * G;
        if (m > v[u]) v[u] = m;
      }
    }
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) out[i] = v[root[i]];
    for (const b of blocks) if (b.pinned && out[b.T] !== init[b.T]) return null;
    return out;
  };
  {
    const v0 = run(arcs);
    if (v0) val = v0;
  }
  const orderKey = (h: HEdge, o: HEdge) => {
    // ortak blokta port sırası, yoksa başlangıç yüksekliği
    for (const blk of h.own) if (o.own.has(blk)) {
      const mine = blockOfPort.get(h.a) === blk ? h.a : h.b, theirs = blockOfPort.get(o.a) === blk ? o.a : o.b;
      return [init[mine], init[theirs]];
    }
    return [h.est, o.est];
  };
  for (const h of cands) {
    const save = parent.slice();
    const ra = find(h.a), rb = find(h.b);
    if (ra === rb) continue;
    parent[ra] = rb;
    const add: [number, number, number][] = [];
    // aradaki kartlar / düğümler: hat üstünden ya da altından geçer
    for (let bi = 0; bi < blocks.length; bi++) {
      if (h.own.has(bi)) continue;
      const b = blocks[bi];
      if (!(b.x0 < h.xr && b.x1 > h.xl)) continue;
      if (h.est < b.cy) add.push([h.a, b.T, 16]); else add.push([b.B, h.a, 16]);
    }
    // x aralığı çakışan iki yatay hat ayrı yükseklikte
    let clash = false;
    for (const o of accepted) {
      if (!(o.xl < h.xr && h.xl < o.xr)) continue;
      if (find(o.a) === find(h.a)) { clash = true; break; }
      const [k1, k2] = orderKey(h, o);
      if (k1 <= k2) add.push([h.a, o.a, step]); else add.push([o.a, h.a, step]);
    }
    const res = clash ? null : run([...arcs, ...extra, ...add]);
    if (!res) { parent = save; continue; }
    accepted.push(h); extra = [...extra, ...add]; val = res;
  }
  val = run([...arcs, ...extra], true) ?? val;
  // gerçekleme: kart konumu, satır boşluğu, port konumu, düğüm konumu
  const positions: Record<Id, Pt> = {}, rowGap: Record<string, number> = {}, portOff: Record<string, number> = {}, nodes: Record<Id, Pt> = {};
  sc.cards.forEach((c, ci) => {
    const T = val[blocks[ci].T];
    positions[c.unitId] = { x: c.x, y: T };
    let y = T + head;
    c.rows.forEach((r, k) => {
      const rv = rowVars[ci][k];
      const R = val[rv.R];
      const nL = r.ports.filter((q) => q.side === -1).length, nR = r.ports.length - nL;
      const offs = rv.ports.map((q) => val[q.v] - R);
      const h = rowHeight(Math.max(nL, nR), offs.length ? Math.max(...offs) : null, compact);
      if (h) { const g = Math.max(0, Math.floor(R - y)); if (g) rowGap[rowGapKey(view, r.connectorId)] = g; y = y + g + h; }
      for (const q of rv.ports) portOff[portOffKey(view, q.key.slice(0, q.key.lastIndexOf('|')), r.connectorId)] = val[q.v] - (h ? y - h : R);
    });
  });
  for (const s of sc.splices) nodes[s.spliceId] = { x: s.x, y: val[dotVar.get(s.spliceId)!] };
  return { positions, rowGap, portOff, nodes };
}

/**
 * Düz hatlar için katmanlı başlangıç yerleşimi: bağlı iki unit (ya da splice/hub noktası) aynı sütunda kalmaz
 * (aynı sütundaki iki kart arasında yatay hat olamaz). Sütun içi sıra komşuların ortalamasına göre (barycenter).
 * Sabitlenen kartlar yerinde kalır.
 */
function layeredStart(p: Project, sc: Scene): { positions: Record<Id, Pt>; nodes: Record<Id, Pt> } {
  const G = sc.grid;
  const ids: string[] = [...sc.cards.map((c) => 'u:' + c.unitId), ...sc.splices.map((s) => 'n:' + s.spliceId)];
  const unitOfConn = new Map<Id, Id>();
  for (const c of sc.cards) for (const r of c.rows) unitOfConn.set(r.connectorId, c.unitId);
  const nodeOf = (n: { connectorId?: Id; spliceId?: Id }) => (n.connectorId ? 'u:' + unitOfConn.get(n.connectorId) : 'n:' + n.spliceId);
  const adj = new Map<string, Map<string, number>>(ids.map((i) => [i, new Map()]));
  for (const e of sc.edges) {
    const a = nodeOf(e.from), b = nodeOf(e.to);
    if (a === b || !adj.has(a) || !adj.has(b)) continue;
    const w = e.wireIds.length || 1;
    adj.get(a)!.set(b, (adj.get(a)!.get(b) ?? 0) + w); adj.get(b)!.set(a, (adj.get(b)!.get(a) ?? 0) + w);
  }
  const deg = (i: string) => [...adj.get(i)!.values()].reduce((x, y) => x + y, 0);
  const H = new Map<string, number>([...sc.cards.map((c) => ['u:' + c.unitId, c.h] as const), ...sc.splices.map((s) => ['n:' + s.spliceId, 16] as const)]);
  const W = Math.max(...sc.cards.map((c) => c.w), 120);
  const col = new Map<string, number>();
  // bileşen bileşen BFS: en bağlantılı düğüm merkez sütunda, komşular iki yana dengeli
  const order0 = [...ids].sort((a, b) => deg(b) - deg(a) || (a < b ? -1 : 1));
  let base = 0;
  for (const root of order0) {
    if (col.has(root)) continue;
    const comp: string[] = [root];
    col.set(root, base);
    const load = { l: 0, r: 0 };
    for (let qi = 0; qi < comp.length; qi++) {
      const u = comp[qi];
      const nb = [...adj.get(u)!.entries()].filter(([v]) => !col.has(v)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      for (const [v, w] of nb) {
        const c = col.get(u)!;
        let side: number;
        if (c === base) { side = load.l <= load.r ? -1 : 1; if (side < 0) load.l += w; else load.r += w; } else side = c < base ? -1 : 1;
        col.set(v, c + side); comp.push(v);
      }
    }
    // aynı sütunda bağlı düğüm kalmasın: dıştaki (merkezden uzak) yöne bir sütun it
    for (let it = 0; it < 4 * comp.length; it++) {
      let moved = false;
      for (const u of comp) for (const v of adj.get(u)!.keys()) {
        if (col.get(u) !== col.get(v)) continue;
        const m = deg(u) <= deg(v) ? u : v;
        const c = col.get(m)!;
        col.set(m, c + (c < base ? -1 : 1)); moved = true;
      }
      if (!moved) break;
    }
    const cs = comp.map((u) => col.get(u)!);
    const lo = Math.min(...cs), hi = Math.max(...cs);
    for (const u of comp) col.set(u, col.get(u)! - lo + base);
    base += hi - lo + 2;
  }
  const keys = [...new Set(col.values())].sort((a, b) => a - b);
  const cols = new Map<number, string[]>(keys.map((k) => [k, ids.filter((i) => col.get(i) === k)]));
  const pos = new Map<string, number>();
  for (const k of keys) cols.get(k)!.forEach((u, i) => pos.set(u, i));
  for (let it = 0; it < 8; it++) {
    for (const k of it % 2 ? [...keys].reverse() : keys) {
      const list = cols.get(k)!;
      const bc = (u: string) => { let s = 0, n = 0; for (const [v, w] of adj.get(u)!) if (col.get(v) !== k) { s += pos.get(v)! * w; n += w; } return n ? s / n : pos.get(u)!; };
      const b = new Map(list.map((u) => [u, bc(u)]));
      list.sort((a, c) => b.get(a)! - b.get(c)! || pos.get(a)! - pos.get(c)!);
      list.forEach((u, i) => pos.set(u, i));
    }
  }
  const positions: Record<Id, Pt> = {}, nodes: Record<Id, Pt> = {};
  const COLW = Math.ceil((W + 200) / G) * G;
  for (const k of keys) {
    let y = 80;
    for (const u of cols.get(k)!) {
      const x = 80 + (k - keys[0]) * COLW;
      if (u.startsWith('u:')) {
        const id = u.slice(2);
        const l = p.layout.units[id];
        positions[id] = l?.pinned ? { x: l.x, y: l.y } : { x, y };
      } else nodes[u.slice(2)] = { x: x + Math.round(W / 2 / G) * G, y: y + 8 };
      y += Math.ceil((H.get(u)! + 48) / G) * G;
    }
  }
  return { positions, nodes };
}

export function straightenLines(p: Project, view: ViewKind, scope: SceneScope = {}, opts: SceneOpts = {}): StraightResult {
  const sOpts: SceneOpts = { ...opts, style: 'straight' };
  const base = buildScene(p, view, scope, undefined, sOpts);
  const before = sceneQuality(base);
  const levelBefore = levelCount(base);
  const G = base.grid;
  const mine = (k: string) => k.startsWith(view + ':');
  const pick = (m: Record<string, number> | undefined, own: boolean) => Object.fromEntries(Object.entries(m ?? {}).filter(([k]) => mine(k) === own));
  const otherGap = pick(p.layout.rowGap, false), otherOff = pick(p.layout.portOff, false);
  const curGap = pick(p.layout.rowGap, true), curOff = pick(p.layout.portOff, true);
  const startCur: Record<Id, Pt> = Object.fromEntries(base.cards.map((c) => [c.unitId, { x: c.x, y: c.y }]));
  const lay = layeredStart(p, base);
  const evalOf = (c: Cand) => {
    const s = buildScene(p, view, scope, undefined, { ...sOpts, override: { ...opts.override, units: c.positions, nodes: c.nodes }, rowGap: { ...otherGap, ...c.rowGap }, portOff: { ...otherOff, ...c.portOff } });
    return { q: sceneQuality(s), level: levelCount(s), total: s.edges.length };
  };
  // sıralama: kart içinden geçiş, sonra yatay olmayan hat, sonra kesişim
  const rank = (q: Quality, level: number, total: number) => q.through * 2e3 + (total - level) * 1e3 + q.crossings + q.length / 1e6;
  let best: { c: Cand | null; q: Quality; level: number; total: number } = { c: null, q: before, level: levelBefore, total: base.edges.length };
  const starts: (Partial<Cand> & { positions: Record<Id, Pt> })[] = [
    { positions: startCur },
    { positions: lay.positions, nodes: lay.nodes, rowGap: { ...otherGap }, portOff: { ...otherOff } },
  ];
  // iki deneme sırası: (0) komşu sütun ve kalın demet önce, (1) zaten hizaya yakın hat önce
  for (const st of starts) for (const variant of [0, 1]) {
    // yinelemeli: her turda port sırası ve sütun sırası bir önceki çözümden gelir
    let cur = st;
    for (let it = 0; it < 5; it++) {
      const c = solve(p, view, scope, opts, cur, variant);
      const ev = evalOf(c);
      if (rank(ev.q, ev.level, ev.total) < rank(best.q, best.level, best.total) - 1e-9) best = { c, ...ev };
      cur = { positions: c.positions, nodes: c.nodes, rowGap: { ...otherGap, ...c.rowGap }, portOff: { ...otherOff, ...c.portOff } };
    }
  }
  // sabit kart yoksa çizim yukarı kaydırılır: en üstteki kart eski en üst hizada kalır
  if (best.c && !base.cards.some((c) => p.layout.units[c.unitId]?.pinned)) {
    const c = best.c;
    const top0 = Math.min(...Object.values(startCur).map((q) => q.y));
    const top1 = Math.min(...Object.values(c.positions).map((q) => q.y), ...Object.values(c.nodes).map((q) => q.y - 8));
    const dy = Math.floor((top1 - top0) / G) * G;
    if (dy > 0) {
      for (const q of Object.values(c.positions)) q.y -= dy;
      for (const q of Object.values(c.nodes)) q.y -= dy;
    }
  }
  const positions: Record<Id, Pt> = {}, nodes: Record<Id, Pt> = {};
  const rowGap: Record<string, number | undefined> = {}, portOff: Record<string, number | undefined> = {};
  if (best.c) {
    for (const [u, q] of Object.entries(best.c.positions)) { const s0 = startCur[u]; if (s0.x !== q.x || s0.y !== q.y) positions[u] = q; }
    for (const k of new Set([...Object.keys(curGap), ...Object.keys(best.c.rowGap)])) { const v = best.c.rowGap[k] || undefined; if (v !== curGap[k]) rowGap[k] = v; }
    for (const k of new Set([...Object.keys(curOff), ...Object.keys(best.c.portOff)])) { const v = best.c.portOff[k]; if (v !== curOff[k]) portOff[k] = v; }
    for (const [id, q] of Object.entries(best.c.nodes)) { const cur = p.layout.nodes?.[id]; if (!cur || cur.x !== q.x || cur.y !== q.y) nodes[id] = q; }
  }
  return { positions, rowGap, portOff, nodes, before, after: best.q, levelBefore, levelAfter: best.level, total: base.edges.length, improved: !!best.c };
}
