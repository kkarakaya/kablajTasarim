import { indexOf } from '../model/index';
import { Id, Project } from '../model/types';
import { autoLayoutPositions } from './autolayout';
import { buildScene, CARD_W, HEADER_C, HEADER_H, placeExplicit, portOffKey, rowGapKey, rowHeight, Scene, SceneOpts, SceneScope, ViewKind } from './schematic';
import { Pt, Rect, segments } from './router';

/** Sahne kalite ölçüsü: kesişim, dönüş (bend), rotasız hat ve toplam uzunluk. */
export interface Quality { crossings: number; bends: number; unrouted: number; length: number }
export function sceneQuality(s: Scene): Quality {
  const ok = s.edges.filter((e) => e.ok);
  const bends = ok.reduce((n, e) => n + Math.max(0, e.points.length - 2), 0);
  const length = Math.round(segments(ok.map((e) => ({ id: e.id, points: e.points }))).reduce((n, g) => n + Math.abs(g.a.x - g.b.x) + Math.abs(g.a.y - g.b.y), 0));
  return { crossings: s.crossings.length, bends, unrouted: s.unrouted.length, length };
}
/** Küçük olan iyi: önce rotasız, sonra kesişim, sonra dönüş, sonra uzunluk. */
export const qualityScore = (q: Quality) => q.unrouted * 1e7 + q.crossings * 1e4 + q.bends * 40 + q.length / 100;

interface Link { a: Id; b: Id; oa: number; ob: number; w: number }

/**
 * Hızlı vekil ölçü: connector satır merkezlerini birleştiren düz çizgilerin kesişimi + başka kartın içinden geçiş + uzunluk.
 * Gerçek rotalama yüzlerce kez çalıştırılamayacağı için arama bununla yapılır; sonuç gerçek rotalamayla doğrulanır.
 */
function proxyScore(pos: Map<Id, Pt>, size: Map<Id, { w: number; h: number }>, links: Link[]): number {
  const seg = links.map((l) => {
    const A = pos.get(l.a)!, B = pos.get(l.b)!;
    const sa = A.x + CARD_W / 2 <= B.x + CARD_W / 2 ? CARD_W : 0, sb = sa ? 0 : CARD_W;
    return { x1: A.x + sa, y1: A.y + l.oa, x2: B.x + sb, y2: B.y + l.ob, l };
  });
  let cross = 0, through = 0, len = 0;
  for (let i = 0; i < seg.length; i++) {
    const s = seg[i];
    len += (Math.abs(s.x2 - s.x1) + Math.abs(s.y2 - s.y1)) * s.l.w;
    for (let j = i + 1; j < seg.length; j++) {
      const t = seg[j];
      if (s.l.a === t.l.a || s.l.a === t.l.b || s.l.b === t.l.a || s.l.b === t.l.b) continue;
      if (segX(s.x1, s.y1, s.x2, s.y2, t.x1, t.y1, t.x2, t.y2)) cross += s.l.w * t.l.w;
    }
    for (const [u, p] of pos) {
      if (u === s.l.a || u === s.l.b) continue;
      const z = size.get(u)!;
      if (segRect(s.x1, s.y1, s.x2, s.y2, { x: p.x, y: p.y, w: z.w, h: z.h })) through += s.l.w;
    }
  }
  return cross * 1000 + through * 600 + len / 10;
}
function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number) { const v = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); return v > 0 ? 1 : v < 0 ? -1 : 0; }
function segX(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) {
  return orient(a, b, c, d, e, f) * orient(a, b, c, d, g, h) < 0 && orient(e, f, g, h, a, b) * orient(e, f, g, h, c, d) < 0;
}
function segRect(x1: number, y1: number, x2: number, y2: number, r: Rect) {
  if (Math.max(x1, x2) < r.x || Math.min(x1, x2) > r.x + r.w || Math.max(y1, y2) < r.y || Math.min(y1, y2) > r.y + r.h) return false;
  const c = [[r.x, r.y, r.x + r.w, r.y], [r.x + r.w, r.y, r.x + r.w, r.y + r.h], [r.x, r.y + r.h, r.x + r.w, r.y + r.h], [r.x, r.y, r.x, r.y + r.h]];
  return c.some(([a, b, cc, d]) => segX(x1, y1, x2, y2, a, b, cc, d));
}

