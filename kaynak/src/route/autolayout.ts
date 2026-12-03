import { indexOf, natCmp } from '../model/index';
import { Id, Project } from '../model/types';
import { buildScene, CARD_W } from './schematic';
import { segments } from './router';

/**
 * Katmanlı otomatik yerleşim (düz ve dik hatlar için):
 *  1. Unit grafı: kenar ağırlığı = aralarındaki wire sayısı.
 *  2. En bağlantılı unit merkez sütuna; BFS katmanları iki yana dağıtılır (ağırlık dengesi).
 *  3. Sütun içi sıra: komşuların ortalama konumuna göre (barycenter, 6 tur) — kesişim azalır.
 *  4. Dikey konum: her kart, bağlı olduğu kartların ortasına hizalanır (hat tek düz çizgi olsun),
 *     sonra çakışmalar aşağı itilerek çözülür. Sabitlenen (pinned) kartlar yerinde kalır.
 */
export function autoLayoutPositions(p: Project): Record<Id, { x: number; y: number }> {
  const idx = indexOf(p);
  const units = idx.units;
  if (!units.length) return {};
  const wgt = new Map<Id, Map<Id, number>>();
  const addW = (a: Id, b: Id) => { if (a === b) return; const m = wgt.get(a) ?? new Map(); m.set(b, (m.get(b) ?? 0) + 1); wgt.set(a, m); };
  for (const n of Object.values(p.nets)) {
    const us = [...new Set(idx.traceNet(n.id).pins.map((id) => p.connectors[p.pins[id].connectorId].unitId))];
    for (const a of us) for (const b of us) addW(a, b);
  }
  const deg = (u: Id) => [...(wgt.get(u)?.values() ?? [])].reduce((s, v) => s + v, 0);
  // kart yükseklikleri (mevcut sahneden)
  const scene = buildScene(p, 'physical');
  const hOf = new Map(scene.cards.map((c) => [c.unitId, c.h]));
  const H = (u: Id) => hOf.get(u) ?? 160;
  // 2) sütunlar
  const hub = [...units].sort((a, b) => deg(b.id) - deg(a.id) || natCmp(a.tag, b.tag))[0].id;
  const col = new Map<Id, number>([[hub, 0]]);
  let frontier = [hub];
  const sideLoad = { '-1': 0, '1': 0 };
  while (frontier.length) {
    const next: Id[] = [];
    for (const u of frontier) {
      const nbrs = [...(wgt.get(u)?.entries() ?? [])].filter(([v]) => !col.has(v)).sort((a, b) => b[1] - a[1]);
      for (const [v, w] of nbrs) {
        const c = col.get(u)!;
        let side: -1 | 1;
        if (c === 0) { side = sideLoad['-1'] <= sideLoad['1'] ? -1 : 1; sideLoad[String(side) as '1'] += w + H(v) / 200; }
        else side = c < 0 ? -1 : 1;
        col.set(v, c + side);
        next.push(v);
      }
    }
    frontier = next;
  }
  // bağlantısız unit'ler sağ en dış sütuna
  const maxC = Math.max(1, ...[...col.values()]);
  for (const u of units) if (!col.has(u.id)) col.set(u.id, maxC + 1);
  const cols = new Map<number, Id[]>();
  for (const [u, c] of col) (cols.get(c) ?? cols.set(c, []).get(c)!).push(u);
  const keys = [...cols.keys()].sort((a, b) => a - b);
  // 3) barycenter sıralama
  const order = new Map<Id, number>();
  for (const k of keys) cols.get(k)!.sort((a, b) => deg(b) - deg(a)).forEach((u, i) => order.set(u, i));
  for (let it = 0; it < 6; it++) {
    for (const k of (it % 2 ? [...keys].reverse() : keys)) {
      const list = cols.get(k)!;
      const bc = (u: Id) => { const m = wgt.get(u); if (!m) return order.get(u)!; let s = 0, n = 0; for (const [v, w] of m) if (col.get(v) !== k) { s += order.get(v)! * w; n += w; } return n ? s / n : order.get(u)!; };
      list.sort((a, b) => bc(a) - bc(b));
      list.forEach((u, i) => order.set(u, i));
    }
  }
  // 4) dikey yerleşim: önce yığ, sonra komşu ortasına hizala, çakışma çöz
  const GAP = 56, COLW = CARD_W + 300;
  const y = new Map<Id, number>();
  for (const k of keys) { let acc = 80; for (const u of cols.get(k)!) { y.set(u, acc); acc += H(u) + GAP; } }
  // Connector satırı hizalaması: u kartının connector'ı cu, v kartının cv ile bağlıysa y_u + off(cu) = y_v + off(cv) istenir
  const off = new Map<Id, number>();
  for (const c of scene.cards) for (const r of c.rows) off.set(r.connectorId, r.y + r.h / 2 - c.y);
  const cpair = new Map<Id, Map<string, { cu: Id; cv: Id; v: Id; w: number }>>();
  for (const n of Object.values(p.nets)) {
    const cs = [...new Set(idx.traceNet(n.id).pins.map((id) => p.pins[id].connectorId))];
    for (const cu of cs) for (const cv of cs) {
      const u = p.connectors[cu].unitId, v = p.connectors[cv].unitId;
      if (u === v) continue;
      const m = cpair.get(u) ?? cpair.set(u, new Map()).get(u)!;
      const k2 = cu + '|' + cv; const e = m.get(k2) ?? { cu, cv, v, w: 0 }; e.w++; m.set(k2, e);
    }
  }
  for (let it = 0; it < 10; it++) {
    for (const k of (it % 2 ? [...keys].reverse() : keys)) {
      const list = cols.get(k)!;
      const want = list.map((u) => {
        const m = cpair.get(u); if (!m) return y.get(u)!;
        let s = 0, n = 0;
        for (const e of m.values()) if (col.get(e.v) !== k) { s += (y.get(e.v)! + (off.get(e.cv) ?? 0) - (off.get(e.cu) ?? 0)) * e.w; n += e.w; }
        return n ? s / n : y.get(u)!;
      });
      // istenen konumlara yerleştir, sırayı koru, çakışmayı aşağı it
      let floor = 40;
      list.forEach((u, i) => { const v = Math.max(floor, Math.round(want[i] / 8) * 8); y.set(u, v); floor = v + H(u) + GAP; });
    }
  }
  const minY = Math.min(...[...y.values()]);
  const out: Record<Id, { x: number; y: number }> = {};
  for (const u of units) {
    const cur = p.layout.units[u.id];
    if (cur?.pinned) { out[u.id] = { x: cur.x, y: cur.y }; continue; }
    out[u.id] = { x: 80 + (col.get(u.id)! - keys[0]) * COLW, y: y.get(u.id)! - minY + 80 };
  }
  return out;
}

/** Hat kalitesi ölçüsü: toplam dönüş (bend) sayısı ve toplam uzunluk. */
export function routeQuality(p: Project, view: Parameters<typeof buildScene>[1] = 'physical') {
  const s = buildScene(p, view);
  const ok = s.edges.filter((e) => e.ok);
  const bends = ok.reduce((n, e) => n + Math.max(0, e.points.length - 2), 0);
  const len = segments(ok.map((e) => ({ id: e.id, points: e.points }))).reduce((n, g) => n + Math.abs(g.a.x - g.b.x) + Math.abs(g.a.y - g.b.y), 0);
  const straight = ok.filter((e) => e.points.length <= 2).length;
  return { edges: s.edges.length, unrouted: s.unrouted.length, overlapPx: s.overlapPx, bends, avgBends: +(bends / Math.max(1, ok.length)).toFixed(2), straight, length: Math.round(len), crossings: s.crossings.length };
}
