import { indexOf, natCmp } from '../model/index';
import { Id, Project, SignalKind } from '../model/types';
import { connectorMate, MateState } from '../rules/mating';
import { crossings, GRID, intersects, overlapReport, Pt, Rect, RouteCost, RouteRequest, Router, segmentHitsRect, simplify } from './router';

export type ViewKind = 'physical' | 'harness' | 'general' | 'comm' | 'power' | 'ground';
/** Harness kimlik renkleri (beyaz zeminde ≥3:1, gri tonda ayrışan parlaklık) */
export const HARNESS_COLORS = ['#2459D3', '#B4361F', '#126548', '#6941AB', '#985000', '#0E7490', '#9D174D', '#3F6212', '#1E3A8A', '#7C2D12'];
export const VIEW_LABEL: Record<ViewKind, string> = {
  physical: 'Physical', harness: 'Kablaj map', general: 'Avionics', comm: 'Comm', power: 'Power', ground: 'Ground/Return',
};

export interface Port { edgeId: string; side: 1 | -1; x: number; y: number }
export interface CardRow { connectorId: Id; label: string; part: string; y: number; h: number; ports: Port[]; mate?: MateState; mateText?: string }
export interface Card { unitId: Id; x: number; y: number; w: number; h: number; tag: string; name: string; sub: string; rows: CardRow[] }
export interface SplicePoint { spliceId: Id; harnessId: Id; code: string; x: number; y: number; span?: number; kind?: 'splice' | 'hub'; color?: string; label?: string; wires?: number }
export interface Edge {
  id: string;
  kind: SignalKind;
  label: string;
  detail: string;
  from: { connectorId?: Id; spliceId?: Id };
  to: { connectorId?: Id; spliceId?: Id };
  harnessId?: Id;
  wireIds: Id[];
  netIds: Id[];
  arrow?: 'forward' | 'both';
  color?: string;
  width?: number;
  points: Pt[];
  ok: boolean;
  /** Güzergâh kullanıcı tarafından elle verildi (çizim katmanında saklı) */
  manual?: boolean;
}
export interface Label { edgeId: string; x: number; y: number; w: number; h: number; text: string; marker?: number; moved?: boolean }
export interface Scene {
  view: ViewKind;
  cards: Card[];
  splices: SplicePoint[];
  edges: Edge[];
  labels: Label[];
  markers: { n: number; edgeId: string; text: string }[];
  crossings: { at: Pt; over: string; under: string }[];
  bounds: Rect;
  unrouted: { edgeId: string; from: string; to: string }[];
  overlapPx: number;
  /** Sahnenin kurulduğu ızgara (px) */
  grid: number;
  /** Elle güzergâhı artık geçersiz olan (kart içinden geçen / uçları ters düşen) ve otomatik rotalanan kenarlar */
  manualDropped: string[];
  /** Connector'lar gizli: kartlar yalnız ad gösterir */
  compact?: boolean;
  /** İlk rotalamada kalan hat ince ızgarada yeniden denendi */
  retried?: boolean;
  /** Düz hat çizimi: her hat iki uç arasında tek çizgi (dönüş yok); splice/hub tek nokta */
  straight?: boolean;
}

export interface SceneOpts {
  /** Izgara adımı; verilmezse projenin Snap bayrağından: açık 16, kapalı 8 */
  grid?: number;
  /** Sürükleme önizlemesi: model değişmeden geçici konumlar */
  override?: { units?: Record<Id, Pt>; nodes?: Record<Id, Pt> };
  /** Sök-yeniden-çiz iyileştirmesi (varsayılan açık) */
  improve?: boolean;
  cost?: RouteCost;
  /** Önizleme: connector satır boşlukları (anahtar `görünüm:connectorId`); verilirse projedekinin yerine kullanılır */
  rowGap?: Record<string, number>;
  /** Splice/hub portlarını karşı connector portuyla aynı yüksekliğe hizala; verilmezse projenin alignSplices bayrağı */
  align?: boolean;
  /** İç kullanım: hizalama kapalı ikinci deneme */
  noAlign?: boolean;
  /** Önizleme: port konumları (anahtar `görünüm:kenar|connectorId`); verilirse projedekinin yerine kullanılır */
  portOff?: Record<string, number>;
  /** Önizleme: kart boyutları (kullanıcının kenardan verdiği genişlik / en az yükseklik) */
  sizes?: Record<Id, { w?: number; h?: number }>;
  /** Hat çizimi; verilmezse projenin ortho bayrağından (yoksa düz) */
  style?: 'straight' | 'ortho';
}

/** Elle güzergâh ve etiket kaydı görünüme özgüdür: aynı connector çifti başka görünümde farklı kenardır. */
export const routeKey = (view: ViewKind, edgeId: string) => `${view}:${edgeId}`;

/** Port çıkışında düz kalan kısa parça (px) */
export const stubPx = (grid: number) => (grid >= 16 ? 32 : 24);

/**
 * Dik açılı bir güzergâhın i. segmentini kendi doğrultusuna dik kaydırır (yatay segment → yeni y, dikey → yeni x).
 * Port'a değen ilk/son segment taşınırken port çıkışında kısa yatay parça bırakılır; hat karttan daima yatay çıkar.
 */
export function moveSegment(points: Pt[], i: number, v: number, stub = 24): Pt[] {
  let pts = points.map((q) => ({ x: q.x, y: q.y }));
  if (pts.length < 2 || i < 0 || i > pts.length - 2) return pts;
  const horiz = pts[i].y === pts[i + 1].y;
  if (i === 0 && horiz) {
    const a = pts[0], b = pts[1]; const dir = Math.sign(b.x - a.x) || 1;
    pts.splice(1, 0, { x: a.x + dir * Math.min(stub, Math.abs(b.x - a.x) / 2 || stub), y: a.y }); i = 1;
  }
  if (i === pts.length - 2 && horiz) {
    const a = pts[pts.length - 1], b = pts[pts.length - 2]; const dir = Math.sign(b.x - a.x) || 1;
    pts.splice(pts.length - 1, 0, { x: a.x + dir * Math.min(stub, Math.abs(b.x - a.x) / 2 || stub), y: a.y });
  }
  // segment uçlarını çoğalt: komşu segmentler dik bağlantı olarak kalır, doğrusal olanlar sadeleşir
  const a2 = { ...pts[i] }, b2 = { ...pts[i + 1] };
  if (horiz) { a2.y = v; b2.y = v; } else { a2.x = v; b2.x = v; }
  pts = [...pts.slice(0, i + 1), a2, b2, ...pts.slice(i + 1)];
  return simplify(pts);
}