const GAP = 32;
export function overlaps(a: Rect, b: Rect, gap = GAP) { return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap; }

/**
 * Kart çakışma koruması: `moving` kartları verilen konumlarda başka kartlarla çakışıyorsa, grubu birlikte
 * en yakın boş konuma kaydıran farkı döndürür (ızgara adımıyla spiral arama). Çakışma yoksa {0,0}.
 */
export function freeOffset(moving: Rect[], others: Rect[], step = 16, gap = 16): Pt {
  const hit = (dx: number, dy: number) => moving.some((m) => others.some((o) => overlaps({ ...m, x: m.x + dx, y: m.y + dy }, o, gap)));
  if (!hit(0, 0)) return { x: 0, y: 0 };
  for (let r = 1; r <= 120; r++) {
    const cands: Pt[] = [];
    for (let k = -r; k <= r; k++) cands.push({ x: k, y: -r }, { x: k, y: r }, { x: -r, y: k }, { x: r, y: k });
    cands.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y) || a.y - b.y || a.x - b.x);
    for (const c of cands) if (!hit(c.x * step, c.y * step)) return { x: c.x * step, y: c.y * step };
  }
  return { x: 0, y: 0 };
}

export interface OptimizeResult { positions: Record<Id, Pt>; before: Quality; after: Quality; improved: boolean; tried: number }

/**
 * “Kesişimleri azalt”: sabitlenmemiş kartları yer değiştirme ve kaydırma hamleleriyle dener; vekil ölçüyle arar,
 * en iyi adayları gerçek rotalamayla doğrular. Yalnız gerçek kalite iyileşirse yeni konum önerir.
 * Deterministik (rastgelelik yok); süre sınırlıdır.
 */
