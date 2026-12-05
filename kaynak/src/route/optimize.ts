import { indexOf } from '../model/index';
import { Id, Project } from '../model/types';
import { autoLayoutPositions } from './autolayout';
import { buildScene, CARD_W, Scene, SceneOpts, SceneScope, ViewKind } from './schematic';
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