/**
 * Saklanan elle güzergâhı güncel port konumlarına uydurur: ara dikey parçalar yerinde kalır, uçtaki yatay parçalar
 * portun yeni yüksekliğine kayar. Port çıkış yönü bozulursa null (otomatik rotaya dönülür).
 */
export function adaptRoute(stored: Pt[], from: Pt, fromDir: 1 | -1, to: Pt, toDir: 1 | -1, stub = 16): Pt[] | null {
  if (!stored || stored.length < 4) return null;
  let pts = stored.map((q) => ({ x: q.x, y: q.y }));
  const d = (a: Pt, b: Pt) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  if (d(pts[0], to) + d(pts[pts.length - 1], from) < d(pts[0], from) + d(pts[pts.length - 1], to)) pts.reverse();
  const inner = pts.slice(1, -1);
  if (pts[0].y !== inner[0].y || pts[pts.length - 1].y !== inner[inner.length - 1].y) return null;
  if (inner.length < 2) return null;
  inner[0].y = from.y; inner[inner.length - 1].y = to.y;
  if ((inner[0].x - from.x) * fromDir < stub || (inner[inner.length - 1].x - to.x) * toDir < stub) return null;
  const out = simplify([from, ...inner, to]);
  for (let k = 1; k < out.length; k++) if (out[k].x !== out[k - 1].x && out[k].y !== out[k - 1].y) return null;
  return out;
}