export function reduceCrossings(p: Project, view: ViewKind, scope: SceneScope = {}, opts: SceneOpts = {}, budgetMs = 1500): OptimizeResult {
  const t0 = Date.now();
  const G = Math.max(16, opts.grid ?? 16);
  const base = buildScene(p, view, scope, undefined, opts);
  const before = sceneQuality(base);
  const idx = indexOf(p);
  const size = new Map(base.cards.map((c) => [c.unitId, { w: c.w, h: c.h }]));
  const rowOff = new Map<Id, number>();
  for (const c of base.cards) for (const r of c.rows) rowOff.set(r.connectorId, r.y + r.h / 2 - c.y);
  const inScene = new Set(base.cards.map((c) => c.unitId));
  // bağlantılar: aynı net içindeki connector'lar (splice üzerinden olanlar dahil) yıldız biçiminde
  const lm = new Map<string, Link>();
  for (const n of Object.values(p.nets)) {
    const cs = [...new Set(idx.traceNet(n.id).pins.map((id) => p.pins[id]?.connectorId).filter(Boolean))] as Id[];
    for (let i = 1; i < cs.length; i++) {
      const a = p.connectors[cs[0]]?.unitId, b = p.connectors[cs[i]]?.unitId;
      if (!a || !b || a === b || !inScene.has(a) || !inScene.has(b)) continue;
      const k = cs[0] < cs[i] ? cs[0] + '|' + cs[i] : cs[i] + '|' + cs[0];
      const l = lm.get(k) ?? { a, b, oa: rowOff.get(cs[0]) ?? 40, ob: rowOff.get(cs[i]) ?? 40, w: 0 };
      l.w = Math.min(4, l.w + 1); lm.set(k, l);
    }
  }
  const links = [...lm.values()];
  const free = base.cards.map((c) => c.unitId).filter((u) => !p.layout.units[u]?.pinned);
  const start = new Map(base.cards.map((c) => [c.unitId, { x: c.x, y: c.y }]));
  const rectOf = (pos: Map<Id, Pt>, u: Id) => ({ ...pos.get(u)!, ...size.get(u)! });
  const clear = (pos: Map<Id, Pt>, u: Id) => [...pos.keys()].every((v) => v === u || !overlaps(rectOf(pos, u), rectOf(pos, v)));
  const climb = (init: Map<Id, Pt>, until: number) => {
    const pos = new Map(init);
    let cur = proxyScore(pos, size, links);
    let tried = 0;
    for (let round = 0; round < 6 && Date.now() < until; round++) {
      let better = false;
      for (const u of free) {
        if (Date.now() > until) break;
        const o = pos.get(u)!;
        const moves: Pt[] = [];
        for (const k of [1, 2, 4, 8, 16]) moves.push({ x: o.x, y: o.y - k * G }, { x: o.x, y: o.y + k * G });
        for (const k of [1, 2]) moves.push({ x: o.x - k * (CARD_W + 120), y: o.y }, { x: o.x + k * (CARD_W + 120), y: o.y });
        for (const m of moves) {
          tried++;
          pos.set(u, m);
          if (clear(pos, u)) { const sc = proxyScore(pos, size, links); if (sc < cur - 1e-6) { cur = sc; better = true; continue; } }
          pos.set(u, o);
        }
        // yer değiştirme (swap)
        for (const v of free) {
          if (v <= u || Date.now() > until) continue;
          tried++;
          const pu = pos.get(u)!, pv = pos.get(v)!;
          pos.set(u, pv); pos.set(v, pu);
          if (clear(pos, u) && clear(pos, v)) { const sc = proxyScore(pos, size, links); if (sc < cur - 1e-6) { cur = sc; better = true; continue; } }
          pos.set(u, pu); pos.set(v, pv);
        }
      }
      if (!better) break;
    }
    return { pos, score: cur, tried };
  };
  // adaylar: mevcut yerleşimden tırmanma ve katmanlı otomatik yerleşimden tırmanma
  const auto = autoLayoutPositions(p);
  const autoStart = new Map([...start.entries()].map(([u, q]) => [u, p.layout.units[u]?.pinned ? q : auto[u] ? { x: auto[u].x, y: auto[u].y } : q]));
  const half = t0 + budgetMs * 0.4;
  const a = climb(start, half), b = climb(autoStart, t0 + budgetMs * 0.8);
  let best = { q: before, pos: start };
  for (const c of [a, b, { pos: autoStart, score: 0, tried: 0 }]) {
    const snapPos = (q: Pt) => ({ x: Math.round(q.x / G) * G, y: Math.round(q.y / G) * G });
    const units = Object.fromEntries([...c.pos.entries()].map(([u, q]) => [u, snapPos(q)]));
    const s = buildScene(p, view, scope, undefined, { ...opts, override: { ...opts.override, units } });
    const q = sceneQuality(s);
    if (qualityScore(q) < qualityScore(best.q)) best = { q, pos: new Map(Object.entries(units)) };
  }
  const positions: Record<Id, Pt> = {};
  for (const [u, q] of best.pos) { const s0 = start.get(u)!; if (s0.x !== q.x || s0.y !== q.y) positions[u] = q; }
  return { positions, before, after: best.q, improved: best.q !== before, tried: a.tried + b.tried };
}

/** “Dönüşleri azalt” sıralaması: önce rotasız, sonra dönüş, sonra kesişim, sonra uzunluk. */
export const bendScore = (q: Quality) => q.unrouted * 1e7 + q.bends * 100 + q.crossings * 40 + q.length / 200;

export interface BendResult {
  positions: Record<Id, Pt>;
  /** Bu görünümün değişen connector satır boşlukları (anahtar `görünüm:connectorId`); undefined = kayıt silinir */
  rowGap: Record<string, number | undefined>;
  /** Bu görünümün değişen port konumları (anahtar `görünüm:kenar|connectorId`); undefined = kayıt silinir */
  portOff: Record<string, number | undefined>;
  before: Quality; after: Quality; improved: boolean;
  /** İki noktalı (dönüşsüz) hat sayısı */
  straightBefore: number; straightAfter: number;
}

/** Dönüşsüz (iki noktalı) hat sayısı */
export function straightCount(s: Scene): number {
  return s.edges.filter((e) => e.ok && e.points.length === 2).length;
}

interface VSide { keys: string[]; offs: number[] }
interface VRow { conn: Id; gap: number; L: VSide; R: VSide; nMax: number }