export type Measure = (text: string, sizePx: number, bold?: boolean) => number;
export const approxMeasure: Measure = (t, s, b) => {
  let w = 0;
  for (const ch of t) w += /[ilI.,:;|!'1j]/.test(ch) ? 0.3 : /[mwMW@]/.test(ch) ? 0.85 : /[A-Z0-9ĞŞİÖÜÇ]/.test(ch) ? 0.64 : 0.55;
  return w * s * (b ? 1.06 : 1);
};

export const CARD_W = 240, HEADER_H = 52, ROW_MIN = 32, PORT_GAP = 16;
/** Kenardan yeniden boyutlandırmada en küçük kart genişliği (px) */
export const CARD_MIN_W = 120;
/** Kart genişliği: kullanıcının verdiği (en az CARD_MIN_W) ya da varsayılan */
export const cardWidth = (w: number | undefined) => (typeof w === 'number' && w > 0 ? Math.max(CARD_MIN_W, Math.round(w)) : CARD_W);
/** Düz hat çizimi mi: önizleme seçeneği, yoksa proje bayrağı (varsayılan düz) */
export const isStraight = (p: Project, opts: { style?: 'straight' | 'ortho' } = {}) => (opts.style ? opts.style === 'straight' : !p.layout.flags?.ortho);
/** Connector'lar gizliyken kart başlığı (yalnız ad) */
export const HEADER_C = 40;
export const rowGapKey = (view: ViewKind, connectorId: Id) => `${view}:${connectorId}`;
export const portOffKey = (view: ViewKind, edgeKey: string, connectorId: Id) => `${view}:${edgeKey}|${connectorId}`;
/** Satırda iki port arası (px) */
export const portStep = (grid: number) => Math.max(PORT_GAP, grid);
/** Satır yüksekliği: varsayılan (port sayısından) ya da elle/eniyileme ile verilen en alt port konumundan */
export function rowHeight(nMax: number, maxOff: number | null, compact: boolean): number {
  const def = compact ? nMax * PORT_GAP : Math.max(ROW_MIN, Math.max(nMax, 1) * PORT_GAP + 16);
  return maxOff === null ? def : Math.max(def, maxOff + (compact ? 8 : 16));
}
/** Verilen konumlu taraf: sırayla, en az bir port aralığıyla (konum ızgaraya oturur) */
export function placeExplicit(rowY: number, offs: number[], grid: number): number[] {
  const out: number[] = []; let prev = -Infinity;
  for (const o of offs) { const y = Math.max(Math.round((rowY + Math.max(8, o)) / grid) * grid, prev + portStep(grid)); out.push(y); prev = y; }
  return out;
}
/** Ortalanmış taraf (varsayılan) */
export function placeCentered(rowY: number, h: number, n: number, grid: number): number[] {
  const start = Math.round((rowY + h / 2 - ((n - 1) * PORT_GAP) / 2) / grid) * grid;
  return Array.from({ length: n }, (_, i) => start + i * portStep(grid));
}

interface RawEdge { key: string; kind: SignalKind; label: string; detail: string; from: { connectorId?: Id; spliceId?: Id }; to: { connectorId?: Id; spliceId?: Id }; harnessId?: Id; wireIds: Id[]; netIds: Id[]; arrow?: 'forward' | 'both' }

const KIND_VIEW: Record<ViewKind, SignalKind[] | null> = {
  physical: null, harness: null, general: ['comm', 'power', 'discrete', 'analog'], comm: ['comm'], power: ['power'], ground: ['ground', 'shield'],
};

export interface SceneScope { subsystemId?: Id; harnessId?: Id; unitIds?: Id[] }

function collectEdges(p: Project, view: ViewKind, scope: SceneScope): RawEdge[] {
  const idx = indexOf(p);
  const map = new Map<string, RawEdge>();
  const inScopeUnit = (uId: Id) => (!scope.subsystemId || p.units[uId]?.subsystemId === scope.subsystemId) && (!scope.unitIds || scope.unitIds.includes(uId));
  if (view === 'harness') {
    // Kablaj haritası: iki uçlu kablaj iki connector arasında tek düz hat; çok uçlu kablajda uçlar küçük bir
    // ayrılma noktasında (hub) birleşir. Kablaj adı ayrı kutu değil, hattın üstünde etikettir. Kalınlık = hat sayısı.
    const hideBranches = !!p.layout.flags?.hideBranches;
    for (const h of idx.harnesses) {
      if (scope.harnessId && h.id !== scope.harnessId) continue;
      const ws = idx.wiresOfHarness(h.id);
      const ends = idx.endsOf(h.id).filter((e) => { const c = p.connectors[e.connectorId]; return c && inScopeUnit(c.unitId); });
      const wiresAt = (cId: Id) => ws.filter((w) => [w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === cId)).map((w) => w.id);
      if (ends.length === 2 && ends[0].connectorId !== ends[1].connectorId) {
        const [a, b] = ends;
        const key = `hw|${h.id}`;
        map.set(key, { key, kind: 'comm', label: hideBranches ? h.code : `${h.code} · ${a.branchCode}–${b.branchCode}`, detail: '', from: { connectorId: a.connectorId }, to: { connectorId: b.connectorId }, harnessId: h.id, wireIds: ws.map((w) => w.id), netIds: [] });
        continue;
      }
      for (const e of ends) {
        const c = p.connectors[e.connectorId];
        const wireIds = wiresAt(c.id);
        map.set(`hub|${h.id}|${c.id}`, { key: `hub|${h.id}|${c.id}`, kind: 'comm', label: hideBranches ? '' : e.branchCode, detail: '', from: { connectorId: c.id }, to: { spliceId: 'hub:' + h.id }, harnessId: h.id, wireIds, netIds: [] });
      }
    }
  } else if (view === 'physical') {
    for (const w of Object.values(p.wires)) {
      if (scope.harnessId && w.harnessId !== scope.harnessId) continue;
      const na = w.a.kind === 'pin' ? { connectorId: w.a.connectorId } : { spliceId: w.a.spliceId };
      const nb = w.b.kind === 'pin' ? { connectorId: w.b.connectorId } : { spliceId: w.b.spliceId };
      if (w.a.kind === 'pin' && !inScopeUnit(w.a.unitId)) continue;
      if (w.b.kind === 'pin' && !inScopeUnit(w.b.unitId)) continue;
      const ka = na.connectorId ?? na.spliceId!, kb = nb.connectorId ?? nb.spliceId!;
      const [f, t] = ka < kb ? [na, nb] : [nb, na];
      const key = `${w.harnessId}|${f.connectorId ?? f.spliceId}|${t.connectorId ?? t.spliceId}`;
      let e = map.get(key);
      if (!e) { e = { key, kind: p.nets[w.netId]?.kind ?? 'unknown', label: '', detail: '', from: f, to: t, harnessId: w.harnessId, wireIds: [], netIds: [] }; map.set(key, e); }
      e.wireIds.push(w.id); if (!e.netIds.includes(w.netId)) e.netIds.push(w.netId);
      if (e.kind !== (p.nets[w.netId]?.kind ?? 'unknown')) e.kind = 'unknown';
    }
    for (const e of map.values()) {
      const h = p.harnesses[e.harnessId!];
      e.label = e.wireIds.length === 1 ? idx.wireCode(p.wires[e.wireIds[0]]) : `${h?.code ?? '?'} · ${e.wireIds.length} hat`;
      e.detail = e.wireIds.map((id) => idx.wireCode(p.wires[id])).join(', ');
      if (e.kind === 'unknown') e.kind = 'discrete';
    }
  } else {
    const kinds = KIND_VIEW[view];
    const ifCount = new Map<RawEdge, Map<string, number>>();
    for (const net of Object.values(p.nets)) {
      if (kinds && !kinds.includes(net.kind)) continue;
      const tr = idx.traceNet(net.id);
      if (scope.harnessId && !tr.wires.some((w) => w.harnessId === scope.harnessId)) continue;
      // Avionics görünümü işletim arayüzlerini gösterir; test/bakım uçları fiziksel ve ilgili görünümlerde kalır
      const pins = tr.pins.map((id) => p.pins[id]).filter((x) => x && inScopeUnit(p.connectors[x.connectorId].unitId) && !(view === 'general' && x.scope === 'test'));
      if (pins.length < 2) continue;
      const src = pins.find((x) => x.direction === 'out') ?? pins[0];
      for (const o of pins) {
        if (o === src) continue;
        const ca = src.connectorId, cb = o.connectorId;
        if (ca === cb) continue;
        const label = view === 'general' ? (src.protocol || kindShort(net.kind)) : view === 'comm' ? [src.protocol || 'Comm', src.pairGroup && !src.pairGroup.startsWith(src.protocol ?? '#') ? src.pairGroup : src.channel ? 'K' + src.channel : ''].filter(Boolean).join(' ') : view === 'power' ? (/(\d+(?:[.,]\d+)?\s?V(?:AC|DC)?)/i.exec(src.signal)?.[1]?.toUpperCase() ?? 'Power') : (net.kind === 'shield' ? 'Shield' : 'Return');
        // Genel görünüm: connector çifti başına tek işlevsel arayüz hattı, etikette arayüz listesi
        const key = view === 'general' ? `${ca}|${cb}` : `${ca}|${cb}|${label}`;
        const rkey = view === 'general' ? `${cb}|${ca}` : `${cb}|${ca}|${label}`;
        let e = map.get(key) ?? map.get(rkey);
        if (!e) { e = { key, kind: net.kind, label, detail: '', from: { connectorId: ca }, to: { connectorId: cb }, wireIds: [], netIds: [], arrow: view === 'general' ? undefined : src.direction === 'out' && o.direction === 'in' ? 'forward' : src.direction === 'bidir' ? 'both' : undefined }; map.set(key, e); }
        if (!e.netIds.includes(net.id)) { e.netIds.push(net.id); const c = ifCount.get(e) ?? new Map<string, number>(); c.set(label, (c.get(label) ?? 0) + 1); ifCount.set(e, c); }
        for (const w of tr.wires) if (!e.wireIds.includes(w.id)) e.wireIds.push(w.id);
      }
    }
    const rank: SignalKind[] = ['comm', 'power', 'discrete', 'analog', 'ground', 'shield'];
    for (const e of map.values()) {
      const c = ifCount.get(e)!;
      e.detail = e.netIds.map((id) => p.nets[id].label).join(', ');
      if (view === 'general') {
        // çift uçlu arayüzler (±) tek arayüz sayılır
        e.label = [...c.entries()].map(([l, n]) => (l === 'Power' || l === 'Discrete' || l === 'Analog' ? (n > 1 ? `${l} ×${n}` : l) : l)).join(' · ');
        e.kind = rank.find((k) => e.netIds.some((id) => p.nets[id].kind === k)) ?? e.kind;
      } else if (e.netIds.length > 1) e.label += ` ×${e.netIds.length}`;
    }
  }
  return [...map.values()];
}
const kindShort = (k: SignalKind) => ({ comm: 'Veri', power: 'Power', ground: 'Return', discrete: 'Discrete', shield: 'Shield', analog: 'Analog', unknown: '?' }[k]);

export function buildScene(p: Project, view: ViewKind, scope: SceneScope = {}, measure: Measure = approxMeasure, opts: SceneOpts = {}): Scene {
  const G = opts.grid ?? (p.layout.flags?.snap ? 16 : GRID);
  const snap = (v: number) => Math.round(v / G) * G;
  const idx = indexOf(p);
  const raw = collectEdges(p, view, scope);
  // Kapsamdaki unit’ler
  let units = idx.units.filter((u) => (!scope.subsystemId || u.subsystemId === scope.subsystemId) && (!scope.unitIds || scope.unitIds.includes(u.id)));
  if (scope.harnessId) {
    const used = new Set<Id>();
    for (const e of raw) for (const n of [e.from, e.to]) if (n.connectorId) used.add(p.connectors[n.connectorId].unitId);
    units = units.filter((u) => used.has(u.id));
  }
  const straight = isStraight(p, opts);
  const sizeOf = (uId: Id) => opts.sizes?.[uId] ?? p.layout.units[uId] ?? {};
  const cw = (uId: Id) => cardWidth(sizeOf(uId).w);
  const unitPos = new Map<Id, Pt>();
  units.forEach((u, i) => {
    const l = opts.override?.units?.[u.id] ?? p.layout.units[u.id] ?? { x: 80 + (i % 4) * 380, y: 80 + Math.floor(i / 4) * 300 };
    unitPos.set(u.id, { x: snap(l.x), y: snap(l.y) });
  });
  const connUnit = (cId: Id) => p.connectors[cId]?.unitId;
  // Splice konumları: bağlı connector’larin ağırlık merkezi
  const spliceIds = new Set<Id>();
  for (const e of raw) for (const n of [e.from, e.to]) if (n.spliceId) spliceIds.add(n.spliceId);
  const approxConnPt = (cId: Id): Pt => { const uid = connUnit(cId)!; const u = unitPos.get(uid)!; return { x: u.x + cw(uid) / 2, y: u.y + HEADER_H + 20 }; };
  const splices: SplicePoint[] = [];
  const splicePos = new Map<Id, Pt>();
  const connEdges = new Map<Id, number>();
  for (const e of raw) for (const n of [e.from, e.to]) if (n.connectorId) connEdges.set(n.connectorId, (connEdges.get(n.connectorId) ?? 0) + 1);
  const hubCode = (sId: Id) => (sId.startsWith('hub:') ? p.harnesses[sId.slice(4)]?.code ?? '' : p.splices[sId]?.code ?? '');
  for (const sId of [...spliceIds].sort((a, b) => natCmp(hubCode(a), hubCode(b)))) {
    const nbrs: Pt[] = [];
    for (const e of raw) {
      if (e.from.spliceId === sId && e.to.connectorId && unitPos.has(connUnit(e.to.connectorId)!)) nbrs.push(approxConnPt(e.to.connectorId));
      if (e.to.spliceId === sId && e.from.connectorId && unitPos.has(connUnit(e.from.connectorId)!)) nbrs.push(approxConnPt(e.from.connectorId));
    }
    if (!nbrs.length) continue;
    const c0 = { x: snap(nbrs.reduce((s, q) => s + q.x, 0) / nbrs.length), y: snap(nbrs.reduce((s, q) => s + q.y, 0) / nbrs.length) };
    // Ağırlık merkezine en yakın, kartlardan ve diğer splice'lardan açıklığı olan nokta (port çıkışı için yer kalır)
    // Kart yüksekliği: satır yüksekliği connector’a değen kenar sayısıyla büyür (temkinli tahmin)
    const cardBox = [...unitPos.entries()].map(([uid, u]) => ({ x: u.x, y: u.y, w: cw(uid), h: HEADER_H + 8 + idx.connectors(uid).reduce((s, c) => s + Math.max(ROW_MIN, (connEdges.get(c.id) ?? 0) * PORT_GAP + 16), 0) }));
    // hub'lar daha geniş (gövde + port çıkışı); aralarında ve kartlara karşı daha büyük açıklık
    const isHub = sId.startsWith('hub:');
    const mx = isHub ? 80 : 72, my = isHub ? 48 : 40, sx = isHub ? 144 : 96, sy = isHub ? 96 : 96;
    const free = (q: Pt) => !cardBox.some((b) => q.x > b.x - mx && q.x < b.x + b.w + mx && q.y > b.y - my && q.y < b.y + b.h + my)
      && ![...splicePos.entries()].some(([id, s]) => { const both = isHub || id.startsWith('hub:'); return Math.abs(s.x - q.x) < (both ? sx : 96) && Math.abs(s.y - q.y) < (both ? sy : 96); });
    let pt = c0;
    const fixed = opts.override?.nodes?.[sId] ?? p.layout.nodes?.[sId];
    if (fixed) pt = { x: snap(fixed.x), y: snap(fixed.y) };
    else if (!free(pt)) {
      const cands: Pt[] = [];
      const R = isHub ? 24 : 12;
      for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) cands.push({ x: snap(c0.x + dx * 24), y: snap(c0.y + dy * 24) });
      cands.sort((a, b) => Math.hypot(a.x - c0.x, a.y - c0.y) - Math.hypot(b.x - c0.x, b.y - c0.y));
      pt = cands.find(free) ?? { x: c0.x, y: Math.max(...cardBox.map((b) => b.y + b.h)) + 96 };
    }
    splicePos.set(sId, pt);
    if (sId.startsWith('hub:')) {
      const h = p.harnesses[sId.slice(4)];
      const hi = idx.harnesses.findIndex((x) => x.id === h.id);
      splices.push({ spliceId: sId, harnessId: h.id, code: h.code, kind: 'hub', color: HARNESS_COLORS[hi % HARNESS_COLORS.length], label: h.name, wires: idx.wiresOfHarness(h.id).length, ...pt });
    } else splices.push({ spliceId: sId, harnessId: p.splices[sId].harnessId, code: `${p.harnesses[p.splices[sId].harnessId]?.code}/${p.splices[sId].code}`, kind: 'splice', ...pt });
  }
  const edges = raw.filter((e) => [e.from, e.to].every((n) => (n.connectorId ? unitPos.has(connUnit(n.connectorId)!) : splicePos.has(n.spliceId!))));
  // Port tarafları: connector için elle seçilen taraf, yoksa karşı ucun bulunduğu yön
  const nodeCenter = (n: { connectorId?: Id; spliceId?: Id }): Pt => (n.connectorId ? approxConnPt(n.connectorId) : splicePos.get(n.spliceId!)!);
  const forced = p.layout.sides ?? {};
  const portsByConn = new Map<Id, { edge: RawEdge; side: 1 | -1; other: { connectorId?: Id; spliceId?: Id }; ox: number }[]>();
  for (const e of edges) for (const [n, o] of [[e.from, e.to], [e.to, e.from]] as const) {
    if (!n.connectorId) continue;
    const me = nodeCenter(n), other = nodeCenter(o);
    const side: 1 | -1 = forced[n.connectorId] ?? (other.x >= me.x ? 1 : -1);
    const arr = portsByConn.get(n.connectorId) ?? [];
    arr.push({ edge: e, side, other: o, ox: other.x });
    portsByConn.set(n.connectorId, arr);
  }
  // Satır geometrisi sıradan bağımsızdır (yalnız taraf başına port sayısı): önce satırlar, sonra port sırası
  // Connector'lar gizliyse kart yalnız ad gösterir: başlık kısalır, bağlantısız connector yer kaplamaz, satırlar port kadar
  const compact = !!p.layout.flags?.hideConnectors;
  const head = compact ? HEADER_C : HEADER_H;
  const gapOf = (cId: Id) => Math.max(0, (opts.rowGap ?? p.layout.rowGap)?.[rowGapKey(view, cId)] ?? 0);
  const offMap = opts.portOff ?? p.layout.portOff;
  /** Bir taraftaki tüm portların konum kaydı varsa konumlar, yoksa null */
  const sideOffs = (list: { edge: RawEdge }[], cId: Id): number[] | null => {
    if (!offMap || !list.length) return null;
    const o = list.map((x) => offMap[portOffKey(view, x.edge.key, cId)]);
    return o.every((v) => typeof v === 'number') ? (o as number[]) : null;
  };
  const rowGeo = new Map<Id, { y: number; h: number }>();
  for (const u of units) {
    let y = unitPos.get(u.id)!.y + head;
    for (const c of idx.connectors(u.id)) {
      const ports = portsByConn.get(c.id) ?? [];
      const L = ports.filter((x) => x.side === -1), R = ports.filter((x) => x.side === 1);
      const n0 = Math.max(L.length, R.length);
      const offs = [sideOffs(L, c.id), sideOffs(R, c.id)].filter(Boolean).flat() as number[];
      const h = n0 ? rowHeight(n0, offs.length ? Math.max(...offs) : null, compact) : rowHeight(0, null, compact);
      y += h ? gapOf(c.id) : 0;
      rowGeo.set(c.id, { y, h });
      y += h;
    }
  }
  // Karşı ucun gerçek satır yüksekliğine göre sırala: yukarı giden hat üstten, aşağı giden alttan çıkar (fan kesişmez)
  const otherY = (o: { connectorId?: Id; spliceId?: Id }) => { if (o.connectorId) { const g = rowGeo.get(o.connectorId); if (g) return g.y + g.h / 2; } return nodeCenter(o).y; };
  const cards: Card[] = [];
  const portOf = new Map<string, Port>(); // edgeKey|connId
  for (const u of units) {
    const pos = unitPos.get(u.id)!;
    let y = pos.y + head;
    const rows: CardRow[] = [];
    for (const c of idx.connectors(u.id)) {
      const ports = portsByConn.get(c.id) ?? [];
      y = rowGeo.get(c.id)!.y;
      const left = ports.filter((x) => x.side === -1).sort((a, b) => otherY(a.other) - otherY(b.other) || a.ox - b.ox || (a.edge.key < b.edge.key ? -1 : 1));
      const right = ports.filter((x) => x.side === 1).sort((a, b) => otherY(a.other) - otherY(b.other) || b.ox - a.ox || (a.edge.key < b.edge.key ? -1 : 1));
      const h = rowGeo.get(c.id)!.h;
      const mr = connectorMate(p, c.id);
      const row: CardRow = { connectorId: c.id, label: c.label, part: c.catalogPartId ? p.catalog[c.catalogPartId]?.partNumber ?? '' : '', y, h, ports: [], mate: mr?.state, mateText: mr?.text };
      for (const [list0, side] of [[left, -1], [right, 1]] as const) {
        const offs = sideOffs(list0, c.id);
        // konumu verilen tarafta sıra konuma göre; diğerinde karşı uca göre
        const list = offs ? list0.map((x, i) => ({ x, o: offs[i] })).sort((a, b) => a.o - b.o).map((q) => q.x) : list0;
        const ys = offs ? placeExplicit(y, [...offs].sort((a, b) => a - b), G) : placeCentered(y, h, list.length, G);
        list.forEach((x, i) => {
          const port: Port = { edgeId: x.edge.key, side, x: side === 1 ? pos.x + cw(u.id) : pos.x, y: ys[i] };
          row.ports.push(port);
          portOf.set(x.edge.key + '|' + c.id, port);
        });
      }
      rows.push(row);
      y += h;
    }
    const sub = [u.subsystemId ? p.subsystems[u.subsystemId]?.name : '', u.partNumber].filter(Boolean).join(' · ');
    const minH = sizeOf(u.id).h;
    const natH = Math.max(y - pos.y + 8, head + (compact ? 8 : 24));
    cards.push({ unitId: u.id, x: pos.x, y: pos.y, w: cw(u.id), h: typeof minH === "number" && minH > natH ? Math.round(minH) : natH, tag: u.tag, name: u.name, sub, rows });
  }
  // Rotalama
  const all = cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
  for (const s of splices) all.push({ x: s.x - 4, y: s.y - 4, w: 8, h: 8 });
  const bx0 = Math.min(0, ...all.map((r) => r.x)) - 240, by0 = Math.min(0, ...all.map((r) => r.y)) - 240;
  const bx1 = Math.max(800, ...all.map((r) => r.x + r.w)) + 240, by1 = Math.max(600, ...all.map((r) => r.y + r.h)) + 240;
  const bounds = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
  const router = new Router(bounds, cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })), G >= 16 ? 0 : 8, G, opts.cost);
  const stub = Math.max(1, Math.round(stubPx(G) / G));
  // Splice portları: her kenar splice çubuğu üzerinde ayrı bir noktaya bağlanır
  const splicePort = new Map<string, { pt: Pt; dir: 1 | -1 }>();
  const spliceRects: Rect[] = [];
  const cardPad = cards.map((c) => ({ x: c.x - 8, y: c.y - 8, w: c.w + 16, h: c.h + 16 }));
  let anyAligned = false;
  for (const s of splices) {
    const bySide: Record<string, { key: string; oy: number; want: number }[]> = { '1': [], '-1': [] };
    for (const e of edges) for (const [n, o] of [[e.from, e.to], [e.to, e.from]] as const) {
      if (n.spliceId !== s.spliceId) continue;
      const oc = nodeCenter(o);
      const op = o.connectorId ? portOf.get(e.key + '|' + o.connectorId) : undefined;
      bySide[oc.x >= s.x ? '1' : '-1'].push({ key: e.key, oy: oc.y, want: op ? op.y : oc.y });
    }
    const off = s.kind === 'hub' ? 8 : G >= 16 ? 0 : 4;
    const hw = s.kind === 'hub' ? 8 : 4, hh = s.kind === 'hub' ? 8 : 4;
    const step = Math.max(PORT_GAP, G);
    // Düz hat için: splice çubuğu üzerindeki port, karşı connector portuyla aynı yükseklikte (çubuk gerektiği kadar uzar).
    // Konumu elle verilmemiş düğümde ve çubuk bir karta değmiyorsa uygulanır; yoksa portlar merkez çevresine dizilir.
    const fixed = !!(opts.override?.nodes?.[s.spliceId] ?? p.layout.nodes?.[s.spliceId]);
    if (straight) {
      // Düz çizim: düğüm tek nokta; tüm dallar bu noktada birleşir
      for (const side of ['1', '-1']) for (const x of bySide[side]) splicePort.set(x.key + '|' + s.spliceId, { pt: { x: s.x, y: s.y }, dir: side === '1' ? 1 : -1 });
      s.span = 0;
      const rect = { x: s.x - 6, y: s.y - 6, w: 12, h: 12 };
      spliceRects.push(rect);
      continue;
    }
    let aligned: Map<string, number> | null = null;
    const items = [...bySide['1'], ...bySide['-1']];
    if (!fixed && items.length && !opts.noAlign && (opts.align ?? !!p.layout.flags?.alignSplices)) {
      const wants = items.map((x) => x.want).sort((a, b) => a - b);
      const cy0 = snap(wants[Math.floor((wants.length - 1) / 2)]);
      // pencere: çubuk en çok uç sayısı kadar port aralığı uzar; dışarıda kalan uç pencere kenarına bağlanır
      for (const L of [Math.max(64, items.length * step), Math.max(step, Math.ceil(items.length / 2) * step)]) {
        const m = new Map<string, number>();
        let lo = Infinity, hi = -Infinity;
        for (const side of ['1', '-1']) {
          let prev = -Infinity;
          for (const x of [...bySide[side]].sort((a, b) => a.want - b.want || a.oy - b.oy)) {
            const y = Math.max(Math.min(Math.max(snap(x.want), cy0 - L), cy0 + L), prev + step);
            m.set(x.key, y); prev = y; lo = Math.min(lo, y); hi = Math.max(hi, y);
          }
        }
        const cy = snap((lo + hi) / 2);
        const span0 = Math.max(cy - lo, hi - cy);
        const rect = { x: s.x - hw, y: cy - span0 - hh, w: hw * 2, h: span0 * 2 + hh * 2 };
        if (cardPad.some((r) => intersects(r, rect)) || spliceRects.some((r) => intersects({ x: r.x - 8, y: r.y - 8, w: r.w + 16, h: r.h + 16 }, rect))) continue;
        aligned = m; s.y = cy; anyAligned = true;
        break;
      }
    }
    let span = 0;
    for (const side of ['1', '-1']) {
      const list = bySide[side].sort((a, b) => a.oy - b.oy);
      list.forEach((x, i) => {
        const y = aligned ? aligned.get(x.key)! : s.y + snap((i - (list.length - 1) / 2) * step);
        span = Math.max(span, Math.abs(y - s.y));
        splicePort.set(x.key + '|' + s.spliceId, { pt: { x: s.x + (side === '1' ? off : -off), y }, dir: side === '1' ? 1 : -1 });
      });
    }
    s.span = span;
    const rect = { x: s.x - hw, y: s.y - span - hh, w: hw * 2, h: span * 2 + hh * 2 };
    spliceRects.push(rect);
    router.block(rect);
  }
  const endpoint = (e: RawEdge, n: { connectorId?: Id; spliceId?: Id }, _other: { connectorId?: Id; spliceId?: Id }): { pt: Pt; dir: 1 | -1 } => {
    if (n.connectorId) { const pt = portOf.get(e.key + '|' + n.connectorId)!; return { pt: { x: pt.x, y: pt.y }, dir: pt.side }; }
    return splicePort.get(e.key + '|' + n.spliceId)!;
  };
  const reqs: (RouteRequest & { edge: RawEdge })[] = edges.map((e) => {
    let a = endpoint(e, e.from, e.to), b = endpoint(e, e.to, e.from);
    // yön geometriye göre sabitlenir (kimlik sırasından bağımsız)
    if (a.pt.x > b.pt.x || (a.pt.x === b.pt.x && a.pt.y > b.pt.y)) [a, b] = [b, a];
    // demet grubu: aynı harness (fiziksel / harness map) ya da aynı hat türü (architecture görünümleri)
    return { id: e.key, from: a.pt, fromDir: a.dir, to: b.pt, toDir: b.dir, edge: e, group: e.harnessId ?? e.kind };
  });
  // Kimlikten ve giriş sırasından bağımsız, geometriye dayalı kararlı sıra
  reqs.sort((r1, r2) => {
    const l1 = Math.abs(r1.from.x - r1.to.x) + Math.abs(r1.from.y - r1.to.y), l2 = Math.abs(r2.from.x - r2.to.x) + Math.abs(r2.from.y - r2.to.y);
    return l1 - l2 || r1.from.x - r2.from.x || r1.from.y - r2.from.y || r1.to.x - r2.to.x || r1.to.y - r2.to.y;
  });
  // Elle verilen güzergâhlar: güncel portlara uydurulur, kart içinden geçmiyorsa aynen kullanılır ve doluluğa işlenir
  const cardRects = cards.map((c) => ({ x: c.x + 2, y: c.y + 2, w: c.w - 4, h: c.h - 4 }));
  const spliceInner = spliceRects.map((r) => ({ x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 }));
  // kart engeli tüm segmentlerde; splice engeli yalnız ara segmentlerde (uç segment kendi splice'ına bağlanır)
  const hits = (pts: Pt[]) => pts.some((_, k) => k > 0 && (cardRects.some((r) => segmentHitsRect(pts[k - 1], pts[k], r)) || (k > 1 && k < pts.length - 1 && spliceInner.some((r) => segmentHitsRect(pts[k - 1], pts[k], r)))));
  const manual = new Map<string, Pt[]>();
  const manualDropped: string[] = [];
  for (const q of straight ? [] : reqs) {
    const stored = p.layout.routes?.[routeKey(view, q.id)];
    if (!stored) continue;
    const pts = adaptRoute(stored, q.from, q.fromDir, q.to, q.toDir, Math.min(16, stubPx(G) / 2));
    const okPts = pts && !hits(pts) ? pts : null;
    if (okPts) { manual.set(q.id, okPts); router.reserve(q.id, okPts, q.group); } else manualDropped.push(q.id);
  }
  const autoReqs = reqs.filter((q) => !manual.has(q.id));
  // Düz çizim: rotalama yok; her hat iki port arasında tek çizgi
  let results = straight ? autoReqs.map((q) => ({ id: q.id, points: q.from.x === q.to.x && q.from.y === q.to.y ? [q.from] : [q.from, q.to], ok: true, attempts: 0 })) : router.route(autoReqs, stub);
  if (!straight && opts.improve !== false) results = router.improve(autoReqs, results, stub, 3, Math.min(48, autoReqs.length));
  for (const [id, pts] of manual) results.push({ id, points: pts, ok: true, attempts: 0 });
  // Başarısız olanlar için daha geniş sınırla ikinci deneme (yalnız başarısızlar yeniden yerleşir)
  const retried = results.some((r) => !r.ok);
  if (retried) {
    const pad = 640;
    const big = { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + 2 * pad, h: bounds.h + 2 * pad };
    // ikinci deneme her zaman ince (8 px) ızgarada: Snap ızgarasına sığmayan sıkışık geçitler için
    const r2 = new Router(big, [...cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })), ...spliceRects], 8, GRID, opts.cost);
    const okFirst = results.filter((r) => r.ok);
    // başarılı olanları dolulukla yeniden işaretle
    for (const o of okFirst) r2.reserve(o.id, o.points, reqs.find((x) => x.id === o.id)?.group);
    const retry: typeof results = [];
    // Alternatif yön: başarısız kenarın port(lar)ını kartın karşı kenarına al
    const flipPort = (q: RouteRequest & { edge: RawEdge }, which: 'from' | 'to') => {
      const pt = which === 'from' ? q.from : q.to;
      for (const c of cards) for (const r of c.rows) for (const port of r.ports) if (port.edgeId === q.edge.key && port.x === pt.x && port.y === pt.y) return { port, card: c };
      return null;
    };
    for (const q of reqs.filter((x) => !okFirst.some((o) => o.id === x.id))) {
      let done = false;
      for (const flip of [[false, false], [true, false], [false, true], [true, true]] as const) {
        const fa = flip[0] ? flipPort(q, 'from') : null, fb = flip[1] ? flipPort(q, 'to') : null;
        if ((flip[0] && !fa) || (flip[1] && !fb)) continue;
        const alt = { ...q };
        if (fa) { alt.from = { x: fa.port.side === 1 ? fa.card.x : fa.card.x + fa.card.w, y: q.from.y }; alt.fromDir = (-q.fromDir) as 1 | -1; }
        if (fb) { alt.to = { x: fb.port.side === 1 ? fb.card.x : fb.card.x + fb.card.w, y: q.to.y }; alt.toDir = (-q.toDir) as 1 | -1; }
        const [res] = r2.route([alt], G >= 16 ? 3 : 2);
        if (res.ok) {
          if (fa) { fa.port.x = alt.from.x; fa.port.side = alt.fromDir; }
          if (fb) { fb.port.x = alt.to.x; fb.port.side = alt.toDir; }
          retry.push(res); done = true; break;
        }
      }
      if (!done) retry.push({ id: q.id, points: [q.from, q.to], ok: false, attempts: 6 });
    }
    results = [...okFirst, ...retry];
  }
  // Hizalanmış splice çubuğu bir geçidi kapattıysa: hizalamasız sahne daha iyi rotalanıyorsa o kullanılır
  if (!opts.noAlign && anyAligned && retried) {
    const alt = buildScene(p, view, scope, measure, { ...opts, noAlign: true });
    const bad = results.filter((r) => !r.ok).length;
    if (alt.unrouted.length < bad || (alt.unrouted.length === bad && !alt.retried)) return alt;
  }
  const resMap = new Map(results.map((r) => [r.id, r]));
  const outEdges: Edge[] = reqs.map((q) => {
    const r = resMap.get(q.id)!;
    const e = q.edge;
    const hi = view === 'harness' && e.harnessId ? idx.harnesses.findIndex((x) => x.id === e.harnessId) : -1;
    return { id: e.key, kind: e.kind, label: e.label, detail: e.detail, from: e.from, to: e.to, harnessId: e.harnessId, wireIds: e.wireIds, netIds: e.netIds, arrow: e.arrow, points: r.points, ok: r.ok, manual: manual.has(q.id) || undefined,
      color: hi >= 0 ? HARNESS_COLORS[hi % HARNESS_COLORS.length] : undefined, width: hi >= 0 ? 2 + Math.min(6, Math.sqrt(e.wireIds.length) * 1.3) : undefined };
  });
  const unrouted = outEdges.filter((e) => !e.ok).map((e) => ({ edgeId: e.id, from: nodeName(p, e.from), to: nodeName(p, e.to) }));
  const okRoutes = outEdges.filter((e) => e.ok).map((e) => ({ id: e.id, points: e.points }));
  const ovr = overlapReport(okRoutes);
  const cr = straight ? crossingsAny(okRoutes) : crossings(okRoutes);
  // Etiketler: gerçek metin genişliğiyle; sığmazsa işaretçi
  const labels: Label[] = [];
  const markers: { n: number; edgeId: string; text: string }[] = [];
  const blocks: Rect[] = cards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h }));
  const fs = 12;
  // kablaj haritasında hub adı düğümün üstünde yazılır; hat etiketleri oraya konmaz
  for (const sp of splices) if (sp.kind === 'hub') { const tw = measure(sp.code, 13, true) + 8; blocks.push({ x: sp.x - tw / 2, y: sp.y - (sp.span ?? 0) - 30, w: tw, h: 20 }); }
  for (const e of outEdges) {
    if (!e.label) continue;
    const tw = measure(e.label, fs) + 10, th = 18;
    let placed: Label | null = null;
    const segs = [] as { a: Pt; b: Pt; len: number }[];
    for (let i = 1; i < e.points.length; i++) { const a = e.points[i - 1], b = e.points[i]; if (a.y === b.y) segs.push({ a, b, len: Math.abs(b.x - a.x) }); }
    segs.sort((s, t) => t.len - s.len);
    outer: for (const s of segs) {
      if (s.len < tw + 16) continue;
      const x0 = Math.min(s.a.x, s.b.x) + 8, x1 = Math.max(s.a.x, s.b.x) - 8 - tw;
      const mid = (x0 + x1) / 2;
      const steps = [0, -0.25, 0.25, -0.45, 0.45];
      for (const st of steps) for (const dy of [-th - 3, 3]) {
        const x = mid + st * (x1 - x0);
        const cand = { x, y: s.a.y + dy, w: tw, h: th };
        if (x < x0 - 0.5 || x > x1 + 0.5) continue;
        if (blocks.some((b) => intersects(b, cand))) continue;
        placed = { edgeId: e.id, ...cand, text: e.label };
        break outer;
      }
    }
    if (!placed) {
      // Yedek: segment ortasına (yatayda üst/alt, dikeyde sağ/sol), segmentten taşabilir; yalnız kart ve diğer etiketlerle çakışmasın
      const all: { a: Pt; b: Pt; len: number }[] = [];
      for (let i = 1; i < e.points.length; i++) { const a = e.points[i - 1], b = e.points[i]; all.push({ a, b, len: Math.abs(b.x - a.x) + Math.abs(b.y - a.y) }); }
      all.sort((s1, s2) => s2.len - s1.len);
      fb: for (const sg of all) {
        const mx = (sg.a.x + sg.b.x) / 2, my = (sg.a.y + sg.b.y) / 2;
        const cands = sg.a.y === sg.b.y ? [{ x: mx - tw / 2, y: my - th - 3 }, { x: mx - tw / 2, y: my + 3 }] : [{ x: mx + 4, y: my - th / 2 }, { x: mx - tw - 4, y: my - th / 2 }];
        for (const c of cands) {
          const cand = { ...c, w: tw, h: th };
          if (blocks.some((b) => intersects(b, cand))) continue;
          placed = { edgeId: e.id, ...cand, text: e.label };
          break fb;
        }
      }
    }
    if (!placed) {
      const n = markers.length + 1;
      const s = segs[0] ?? { a: e.points[0], b: e.points[e.points.length - 1], len: 0 };
      const mx = (s.a.x + s.b.x) / 2, my = (s.a.y + s.b.y) / 2;
      let cand = { x: mx - 9, y: my - 9, w: 18, h: 18 };
      for (let k = 0; k < 6 && blocks.some((b) => intersects(b, cand)); k++) cand = { ...cand, x: cand.x + 20 };
      placed = { edgeId: e.id, ...cand, text: String(n), marker: n };
      markers.push({ n, edgeId: e.id, text: e.label });
    }
    // elle kaydırılmış etiket: otomatik konuma göre saklanan fark uygulanır (hat yeniden rotalansa da etiketi izler)
    const off = p.layout.labels?.[routeKey(view, e.id)];
    if (off) placed = { ...placed, x: placed.x + off.dx, y: placed.y + off.dy, moved: true };
    labels.push(placed);
    blocks.push(placed);
  }
  // çizim kırpma sınırı
  const pts = [...cards.flatMap((c) => [{ x: c.x, y: c.y }, { x: c.x + c.w, y: c.y + c.h }]), ...outEdges.flatMap((e) => e.points), ...labels.flatMap((l) => [{ x: l.x, y: l.y }, { x: l.x + l.w, y: l.y + l.h }])];
  const minX = Math.min(...pts.map((q) => q.x), 0), minY = Math.min(...pts.map((q) => q.y), 0);
  const maxX = Math.max(...pts.map((q) => q.x), 200), maxY = Math.max(...pts.map((q) => q.y), 120);
  return { view, cards, splices, edges: outEdges, labels, markers, crossings: cr, bounds: { x: minX - 24, y: minY - 24, w: maxX - minX + 48, h: maxY - minY + 48 }, unrouted, overlapPx: ovr.total, grid: G, manualDropped, compact: compact || undefined, retried: retried || undefined, straight: straight || undefined };
}

/** Herhangi doğrultudaki segmentlerin kesişimi (düz çizim). Uçta değme ve aynı doğrultuda çakışma kesişim sayılmaz. */
export function crossingsAny(routes: { id: string; points: Pt[] }[]): { at: Pt; over: string; under: string }[] {
  const segs: { id: string; a: Pt; b: Pt }[] = [];
  for (const r of routes) for (let i = 1; i < r.points.length; i++) segs.push({ id: r.id, a: r.points[i - 1], b: r.points[i] });
  const out: { at: Pt; over: string; under: string }[] = [];
  const o = (a: Pt, b: Pt, c: Pt) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.id === t.id) continue;
    if (Math.max(s.a.x, s.b.x) <= Math.min(t.a.x, t.b.x) || Math.max(t.a.x, t.b.x) <= Math.min(s.a.x, s.b.x)) continue;
    if (Math.max(s.a.y, s.b.y) < Math.min(t.a.y, t.b.y) || Math.max(t.a.y, t.b.y) < Math.min(s.a.y, s.b.y)) continue;
    if (o(s.a, s.b, t.a) * o(s.a, s.b, t.b) < 0 && o(t.a, t.b, s.a) * o(t.a, t.b, s.b) < 0) {
      const d = (s.b.x - s.a.x) * (t.b.y - t.a.y) - (s.b.y - s.a.y) * (t.b.x - t.a.x);
      const k = ((t.a.x - s.a.x) * (t.b.y - t.a.y) - (t.a.y - s.a.y) * (t.b.x - t.a.x)) / d;
      out.push({ at: { x: s.a.x + k * (s.b.x - s.a.x), y: s.a.y + k * (s.b.y - s.a.y) }, over: t.id, under: s.id });
    }
  }
  return out;
}

export function nodeName(p: Project, n: { connectorId?: Id; spliceId?: Id }): string {
  const idx = indexOf(p);
  if (n.connectorId) return idx.connectorPath(n.connectorId);
  if (n.spliceId?.startsWith('hub:')) return `${p.harnesses[n.spliceId.slice(4)]?.code ?? '?'} hub`;
  const s = p.splices[n.spliceId!];
  return `${p.harnesses[s?.harnessId]?.code}/${s?.code}`;
}