/**
 * “Dönüşleri azalt”: hatların olabildiğince düz ve az dönüşlü gitmesi için
 *  1. sabitlenmemiş kartları dikeyde kaydırır (karşı connector'la aynı yüksekliğe),
 *  2. kartı uzatır: connector satırının üstüne boşluk ekler ya da var olan boşluğu azaltır,
 *  3. bağlantı noktalarını (port) kart kenarı boyunca kaydırır; satır gerektiği kadar uzar,
 * Splice/hub tek noktadır; sahne kurulurken bir karşı portun hizasına oturur.
 * Arama sanal modelde yapılır (buildScene ile aynı satır/port geometrisi), adaylar gerçek rotalamayla doğrulanır.
 * Başlangıç adayları: mevcut yerleşim ve katmanlı otomatik yerleşim. Yalnız gerçek ölçü iyileşirse öneri döner.
 * Deterministik; süre sınırlıdır.
 */
export function reduceBends(p: Project, view: ViewKind, scope: SceneScope = {}, opts: SceneOpts = {}, budgetMs = 2500): BendResult {
  const t0 = Date.now();
  const base = buildScene(p, view, scope, undefined, opts);
  const before = sceneQuality(base);
  const G = base.grid;
  const compact = !!base.compact;
  const head = compact ? HEADER_C : HEADER_H;
  const mine = (k: string) => k.startsWith(view + ':');
  const otherGap = Object.fromEntries(Object.entries(p.layout.rowGap ?? {}).filter(([k]) => !mine(k)));
  const otherOff = Object.fromEntries(Object.entries(p.layout.portOff ?? {}).filter(([k]) => !mine(k)));
  const curGap = Object.fromEntries(Object.entries(p.layout.rowGap ?? {}).filter(([k]) => mine(k)));
  const curOff = Object.fromEntries(Object.entries(p.layout.portOff ?? {}).filter(([k]) => mine(k)));
  const pinned = (u: Id) => !!p.layout.units[u]?.pinned;
  const startCur = new Map(base.cards.map((c) => [c.unitId, { x: c.x, y: c.y }]));
  const auto = autoLayoutPositions(p);
  const startAuto = new Map([...startCur.entries()].map(([u, q]) => [u, pinned(u) || !auto[u] ? q : { x: Math.round(auto[u].x / G) * G, y: Math.round(auto[u].y / G) * G }]));
  const snapG = (v: number) => Math.round(v / G) * G;
  const out = (budget: number) => Date.now() - t0 > budget;

  type Cand = { positions: Record<Id, Pt>; rowGap: Record<string, number>; portOff: Record<string, number> };
  const search = (start: Map<Id, Pt>, gap0: Record<string, number>, off0: Record<string, number>, until: number): Cand => {
    const units = Object.fromEntries(start);
    const sc = buildScene(p, view, scope, undefined, { ...opts, override: { ...opts.override, units }, rowGap: { ...otherGap, ...gap0 }, portOff: { ...otherOff, ...off0 }, improve: false });
    // sanal model: kart → satırlar → taraf portları (konumlar satır üstünden uzaklık)
    const rows = new Map<Id, VRow[]>();
    const where = new Map<string, { u: Id; r: number; side: 'L' | 'R'; i: number; x: number }>();
    for (const c of sc.cards) {
      const rs: VRow[] = [];
      c.rows.forEach((r, ri) => {
        const L: VSide = { keys: [], offs: [] }, R: VSide = { keys: [], offs: [] };
        for (const pt of r.ports) {
          const sd = pt.side === -1 ? L : R;
          const key = portOffKey(view, pt.edgeId, r.connectorId);
          where.set(pt.edgeId + '|' + r.connectorId, { u: c.unitId, r: ri, side: pt.side === -1 ? 'L' : 'R', i: sd.keys.length, x: pt.x });
          sd.keys.push(key); sd.offs.push(pt.y - r.y);
        }
        rs.push({ conn: r.connectorId, gap: Math.max(0, gap0[rowGapKey(view, r.connectorId)] ?? 0), L, R, nMax: Math.max(L.keys.length, R.keys.length) });
      });
      rows.set(c.unitId, rs);
    }
    const card0 = new Map(sc.cards.map((c) => [c.unitId, c]));
    const dy = new Map<Id, number>(sc.cards.map((c) => [c.unitId, 0]));
    // geometri: buildScene ile aynı kurallar (rowHeight, placeExplicit)
    const portY = new Map<string, number>();
    const rect = new Map<Id, Rect>();
    const layout = () => {
      for (const c of sc.cards) {
        let y = c.y + dy.get(c.unitId)! + head;
        rows.get(c.unitId)!.forEach((r, ri) => {
          const offs = [...r.L.offs, ...r.R.offs];
          const h = r.nMax ? rowHeight(r.nMax, offs.length ? Math.max(...offs) : null, compact) : rowHeight(0, null, compact);
          y += h ? r.gap : 0;
          for (const [sd, nm] of [[r.L, 'L'], [r.R, 'R']] as const) {
            const order = sd.offs.map((o, i) => ({ o, i })).sort((a, b) => a.o - b.o || a.i - b.i);
            const ys = placeExplicit(y, order.map((q) => q.o), G);
            order.forEach((q, k) => portY.set(`${c.unitId}|${ri}|${nm}|${q.i}`, ys[k]));
          }
          y += h;
        });
        rect.set(c.unitId, { x: c.x, y: c.y + dy.get(c.unitId)!, w: c.w, h: Math.max(y - (c.y + dy.get(c.unitId)!) + 8, head + (compact ? 8 : 24)) });
      }
    };
    const yOfW = (w: { u: Id; r: number; side: 'L' | 'R'; i: number }) => portY.get(`${w.u}|${w.r}|${w.side}|${w.i}`)!;
    // karşı karşıya bakan connector-connector çiftleri
    const pairs: { a: { u: Id; r: number; side: 'L' | 'R'; i: number; x: number }; b: { u: Id; r: number; side: 'L' | 'R'; i: number; x: number } }[] = [];
    for (const e of sc.edges) {
      if (!e.from.connectorId || !e.to.connectorId) continue;
      const a = where.get(e.id + '|' + e.from.connectorId), b = where.get(e.id + '|' + e.to.connectorId);
      if (!a || !b || a.u === b.u) continue;
      const [l, r] = a.x <= b.x ? [a, b] : [b, a];
      if (l.side === 'R' && r.side === 'L' && r.x - l.x >= 2 * G) pairs.push({ a: l, b: r });
    }
    const inner = (r: Rect) => ({ x: r.x + 2, y: r.y + 2, w: r.w - 4, h: r.h - 4 });
    const grow0 = new Map<Id, number>();
    layout();
    for (const [u, r] of rect) grow0.set(u, r.h);
    const score = () => {
      layout();
      for (const u of rect.keys()) { const r = rect.get(u)!; for (const v of rect.keys()) if (u < v && overlaps(r, rect.get(v)!, 16)) return -Infinity; }
      const lines: { y: number; x0: number; x1: number }[] = [];
      let straight = 0, miss = 0;
      for (const pr of pairs) {
        const ya = yOfW(pr.a), yb = yOfW(pr.b);
        if (ya !== yb) { miss += Math.min(Math.abs(ya - yb), 240); continue; }
        const x0 = pr.a.x, x1 = pr.b.x;
        let blocked = false;
        for (const r0 of rect.values()) { const r = inner(r0); if (ya > r.y && ya < r.y + r.h && x1 > r.x && x0 < r.x + r.w) { blocked = true; break; } }
        if (!blocked && lines.some((l) => l.y === ya && x1 > l.x0 && x0 < l.x1)) blocked = true;
        if (blocked) { miss += 120; continue; }
        lines.push({ y: ya, x0, x1 }); straight++;
      }
      let grow = 0; for (const [u, r] of rect) grow += Math.max(0, r.h - grow0.get(u)!);
      return straight * 1000 - miss - grow / 4;
    };
    let cur = score();
    const tryVals = (get: () => number, put: (v: number) => void, vals: Iterable<number>) => {
      const old = get(); let best = { sc: cur, v: old };
      for (const v of vals) { if (v === old) continue; put(v); const sv = score(); if (sv > best.sc + 1e-6) best = { sc: sv, v }; }
      put(best.v);
      if (best.v !== old) { cur = best.sc; return true; }
      layout();
      return false;
    };
    const order = [...sc.cards].sort((a, b) => a.x - b.x || a.y - b.y).map((c) => c.unitId);
    const deltas = (pred: (w: { u: Id; r: number; side: 'L' | 'R'; i: number }) => boolean) => {
      const ds = new Set<number>();
      for (const pr of pairs) { if (pred(pr.a)) ds.add(snapG(yOfW(pr.b) - yOfW(pr.a))); else if (pred(pr.b)) ds.add(snapG(yOfW(pr.a) - yOfW(pr.b))); }
      ds.delete(0);
      return ds;
    };
    for (let it = 0; it < 10 && Date.now() < until; it++) {
      let changed = false;
      // 1) kart kaydırma
      for (const u of order) {
        if (pinned(u) || Date.now() > until) continue;
        const ds = deltas((w) => w.u === u); const old = dy.get(u)!;
        if (tryVals(() => dy.get(u)!, (v) => dy.set(u, v), [...ds].map((d) => old + d))) changed = true;
      }
      // 2) kartı uzat: satır üstü boşluk
      for (const u of order) rows.get(u)!.forEach((r, ri) => {
        if (Date.now() > until) return;
        const ds = deltas((w) => w.u === u && w.r === ri);
        const vals = [...ds].map((d) => r.gap + d).filter((v) => v >= 0 && v <= 640);
        if (tryVals(() => r.gap, (v) => { r.gap = v; }, vals)) changed = true;
      });
      // 3) bağlantı noktasını kaydır: portu karşı porta hizala (satır gerekirse uzar)
      for (const u of order) rows.get(u)!.forEach((r, ri) => {
        for (const [sd, nm] of [[r.L, 'L'], [r.R, 'R']] as const) sd.offs.forEach((_, i) => {
          if (Date.now() > until) return;
          const ds = deltas((w) => w.u === u && w.r === ri && w.side === nm && w.i === i);
          const vals = [...ds].map((d) => sd.offs[i] + d).filter((v) => v >= 8 && v <= 960);
          if (tryVals(() => sd.offs[i], (v) => { sd.offs[i] = v; }, vals)) changed = true;
        });
      });
      if (!changed) break;
    }
    const positions: Record<Id, Pt> = {};
    for (const [u, q] of start) positions[u] = { x: q.x, y: q.y + dy.get(u)! };
    const rowGap: Record<string, number> = {}, portOff: Record<string, number> = {};
    for (const [u, rs] of rows) {
      void card0.get(u);
      for (const r of rs) {
        if (r.gap) rowGap[rowGapKey(view, r.conn)] = r.gap;
        for (const sd of [r.L, r.R]) sd.keys.forEach((k, i) => { portOff[k] = sd.offs[i]; });
      }
    }
    return { positions, rowGap, portOff };
  };

  const evalOf = (c: Cand, improve: boolean) => {
    const s = buildScene(p, view, scope, undefined, { ...opts, override: { ...opts.override, units: c.positions }, rowGap: { ...otherGap, ...c.rowGap }, portOff: { ...otherOff, ...c.portOff }, improve });
    return { q: sceneQuality(s), straight: straightCount(s) };
  };
  const cands: Cand[] = [];
  cands.push(search(startCur, curGap, curOff, t0 + budgetMs * 0.3));
  if (!out(budgetMs * 0.45)) cands.push(search(startAuto, {}, {}, t0 + budgetMs * 0.6));
  // kesişim belirgin artmasın: en çok %25 (+2)
  const okCross = (q: Quality) => q.crossings <= Math.ceil(before.crossings * 1.25) + 2;
  // eleme: hızlı rotalama (sök-yeniden-çiz yok); en iyi iki aday tam rotalamayla doğrulanır
  const screened: { c: Cand; sc: number }[] = [];
  const screen = (c: Cand) => {
    const ev = evalOf(c, false);
    if (okCross(ev.q) && ev.q.unrouted <= before.unrouted) screened.push({ c, sc: bendScore(ev.q) });
  };
  for (const c of cands) if (!screened.length || !out(budgetMs)) screen(c);
  screened.sort((a, b) => a.sc - b.sc);
  let best = { q: before, straight: straightCount(base), c: null as Cand | null };
  const straightBefore = best.straight;
  for (const x of screened.slice(0, 2)) {
    if (best.c && out(budgetMs * 1.5)) break;
    const ev = evalOf(x.c, true);
    if (okCross(ev.q) && bendScore(ev.q) < bendScore(best.q) - 1e-6) best = { ...ev, c: x.c };
  }
  const positions: Record<Id, Pt> = {};
  const rowGap: Record<string, number | undefined> = {}, portOff: Record<string, number | undefined> = {};
  if (best.c) {
    for (const [u, q] of Object.entries(best.c.positions)) { const s0 = startCur.get(u)!; if (s0.x !== q.x || s0.y !== q.y) positions[u] = q; }
    for (const k of new Set([...Object.keys(curGap), ...Object.keys(best.c.rowGap)])) { const nv = best.c.rowGap[k] || undefined; if (nv !== curGap[k]) rowGap[k] = nv; }
    for (const k of new Set([...Object.keys(curOff), ...Object.keys(best.c.portOff)])) { const nv = best.c.portOff[k]; if (nv !== curOff[k]) portOff[k] = nv; }
  }
  return { positions, rowGap, portOff, before, after: best.q, improved: !!best.c, straightBefore, straightAfter: best.straight };
}

export interface ArrangeResult {
  positions: Record<Id, Pt>;
  rowGap: Record<string, number | undefined>;
  portOff: Record<string, number | undefined>;
  before: Quality; after: Quality;
  straightBefore: number; straightAfter: number;
}

/**
 * Otomatik düzenle (2.4): iki aday ölçülür, az dönüşlü olan uygulanır:
 *  A. katmanlı yerleşim (sütunlar, connector satırı hizası) + “Dönüşleri azalt” araması,
 *  B. mevcut yerleşim + aynı arama.
 * Arama kart kaydırır, satır uzatır, port kaydırır. Sıralama bendScore (rotasız, dönüş, kesişim, uzunluk).
 * Sabitlenen kartlar yerinde kalır. Deterministik; süre sınırlıdır.
 */
export function arrangeLayout(p: Project, view: ViewKind, scope: SceneScope = {}, budgetMs = 7000): ArrangeResult {
  const base = buildScene(p, view, scope);
  const before = sceneQuality(base), straightBefore = straightCount(base);
  const mine = (k: string) => k.startsWith(view + ':');
  const auto = autoLayoutPositions(p);
  const ra = reduceBends(p, view, scope, { override: { units: auto }, rowGap: Object.fromEntries(Object.entries(p.layout.rowGap ?? {}).filter(([k]) => !mine(k))), portOff: Object.fromEntries(Object.entries(p.layout.portOff ?? {}).filter(([k]) => !mine(k))) }, budgetMs / 2);
  // A: katmanlı yerleşim; bu görünümün eski satır/port kayıtları yeni yerleşime uymaz, silinir
  const posA: Record<Id, Pt> = { ...auto, ...ra.positions };
  const gapA: Record<string, number | undefined> = Object.fromEntries(Object.keys(p.layout.rowGap ?? {}).filter(mine).map((k) => [k, undefined]));
  const offA: Record<string, number | undefined> = Object.fromEntries(Object.keys(p.layout.portOff ?? {}).filter(mine).map((k) => [k, undefined]));
  if (ra.improved) { Object.assign(gapA, ra.rowGap); Object.assign(offA, ra.portOff); }
  const a = { positions: posA, rowGap: gapA, portOff: offA, before, after: ra.improved ? ra.after : ra.before, straightBefore, straightAfter: ra.improved ? ra.straightAfter : ra.straightBefore };
  const rb = reduceBends(p, view, scope, {}, budgetMs / 2);
  if (!rb.improved || bendScore(a.after) <= bendScore(rb.after)) return a;
  return { positions: rb.positions, rowGap: rb.rowGap, portOff: rb.portOff, before, after: rb.after, straightBefore, straightAfter: rb.straightAfter };
}
