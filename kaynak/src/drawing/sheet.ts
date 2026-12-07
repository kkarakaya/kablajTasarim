// Kablaj teknik resim seti. İçerik yoğunsa birden çok sayfaya bölünür:
//   bağlantı şeması (+ notlar + BOM sığarsa) → kablaj görünümü (ölçüler, balonlar, kesit ve detay işaretleri)
//   → kesitler ve detaylar (sığmazsa) → connector önden görünümleri → notlar ve BOM (ayrıysa) → wire list.
// Her sayfa standart çerçeveyle çizilir: bölge ızgarası, title block, revizyon geçmişi, sayfa rev durumu.
import { buildBom, BomRow } from '../export/bom';
import { indexOf, natCmp } from '../model/index';
import { formatLength } from '../model/project';
import { CatalogPart, HarnessEnd, Id, KIND_LABEL, Project, Splice, Wire } from '../model/types';
import { effectiveStatus, openItems } from '../rules/production';
import { MeasureMm, Page, PaperSize } from './display';
import { contentRects, drawFrame, FrameGeom, frameGeom } from './sheetFrame';
import { B, BODY, ERR, FILL, GRAY, lh, Rect, ringLayout, ringRadius, table, TableCol, tableHeight, WARN } from './sheetKit';

export interface SheetOptions { paper: PaperSize; generatedAt?: string; appVersion?: string }
export interface SheetResult {
  pages: Page[]; wireIndex: Record<Id, { page: number }>; branchIndex: Record<Id, { page: number }>; status: string; warnings: string[]; fontMinPt: number;
  /** Sayfa türleri (sırayla): schematic, harness, sections, faces, notes, wires */
  kinds: SheetKind[];
}
export type SheetKind = 'schematic' | 'harness' | 'sections' | 'faces' | 'notes' | 'wires';

const TITLES: Record<SheetKind, string> = {
  schematic: 'BAĞLANTI ŞEMASI', harness: 'KABLAJ GÖRÜNÜMÜ', sections: 'KESİTLER VE DETAYLAR', faces: 'CONNECTOR ÖNDEN GÖRÜNÜMLERİ', notes: 'NOTLAR VE BOM', wires: 'WIRE LIST',
};
// Sayfa numarası yer tutucuları: içerik çizildikten sonra gerçek sayfa numarasıyla değişir.
const TOK = { WL: '\u0001WL\u0001', FV: '\u0001FV\u0001', HV: '\u0001HV\u0001', SD: '\u0001SD\u0001' } as const;

type NoteKey = 'cut' | 'pins' | 'splice' | 'label' | 'dims' | 'test';

interface Ctx {
  p: Project; hId: Id; idx: ReturnType<typeof indexOf>; paper: PaperSize; g: FrameGeom; m: MeasureMm; opts: SheetOptions; status: string;
  ends: HarnessEnd[]; splices: Splice[]; wires: Wire[]; bom: BomRow[];
  note: Partial<Record<NoteKey, number>>;
  /** kesit ve detay harfleri */ letters: { sec: Map<string, string>; det: Map<string, string> };
}

const partOf = (p: Project, id?: Id): CatalogPart | undefined => (id ? p.catalog[id] : undefined);
const mateOf = (c: Ctx, e: HarnessEnd) => partOf(c.p, e.matingPartId ?? c.p.connectors[e.connectorId]?.matingPartId);
let dupLabels = new Set<string>();
/** Uç etiketi: kablaj içinde tekilse harness etiketi (ör. P1), değilse branch kodu. */
const endLabel = (e: HarnessEnd) => (e.harnessLabel && !dupLabels.has(e.harnessLabel) ? e.harnessLabel : e.branchCode);
const endTitle = (e: HarnessEnd) => (e.harnessLabel && e.harnessLabel !== e.branchCode ? `${e.harnessLabel} · ${e.branchCode}` : e.branchCode);
const gaugeText = (g?: string) => (!g ? 'AÇIK' : /awg/i.test(g) ? g : `${g} AWG`);

// ---------- BOM kalem eşlemesi ----------
function mateItem(c: Ctx, e: HarnessEnd): number | undefined {
  const mate = mateOf(c, e);
  return c.bom.find((r) => r.refs.includes(e.id) && (mate ? r.partNumber === mate.partNumber : r.note === 'Mating part seçilmedi'))?.item;
}
function contactItem(c: Ctx, e: HarnessEnd): number | undefined {
  const m = mateItem(c, e);
  return c.bom.find((r) => r.refs.includes(e.id) && r.item !== m)?.item;
}
function wireItems(c: Ctx, ws: Wire[]): number[] {
  const ids = new Set(ws.map((w) => w.id));
  return c.bom.filter((r) => r.unit === 'm' && r.refs.some((x) => ids.has(x))).map((r) => r.item);
}
const spliceItem = (c: Ctx, s: Splice) => c.bom.find((r) => r.refs.includes(s.id))?.item;

function endPins(c: Ctx, e: HarnessEnd, ws: Wire[] = c.wires) {
  const rows: { cavity: string; pinId: Id; wire: Wire; signal: string; other: string }[] = [];
  for (const w of ws) for (const [me, ot] of [[w.a, w.b], [w.b, w.a]] as const) {
    if (me.kind === 'pin' && me.connectorId === e.connectorId) rows.push({ cavity: c.p.pins[me.pinId]?.cavity ?? '?', pinId: me.pinId, wire: w, signal: c.p.pins[me.pinId]?.signal ?? '', other: c.idx.endPath(ot) });
  }
  return rows.sort((a, b) => natCmp(a.cavity, b.cavity) || a.wire.number - b.wire.number);
}
const wiresOfEnd = (c: Ctx, e: HarnessEnd) => c.wires.filter((w) => [w.a, w.b].some((x) => x.kind === 'pin' && x.connectorId === e.connectorId));

function merge(dst: B, src: B) {
  dst.prims.push(...src.prims);
  for (const [k, v] of Object.entries(src.refs)) (dst.refs[k] ??= []).push(...v);
  dst.minPt = Math.min(dst.minPt, src.minPt);
}

// ================= Bağlantı şeması (ŞEKİL 1) =================
interface SchemPlan { ok: boolean; w: number; h: number; draw: (b: B, ox: number, oy: number) => void }

function planSchematic(c: Ctx, ws: Wire[], width: number): SchemPlan {
  const { p, idx, m } = c;
  const RH = 4.6, HH = 3 * lh(BODY) + 3.2, GAP = 7, BAL = 7.5;
  // uçlar
  const keyOf = (x: Wire['a']): string | null => (x.kind === 'pin' ? (idx.branchOf(c.hId, x)?.id ?? 'c:' + x.connectorId) : null);
  const endMap = new Map<string, { key: string; e?: HarnessEnd; conId: Id; pins: Map<Id, string>; side: -1 | 1; x: number; y: number; w: number; h: number; rowY: Map<Id, number> }>();
  const spl = new Map<Id, { s: Splice; l: Wire[]; r: Wire[]; y: number; h: number; slotY: Map<string, number> }>();
  for (const w of ws) for (const x of [w.a, w.b]) {
    if (x.kind === 'pin') {
      const k = keyOf(x)!;
      let en = endMap.get(k);
      if (!en) { en = { key: k, e: c.p.harnessEnds[k], conId: x.connectorId, pins: new Map(), side: -1, x: 0, y: 0, w: 0, h: 0, rowY: new Map() }; endMap.set(k, en); }
      en.pins.set(x.pinId, p.pins[x.pinId]?.cavity ?? '?');
    } else if (!spl.has(x.spliceId) && p.splices[x.spliceId]) spl.set(x.spliceId, { s: p.splices[x.spliceId], l: [], r: [], y: 0, h: 0, slotY: new Map() });
  }
  const order = (k: string) => { const i = c.ends.findIndex((e) => e.id === k); return i < 0 ? 999 : i; };
  const endsL = [...endMap.values()].sort((a, b) => order(a.key) - order(b.key));
  // taraf ataması: karşı uçları solda olan sağa; eşitse satırı az olan tarafa
  let rowsL = 0, rowsR = 0;
  const neighbors = (k: string) => ws.flatMap((w) => { const ka = keyOf(w.a), kb = keyOf(w.b); return ka === k && kb ? [kb] : kb === k && ka ? [ka] : []; });
  endsL.forEach((en, i) => {
    if (endsL.length === 2) { en.side = i === 0 ? -1 : 1; return; }
    const nb = neighbors(en.key).map((k) => endMap.get(k)!).filter((x) => endsL.indexOf(x) < i);
    const score = nb.reduce((s, x) => s + x.side, 0);
    en.side = score < 0 ? 1 : score > 0 ? -1 : rowsL <= rowsR ? -1 : 1;
    if (en.side < 0) rowsL += en.pins.size; else rowsR += en.pins.size;
  });
  // kutu boyutları
  const headLines = (en: (typeof endsL)[number]) => {
    const con = p.connectors[en.conId]; const mate = en.e ? mateOf(c, en.e) : partOf(p, con?.matingPartId);
    return [en.e ? endTitle(en.e) : idx.connectorPath(en.conId), idx.connectorPath(en.conId), mate ? mate.partNumber : 'MATING PART SEÇİLMEDİ'];
  };
  for (const en of endsL) {
    const hl = headLines(en);
    const rowsW = [...en.pins.entries()].map(([pid, cav]) => m(`${cav}  ${p.pins[pid]?.signal ?? ''}`, BODY));
    en.w = Math.min(58, Math.max(34, m(hl[0], 9, true) + 9, m(hl[1], BODY) + 4, m(hl[2], BODY) + 4, ...rowsW.map((x) => x + 5)));
    en.h = HH + en.pins.size * RH + 1.5;
  }
  const wL = Math.max(0, ...endsL.filter((e) => e.side < 0).map((e) => e.w));
  const wR = Math.max(0, ...endsL.filter((e) => e.side > 0).map((e) => e.w));
  let yl = 0, yr = 0;
  for (const en of endsL) {
    if (en.side < 0) { en.x = BAL; en.y = yl; yl += en.h + GAP; } else { en.x = width - BAL - en.w; en.y = yr; yr += en.h + GAP; }
    const sorted = [...en.pins.entries()].sort((a, b) => natCmp(a[1], b[1]));
    sorted.forEach(([pid], i) => en.rowY.set(pid, en.y + HH + (i + 0.5) * RH));
  }
  const Lx = BAL + wL, Rx = width - BAL - wR;
  const ptOf = (x: Wire['a']): { x: number; y: number; side: -1 | 1 } | null => {
    if (x.kind !== 'pin') return null;
    const en = endMap.get(keyOf(x)!)!;
    return { x: en.side < 0 ? en.x + en.w : en.x, y: en.rowY.get(x.pinId)!, side: en.side };
  };
  // splice tarafları ve konumları
  for (const w of ws) {
    const a = ptOf(w.a), bb = ptOf(w.b);
    if (w.a.kind === 'splice' && spl.has(w.a.spliceId)) (bb && bb.side < 0 ? spl.get(w.a.spliceId)!.l : spl.get(w.a.spliceId)!.r).push(w);
    if (w.b.kind === 'splice' && spl.has(w.b.spliceId)) (a && a.side < 0 ? spl.get(w.b.spliceId)!.l : spl.get(w.b.spliceId)!.r).push(w);
  }
  const spList = [...spl.values()];
  for (const s of spList) {
    s.h = Math.max(s.l.length, s.r.length, 1) * RH + 2;
    const ys = [...s.l, ...s.r].flatMap((w) => [ptOf(w.a), ptOf(w.b)]).filter(Boolean).map((q) => q!.y);
    s.y = (ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 0) - s.h / 2;
  }
  spList.sort((a, b) => a.y - b.y);
  let last = -Infinity;
  for (const s of spList) { s.y = Math.max(s.y, last + 9, 6); last = s.y + s.h; }
  const mid = (Lx + Rx) / 2;
  const otherY = (w: Wire, s: Splice) => { const o = w.a.kind === 'splice' && w.a.spliceId === s.id ? w.b : w.a; const q = ptOf(o); if (q) return q.y; return o.kind === 'splice' ? (spl.get(o.spliceId)?.y ?? 0) : 0; };
  for (const s of spList) {
    s.l.sort((a, b) => otherY(a, s.s) - otherY(b, s.s)).forEach((w, i) => s.slotY.set(w.id + ':l', s.y + 1 + (i + 0.5) * RH));
    s.r.sort((a, b) => otherY(a, s.s) - otherY(b, s.s)).forEach((w, i) => s.slotY.set(w.id + ':r', s.y + 1 + (i + 0.5) * RH));
  }
  const slotPt = (w: Wire, x: Wire['a'], toward: -1 | 1) => {
    const s = spl.get((x as any).spliceId)!;
    const sideKey = toward < 0 ? ':l' : ':r';
    const y = s.slotY.get(w.id + sideKey) ?? s.slotY.get(w.id + (toward < 0 ? ':r' : ':l')) ?? s.y + s.h / 2;
    return { x: mid + toward * 1.6, y };
  };
  // etiket metni
  const lab = (w: Wire) => `${idx.wireCode(w)} · ${gaugeText(w.gauge)} · ${formatLength(w.lengthMm ?? null)}`;
  const flagW = 4.6;
  const LAB = Math.min(48, Math.max(20, ...ws.map((w) => m(lab(w), BODY) + flagW + 3)));
  // kanal ataması
  type Route = { w: Wire; pts: [number, number][]; label?: { x: number; y: number; anchor: 'start' | 'end' } };
  const routes: Route[] = [];
  const left: { w: Wire; run: (cx: number) => Route }[] = [], right: typeof left = [];
  const hasS = spList.length > 0;
  for (const w of ws) {
    const a = ptOf(w.a), bb = ptOf(w.b);
    if (a && bb) {
      const [p1, p2] = a.side <= bb.side ? [a, bb] : [bb, a];
      if (p1.side < 0 && p2.side > 0 && Math.abs(p1.y - p2.y) < 0.01) { routes.push({ w, pts: [[p1.x, p1.y], [p2.x, p2.y]], label: { x: p1.x + 1.5, y: p1.y, anchor: 'start' } }); continue; }
      const grp = p1.side < 0 ? left : right;
      const [u1, u2] = p1.side === p2.side ? (p1.y < p2.y ? [p1, p2] : [p2, p1]) : [p1, p2];
      grp.push({ w, run: (cx) => ({ w, pts: [[u1.x, u1.y], [cx, u1.y], [cx, u2.y], [u2.x, u2.y]], label: u1.side < 0 ? { x: u1.x + 1.5, y: u1.y, anchor: 'start' } : { x: u1.x - 1.5, y: u1.y, anchor: 'end' } }) });
    } else if (a || bb) {
      const pin = (a ?? bb)!, sx = a ? w.b : w.a;
      const sp = slotPt(w, sx, pin.side);
      (pin.side < 0 ? left : right).push({ w, run: (cx) => ({ w, pts: [[pin.x, pin.y], [cx, pin.y], [cx, sp.y], [sp.x, sp.y]], label: pin.side < 0 ? { x: pin.x + 1.5, y: pin.y, anchor: 'start' } : { x: pin.x - 1.5, y: pin.y, anchor: 'end' } }) });
    } else {
      const s1 = slotPt(w, w.a, 1), s2 = slotPt(w, w.b, 1);
      right.push({ w, run: (cx) => ({ w, pts: [[s1.x, s1.y], [cx, s1.y], [cx, s2.y], [s2.x, s2.y]] }) });
    }
  }
  const zones: [number, number][] = hasS ? [[Lx + LAB, mid - 7], [mid + 7, Rx - LAB]] : [[Lx + LAB, Rx - LAB], [Lx + LAB, Rx - LAB]];
  let ok = Rx - Lx > 2 * LAB + 8;
  if (!hasS) { // tek bölge: sol ve sağ kanallar aynı bölgeyi paylaşır
    const all = [...left, ...right];
    const [z0, z1] = zones[0]; const sp = (z1 - z0) / (all.length + 1);
    if (all.length && sp < 1.1) ok = false;
    all.forEach((it, i) => routes.push(it.run(z0 + sp * (i + 1))));
  } else {
    for (const [grp, [z0, z1]] of [[left, zones[0]], [right, zones[1]]] as const) {
      const sp = (z1 - z0) / (grp.length + 1);
      if (grp.length && sp < 1.1) ok = false;
      grp.forEach((it, i) => routes.push(it.run(z0 + sp * (i + 1))));
    }
  }
  const h = Math.max(yl - GAP, yr - GAP, ...spList.map((s) => s.y + s.h)) + 2;
  const draw = (b: B, ox: number, oy: number) => {
    const X = (x: number) => ox + x, Y = (y: number) => oy + y;
    // hatlar
    for (const r of routes) {
      b.poly(r.pts.map(([x, y]) => [X(x), Y(y)] as [number, number]), { lw: 0.3 });
      if (r.label) {
        const t = lab(r.w);
        if (r.label.anchor === 'start') {
          const fw = c.note.cut ? b.flag(X(r.label.x), Y(r.label.y) - 0.9, c.note.cut) + 0.8 : 0;
          b.text(X(r.label.x) + fw, Y(r.label.y) - 0.9, t, BODY, { ref: r.w.id, maxW: LAB - fw - 2 });
        } else {
          const tw = Math.min(m(t, BODY), LAB - flagW - 3);
          b.text(X(r.label.x), Y(r.label.y) - 0.9, t, BODY, { anchor: 'end', ref: r.w.id, maxW: LAB - flagW - 2 });
          if (c.note.cut) b.flag(X(r.label.x) - tw - flagW, Y(r.label.y) - 0.9, c.note.cut);
        }
      } else b.ref(r.w.id, { x: X(r.pts[1][0]) - 1, y: Y(Math.min(r.pts[1][1], r.pts[2][1])), w: 2, h: Math.abs(r.pts[2][1] - r.pts[1][1]) + 0.1 });
    }
    // uç kutuları
    for (const en of endsL) {
      const [l1, l2, l3] = headLines(en);
      const x = X(en.x), y = Y(en.y);
      b.rect(x, y, en.w, en.h, { lw: 0.4, fill: undefined });
      b.text(x + 1.5, y + lh(9) - 0.2, l1, 9, { bold: true, ref: en.e?.id, maxW: en.w - 8 });
      if (c.note.pins) b.flag(x + en.w - 5, y + lh(9) - 0.4, c.note.pins);
      b.text(x + 1.5, y + lh(9) + lh(BODY), l2, BODY, { maxW: en.w - 3 });
      b.text(x + 1.5, y + lh(9) + 2 * lh(BODY), l3, BODY, { maxW: en.w - 3, c: l3 === 'MATING PART SEÇİLMEDİ' ? ERR : GRAY });
      b.line(x, y + HH, x + en.w, y + HH, 0.25);
      for (const [pid, cav] of en.pins) {
        const ry = Y(en.rowY.get(pid)!);
        const sig = p.pins[pid]?.signal ?? '';
        if (en.side < 0) { b.text(x + 1.5, ry + 1.2, cav, BODY, { bold: true }); b.text(x + 1.5 + m(cav, BODY, true) + 2, ry + 1.2, sig, BODY, { c: GRAY, maxW: en.w - m(cav, BODY, true) - 6 }); b.circle(x + en.w, ry, 0.55, { fill: '#000000' }); }
        else { b.text(x + en.w - 1.5, ry + 1.2, cav, BODY, { bold: true, anchor: 'end' }); b.text(x + 1.5, ry + 1.2, sig, BODY, { c: GRAY, maxW: en.w - m(cav, BODY, true) - 6 }); b.circle(x, ry, 0.55, { fill: '#000000' }); }
      }
      if (en.e) {
        const bx = en.side < 0 ? x - 4 : x + en.w + 4;
        const mi = mateItem(c, en.e), ci = contactItem(c, en.e);
        if (mi) b.balloon(bx, y + 4, mi, [en.side < 0 ? x : x + en.w, y + 4]);
        if (ci) b.balloon(bx, y + 10.5, ci, [en.side < 0 ? x : x + en.w, y + 10.5]);
      }
    }
    // splice'lar (hatların üstüne beyaz dolgu)
    for (const s of spList) {
      const x = X(mid), y = Y(s.y);
      b.rect(x - 1.6, y, 3.2, s.h, { lw: 0.45, fill: '#FFFFFF' });
      b.prims.push({ t: 'rect', x: x - 1.6, y, w: 3.2, h: s.h, lw: 0.45 });
      for (const [k, sy] of s.slotY) b.circle(k.endsWith(':l') ? x - 1.6 : x + 1.6, Y(sy), 0.65, { fill: '#000000' });
      const cw0 = m(s.s.code, 9, true);
      b.rect(x - cw0 / 2 - 0.8, y - 4.8, cw0 + 1.6 + (c.note.splice ? 5 : 0), 4, { fill: '#FFFFFF', lw: 0 });
      const tw = b.text(x, y - 1.6, s.s.code, 9, { anchor: 'middle', bold: true, ref: s.s.id });
      if (c.note.splice) b.flag(x + tw / 2 + 1, y - 1.6, c.note.splice);
      const it = spliceItem(c, s.s);
      if (it) b.balloon(x - tw / 2 - 4.5, y - 3, it, [x - 1.6, y + 0.8]);
    }
  };
  return { ok, w: width, h, draw };
}

// ================= Kablaj görünümü =================
interface HvItem { kind: 'section' | 'splice' | 'backshell'; letter: string; ref: Id; title: string; wires: Wire[] }

/** Yönlü connector sembolü. (x0, y0) demet ucundaki backshell başlangıcı; (ux, uy) connector ucuna doğru birim vektör. */
function drawConnector(b: B, x0: number, y0: number, ux: number, uy: number, s = 1) {
  const vx = -uy, vy = ux;
  const P = (u: number, v: number): [number, number] => [x0 + (ux * u + vx * v) * s, y0 + (uy * u + vy * v) * s];
  b.poly([P(0, -2.2), P(7, -4.6), P(7, 4.6), P(0, 2.2)], { lw: 0.35, fill: '#FFFFFF', closed: true }); // backshell
  b.poly([P(7, -6), P(19, -6), P(19, 6), P(7, 6)], { lw: 0.4, fill: '#FFFFFF', closed: true }); // gövde
  for (const u of [10, 11.5, 13]) b.line(...P(u, -6), ...P(u, 6), 0.2); // kuplaj halkası
  b.line(...P(19, -6), ...P(19, 6), 0.7); // eşleşme yüzü
  return { tip: P(19, 0), body: P(13, 0), shell: P(3.5, 0), side: (k: number) => P(13, 6 * k) };
}
/** Uç etiketi kılıfı (demet üstünde). */
function drawSleeve(b: B, cx: number, cy: number, horiz: boolean, text: string) {
  const L = Math.max(7, b.m(text, BODY, true) + 2.4);
  if (horiz) { b.rect(cx - L / 2, cy - 2.8, L, 5.6, { lw: 0.3, fill: '#FFFFFF' }); b.text(cx, cy + 1.2, text, BODY, { anchor: 'middle', bold: true }); }
  else { b.rect(cx - 2.8, cy - L / 2, 5.6, L, { lw: 0.3, fill: '#FFFFFF' }); b.text(cx + 1.2, cy, text, BODY, { anchor: 'middle', bold: true, rot: 90 }); }
  return L;
}
function sectionMark(b: B, x: number, y: number, horiz: boolean, letter: string, half = 5) {
  if (horiz) {
    b.line(x, y - half - 3, x, y - half, 0.6); b.line(x, y + half, x, y + half + 3, 0.6);
    b.line(x, y - half - 3, x + 3, y - half - 3, 0.3); b.arrow(x + 3.6, y - half - 3, -1, 0, 1.6);
    b.line(x, y + half + 3, x + 3, y + half + 3, 0.3); b.arrow(x + 3.6, y + half + 3, -1, 0, 1.6);
    b.text(x - 1.2, y - half - 3.8, letter, 9, { bold: true, anchor: 'end' });
    b.text(x - 1.2, y + half + 6.2, letter, 9, { bold: true, anchor: 'end' });
  } else {
    b.line(x - half - 3, y, x - half, y, 0.6); b.line(x + half, y, x + half + 3, y, 0.6);
    b.line(x - half - 3, y, x - half - 3, y + 3, 0.3); b.arrow(x - half - 3, y + 3.6, 0, -1, 1.6);
    b.line(x + half + 3, y, x + half + 3, y + 3, 0.3); b.arrow(x + half + 3, y + 3.6, 0, -1, 1.6);
    b.text(x - half - 4.2, y - 0.6, letter, 9, { bold: true, anchor: 'end' });
    b.text(x + half + 4.2, y - 0.6, letter, 9, { bold: true });
  }
}
function detailCircle(b: B, cx: number, cy: number, r: number, letter: string) {
  b.circle(cx, cy, r, { lw: 0.3 });
  const a = -Math.PI * 0.75;
  const lx = cx + Math.cos(a) * (r + 4), ly = cy + Math.sin(a) * (r + 4);
  b.line(cx + Math.cos(a) * r, cy + Math.sin(a) * r, lx + 1, ly + 1, 0.2);
  b.text(lx, ly, letter, 9, { bold: true, anchor: 'end' });
}

function nextLetter(c: Ctx): string {
  const n = c.letters.sec.size + c.letters.det.size;
  const ab = 'ABCDEFGHJKLMNPRSTUVYZ'; // I, O, Q, W, X gibi karışabilen harfler yok
  return n < ab.length ? ab[n] : ab[n % ab.length] + Math.floor(n / ab.length);
}

/** Kablaj görünümünü bölgeye çizer. Kesit ve detay öğelerini döner. */
function drawHarnessView(b: B, c: Ctx, R: Rect): { h: number; items: HvItem[] } {
  const { p } = c;
  const h = p.harnesses[c.hId];
  const items: HvItem[] = [];
  const twoEnded = c.ends.length === 2 && c.splices.length === 0;
  const sec = (ref: Id, title: string, wires: Wire[]) => { const L = nextLetter(c); c.letters.sec.set(ref, L); items.push({ kind: 'section', letter: L, ref, title, wires }); return L; };
  const det = (kind: 'splice' | 'backshell', ref: Id, title: string, wires: Wire[]) => { const L = nextLetter(c); c.letters.det.set(ref, L); items.push({ kind, letter: L, ref, title, wires }); return L; };
  const labelBlock = (e: HarnessEnd, x: number, yBase: number, maxW: number, anchor: 'start' | 'middle' | 'end', up: boolean) => {
    const mate = mateOf(c, e);
    const lines: [string, number, boolean, string?][] = [
      [endTitle(e), 9, true],
      [c.idx.connectorPath(e.connectorId), BODY, false],
      [mate ? mate.partNumber : 'MATING PART SEÇİLMEDİ', BODY, false, mate ? undefined : ERR],
    ];
    const n = lines.length, step = lh(BODY) + 0.2;
    lines.forEach(([s, pt, bold, col], i) => {
      const y = up ? yBase - (n - 1 - i) * step : yBase + (i + 1) * step;
      b.text(x, y, s, pt, { bold, anchor, maxW, c: col, ref: i === 0 ? e.id : undefined });
    });
    return n * step;
  };
  const dimLabel = (e: HarnessEnd) => (e.branchLengthMm !== null && e.branchLengthMm !== undefined ? String(Math.round(e.branchLengthMm)) : 'boy AÇIK');
  if (twoEnded) {
    const [ea, eb] = c.ends;
    const by = R.y + 32;
    const tipL = R.x + 10, tipR = R.x + R.w - 10;
    const xa = tipL + 19, xb = tipR - 19;
    b.rect(xa, by - 2, xb - xa, 4, { fill: FILL, lw: 0.4 });
    const ca = drawConnector(b, xa, by, -1, 0), cb = drawConnector(b, xb, by, 1, 0);
    labelBlock(ea, tipL, by - 17, 90, 'start', true);
    labelBlock(eb, tipR, by - 17, 90, 'end', true);
    for (const [e, cn] of [[ea, ca], [eb, cb]] as const) {
      const mi = mateItem(c, e), ci = contactItem(c, e);
      if (mi) b.balloon(cn.body[0] - 3, by + 12, mi, [cn.body[0] - 3, by + 6]);
      if (ci) b.balloon(cn.body[0] + 3.5, by + 12, ci, [cn.body[0] + 3, by + 6]);
    }
    const sl = drawSleeve(b, xa + 10, by, true, endLabel(ea));
    drawSleeve(b, xb - 10, by, true, endLabel(eb));
    if (c.note.label) b.flag(xa + 10 + sl / 2 + 1, by - 3.4, c.note.label);
    // kablaj kimlik etiketi ve wire balonları
    const idTxt = `${h.code} · ${h.partNumber || 'PN GİRİLMEDİ'}`;
    const iw = b.m(idTxt, BODY, true) + 4, mx = (xa + xb) / 2 + 20;
    b.rect(mx - iw / 2, by - 3.2, iw, 6.4, { lw: 0.3, fill: '#FFFFFF' });
    b.text(mx, by + 1.2, idTxt, BODY, { anchor: 'middle', bold: true, ref: h.id, c: h.partNumber ? '#000' : WARN });
    wireItems(c, c.wires).forEach((it, i) => b.balloon(mx + iw / 2 + 8 + i * 7, by - 10, it, [mx + iw / 2 + 4 + i * 7, by - 2]));
    // ölçü
    const len = ea.branchLengthMm ?? eb.branchLengthMm;
    b.dimH(xa, xb, by + 20, by + 2.5, len !== null && len !== undefined ? String(Math.round(len)) : 'boy AÇIK', len === null || len === undefined ? WARN : undefined);
    if (c.note.dims) b.flag((xa + xb) / 2 + 14, by + 19.2, c.note.dims);
    // kesit ve detay işaretleri
    const L = sec(h.id, `${h.code} · ${c.wires.length} hat`, c.wires);
    sectionMark(b, xa + (xb - xa) * 0.3, by, true, L, 3);
    const D = det('backshell', ea.id, `${endLabel(ea)} uç detayı`, wiresOfEnd(c, ea));
    detailCircle(b, xa + 1, by, 12, D);
    return { h: 52, items };
  }
  // ---- dallı: ana güzergâh (trunk) ve uç bacakları
  const CON = 19, LBH = 3 * (lh(BODY) + 0.2) + 1;
  const LEG = Math.max(16, Math.min(40, (R.h - 2 * (CON + LBH + 4) - 6) / 2));
  const upH = LEG + CON + LBH + 4;
  const trunkY = R.y + upH;
  const n = Math.max(1, c.ends.length);
  const tx1 = R.x + 6, tx2 = R.x + R.w - 6;
  const slot = (tx2 - tx1) / n;
  const legX = c.ends.map((_, i) => tx1 + slot * (i + 0.5));
  const t0 = legX[0] - (n === 1 ? 30 : 0), t1 = legX[legX.length - 1] + (n === 1 ? 30 : 0);
  b.rect(t0, trunkY - 2.2, t1 - t0, 4.4, { fill: FILL, lw: 0.4 });
  const occupied: number[] = [...legX];
  c.ends.forEach((e, i) => {
    const x = legX[i], up = i % 2 === 0, s = up ? -1 : 1;
    const y0 = trunkY + s * 2.2, y1 = trunkY + s * (2.2 + LEG);
    b.rect(x - 1.6, Math.min(y0, y1), 3.2, LEG, { fill: FILL, lw: 0.35 });
    const cn = drawConnector(b, x, y1, 0, s);
    const lbW = Math.min(2 * slot - 6, 74);
    labelBlock(e, x, cn.tip[1] + s * 2.5, lbW, 'middle', up);
    const mi = mateItem(c, e), ci = contactItem(c, e);
    if (mi) b.balloon(x + 10.5, cn.body[1] - s * 3, mi, [x + 6, cn.body[1] - s * 3]);
    if (ci) b.balloon(x + 10.5, cn.body[1] + s * 3.5, ci, [x + 6, cn.body[1] + s * 3.5]);
    const sl = drawSleeve(b, x, y1 - s * 7, false, endLabel(e));
    if (c.note.label && i === 0) b.flag(x + 3.6, y1 - s * 7 + 1.5, c.note.label);
    b.dimV(x + 11, y0, y1, x + 1.6, dimLabel(e), e.branchLengthMm === null || e.branchLengthMm === undefined ? WARN : undefined);
    const L = sec(e.id, `${endLabel(e)} · ${wiresOfEnd(c, e).length} hat`, wiresOfEnd(c, e));
    sectionMark(b, x, y0 + s * LEG * 0.22, false, L, 2.5);
    void sl;
  });
  if (c.note.dims) b.flag(legX[0] + 13, trunkY - 2.2 - LEG * 0.78, c.note.dims);
  // splice'lar ana güzergâh üzerinde
  const spX = c.splices.map((s) => {
    const ws = c.wires.filter((w) => (w.a.kind === 'splice' && w.a.spliceId === s.id) || (w.b.kind === 'splice' && w.b.spliceId === s.id));
    const xs: number[] = [];
    for (const w of ws) for (const x of [w.a, w.b]) { const be = c.idx.branchOf(c.hId, x); const k = be ? c.ends.findIndex((e) => e.id === be.id) : -1; if (k >= 0) xs.push(legX[k]); }
    return { s, ws, want: xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : (t0 + t1) / 2, x: 0 };
  }).sort((a, b) => a.want - b.want);
  // splice'lar arası en az aralık: detay dairesi çakışmasın; sığmazsa daralır
  const need = Math.min(24, (t1 - t0) / Math.max(1, spX.length + c.ends.length));
  const spR = Math.max(5, Math.min(9, need / 2 - 2));
  let lastX = -Infinity;
  for (const it of spX) {
    let x = Math.max(it.want, lastX + need);
    for (let k = 0; k < 200 && occupied.some((o) => Math.abs(o - x) < spR + 6); k++) x += 1;
    it.x = Math.min(t1 - 4, x); lastX = it.x; occupied.push(it.x);
  }
  for (const it of spX) {
    b.rect(it.x - 3.5, trunkY - 3.2, 7, 6.4, { lw: 0.35, fill: '#FFFFFF' });
    b.line(it.x, trunkY - 3.2, it.x, trunkY + 3.2, 0.25);
    b.text(it.x, trunkY - 4.4, it.s.code, BODY, { anchor: 'middle', bold: true, ref: it.s.id });
    const si = spliceItem(c, it.s);
    if (si) b.balloon(it.x + 6, trunkY + 8.5, si, [it.x + 2, trunkY + 3.2]);
    const D = det('splice', it.s.id, `${it.s.code} splice`, it.ws);
    detailCircle(b, it.x, trunkY, spR, D);
  }
  // kimlik etiketi: ana güzergâhın üstünde, üst bacak olmayan bir aralıkta, lider çizgisiyle
  const lines2 = [h.code, h.partNumber || 'PN GİRİLMEDİ'];
  const iw = Math.max(...lines2.map((t, k) => b.m(t, BODY, k === 0))) + 4, ih = 2 * lh(BODY) + 1.6;
  const witems = wireItems(c, c.wires);
  const freeX = (x: number) => !spX.some((it) => Math.abs(it.x - x) < spR + iw / 2 + 2);
  const cands = n >= 2 ? legX.filter((_, i) => i % 2 === 1) : [t0 + 12];
  const ix = cands.find(freeX) ?? (n >= 2 ? (legX[0] + legX[1]) / 2 : t0 + 12);
  const iy = trunkY - 2.2 - LEG * 0.62;
  b.rect(ix - iw / 2, iy - ih, iw, ih, { lw: 0.3, fill: '#FFFFFF' });
  b.text(ix, iy - ih + lh(BODY), lines2[0], BODY, { anchor: 'middle', bold: true, ref: h.id });
  b.text(ix, iy - 1.2, lines2[1], BODY, { anchor: 'middle', c: h.partNumber ? '#000' : WARN });
  b.line(ix, iy, ix, trunkY - 2.2, 0.2); b.circle(ix, trunkY - 2.2, 0.45, { fill: '#000000' });
  // wire balonları: lider çizgisinin iki yanında, ana güzergâh sınırları içinde
  const offs: number[] = [];
  for (let k = 0; offs.length < witems.length && k < 40; k++) for (const sgn of [1, -1]) {
    const bx = ix + sgn * (5 + k * 6.5);
    if (offs.length < witems.length && bx > t0 + 2 && bx < t1 - 2 && !spX.some((it) => Math.abs(it.x - bx) < spR + 3)) offs.push(bx);
  }
  witems.forEach((it, i) => { const bx = offs[i] ?? ix; b.balloon(bx, trunkY - 8.2, it, [bx, trunkY - 2.2]); });
  occupied.push(ix);
  if (c.ends.length > 1) {
    const xsAll = [t0, ...occupied, t1].sort((a, b) => a - b);
    const gaps: [number, number][] = [];
    for (let i = 1; i < xsAll.length; i++) gaps.push([xsAll[i - 1], xsAll[i]]);
    gaps.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
    const g = gaps[0];
    const L = sec(h.id, `Ana güzergâh · ${c.wires.length} hat`, c.wires);
    sectionMark(b, (g[0] + g[1]) / 2, trunkY, true, L, 3.2);
  }
  // uç detayı (backshell): ilk uç
  const e0 = c.ends[0];
  if (e0) det('backshell', e0.id, `${endLabel(e0)} uç detayı`, wiresOfEnd(c, e0));
  if (e0) detailCircle(b, legX[0], trunkY - 2.2 - LEG - 2, 10, c.letters.det.get(e0.id)!);
  return { h: 2 * upH + 4, items };
}

// ---- kesit ve detay öğeleri
interface Placed { w: number; h: number; draw: (b: B, x: number, y: number) => void }
function sectionItem(c: Ctx, it: HvItem): Placed {
  const ws = [...it.wires].sort((a, b) => a.number - b.number);
  const n = ws.length;
  const big = n > 61;
  const pts = big ? [] : ringLayout(n, 5.9);
  const rr = big ? 14 : ringRadius(pts) + 2.8 + 1.6;
  const title = `KESİT ${it.letter}-${it.letter}`;
  const w = Math.max(2 * rr, c.m(title, 9, true), c.m(it.title, BODY)) + 6;
  const h = 2 * rr + 13;
  return {
    w, h, draw: (b, x, y) => {
      const cx = x + w / 2, cy = y + 5 + rr;
      b.text(cx, y + 3.4, title, 9, { anchor: 'middle', bold: true });
      b.circle(cx, cy, rr, { lw: 0.45 });
      if (big) b.text(cx, cy + 1.2, `${n} hat`, BODY, { anchor: 'middle', bold: true });
      ws.slice(0, pts.length).forEach((wr, i) => {
        const [px, py] = pts[i];
        b.circle(cx + px, cy + py, 2.7, { lw: 0.25, fill: c.p.nets[wr.netId]?.kind === 'shield' ? '#EEEEEE' : '#FFFFFF' });
        b.text(cx + px, cy + py + 1.1, String(wr.number), BODY, { anchor: 'middle', ref: wr.id });
      });
      b.text(cx, cy + rr + 4.6, it.title, BODY, { anchor: 'middle', c: GRAY });
    },
  };
}
function detailItem(c: Ctx, it: HvItem): Placed {
  const w = 74, h = 40;
  return {
    w, h, draw: (b, x, y) => {
      b.text(x + w / 2, y + 3.4, `${it.letter} DETAYI`, 9, { anchor: 'middle', bold: true });
      b.text(x + w / 2, y + 3.4 + lh(BODY), `${it.title} · ölçeksiz`, BODY, { anchor: 'middle', c: GRAY, maxW: w - 2 });
      const cy = y + 24;
      if (it.kind === 'splice') {
        const s = c.p.splices[it.ref];
        const L = it.wires.filter((_, i) => i % 2 === 0), R = it.wires.filter((_, i) => i % 2 === 1);
        const cx = x + w / 2;
        b.rect(cx - 13, cy - 4.6, 26, 9.2, { lw: 0.3 }); // yalıtım kılıfı
        b.rect(cx - 6, cy - 2.6, 12, 5.2, { lw: 0.45, fill: FILL }); // splice gövdesi
        for (const [grp, dir] of [[L, -1], [R, 1]] as const) {
          const k = Math.min(grp.length, 5);
          grp.slice(0, k).forEach((wr, i) => {
            const yy = cy + (i - (k - 1) / 2) * 3.4;
            const xe = cx + dir * 30, xs = cx + dir * 6;
            b.line(xe, yy, cx + dir * 15, yy, 0.3); b.line(cx + dir * 15, yy, xs, cy + (i - (k - 1) / 2) * 0.9, 0.3);
            b.text(xe + (dir < 0 ? -0.5 : 0.5), yy - 0.5, c.idx.wireCode(wr), BODY, { anchor: dir < 0 ? 'start' : 'end', ref: wr.id });
          });
          if (grp.length > k) b.text(cx + dir * 24, cy + 10.5, `+${grp.length - k}`, BODY, { anchor: 'middle', c: GRAY });
        }
        const si = spliceItem(c, s);
        if (si) b.balloon(cx + 4, cy - 10, si, [cx + 2, cy - 2.6]);
        b.text(cx - 3, cy - 8, s.code, BODY, { bold: true, anchor: 'end', ref: s.id });
        if (c.note.splice) b.flag(cx + 9, cy - 7.4, c.note.splice);
      } else {
        const e = c.p.harnessEnds[it.ref];
        const s = 1.6;
        const x0 = x + 30;
        b.rect(x + 4, cy - 2.2 * s, x0 - x - 4, 4.4 * s, { fill: FILL, lw: 0.35 });
        const cn = drawConnector(b, x0, cy, 1, 0, s);
        drawSleeve(b, x + 14, cy, true, endLabel(e));
        if (c.note.label) b.flag(x + 4, cy - 5, c.note.label);
        const mi = mateItem(c, e), ci = contactItem(c, e);
        if (mi) b.balloon(cn.body[0], cy - 14, mi, [cn.body[0], cy - 6 * s]);
        if (ci) b.balloon(cn.body[0] + 8, cy - 14, ci, [cn.body[0] + 6, cy - 2]);
        b.text(x0 + 3, cy + 6 * s + 4, 'Backshell', BODY, { anchor: 'middle', c: GRAY });
        b.text(cn.tip[0] + 1, cy + 6 * s + 4, 'Eşleşme yüzü', BODY, { anchor: 'end', c: GRAY });
      }
      b.rect(x, y - 0.5, w, h, { lw: 0.2, stroke: '#999999' });
    },
  };
}

/** Öğeleri dikdörtgenlere satır satır yerleştirir. Sığmayanları döner. */
function flow(b: B, rects: Rect[], items: Placed[], gap = 6): Placed[] {
  let ri = 0, cx = 0, cy = 0, rowH = 0;
  const rest: Placed[] = [];
  const reset = () => { const r = rects[ri]; cx = r.x; cy = r.y; rowH = 0; };
  if (!rects.length) return items;
  reset();
  for (const it of items) {
    let placed = false;
    while (ri < rects.length) {
      const r = rects[ri];
      if (cx + it.w > r.x + r.w + 0.01 && cx > r.x) { cx = r.x; cy += rowH + gap; rowH = 0; }
      if (it.w <= r.w && cy + it.h <= r.y + r.h + 0.01) { it.draw(b, cx, cy); cx += it.w + gap; rowH = Math.max(rowH, it.h); placed = true; break; }
      ri++; if (ri < rects.length) reset();
    }
    if (!placed) rest.push(it);
  }
  return rest;
}

// ================= Connector önden görünümü =================
/** Kablaj tarafı parçanın görünüm dosyası: ön yüz tercih edilir. Yalnız PDF, PNG ve JPEG çizilir. */
export function catalogView(part?: CatalogPart) {
  const ok = (part?.views ?? []).filter((v) => /^(application\/pdf|image\/png|image\/jpeg)$/.test(v.mime) && v.data);
  return ok.find((v) => v.side === 'front') ?? ok.find((v) => v.side === 'rear');
}
function faceCard(c: Ctx, e: HarnessEnd, w: number, rows: ReturnType<typeof endPins>, cont: boolean): Placed {
  const mate = mateOf(c, e);
  const verified = !!(mate?.face && mate.verification.face === 'verified' && mate.verification.partNumber === 'verified');
  const used = new Set(rows.map((r) => r.cavity));
  const cols: TableCol[] = [{ title: 'Pin yuvası', w: w * 0.15, bold: true }, { title: 'Wire', w: w * 0.19, bold: true, ref: (i) => rows[i]?.wire.id }, { title: 'Sinyal', w: w * 0.3 }, { title: 'Karşı uç', w: w * 0.36 }];
  const data = rows.map((r) => [r.cavity, c.idx.wireCode(r.wire), r.signal, r.other]);
  const tH = tableHeight(new B(c.m), cols, data);
  // yüz çizimi boyutu
  const faceSz = Math.min(46, w * 0.5);
  let faceH = 0;
  let drawFace: (b: B, x: number, y: number) => void = () => {};
  // katalog görünüm dosyası (ön yüz tercih edilir; yoksa arka yüz)
  const view = cont ? undefined : catalogView(mate);
  let viewH = 0;
  let drawView: (b: B, x: number, y: number) => void = () => {};
  if (view && mate) {
    const vw = Math.min(60, w * 0.5);
    const ratio = view.w && view.h ? view.h / view.w : 1;
    viewH = Math.max(20, Math.min(60, vw * ratio));
    drawView = (b, x, y) => {
      b.rect(x, y, vw, viewH, { lw: 0.25 });
      if (view.mime === 'application/pdf') b.pdf(x + 0.5, y + 0.5, vw - 1, viewH - 1, view.data, view.name);
      else b.image(x + 0.5, y + 0.5, vw - 1, viewH - 1, `data:${view.mime};base64,${view.data}`);
      const tx = x + vw + 2, tw = w - vw - 4;
      let ty = y + 4;
      b.text(tx, ty, view.side === 'front' ? 'Ön yüz görünümü (eşleşme yüzü)' : 'Arka yüz görünümü (kablo girişi)', BODY, { bold: true, maxW: tw }); ty += lh(BODY);
      b.text(tx, ty, `${mate.partNumber} rev ${mate.revision}`, BODY, { c: GRAY, maxW: tw }); ty += lh(BODY);
      b.text(tx, ty, `Katalog dosyası: ${view.name}`, BODY, { c: GRAY, maxW: tw }); ty += lh(BODY);
      const unv = mate.verification.partNumber !== 'verified' ? 'Parça doğrulanmadı.' : mate.verification.face !== 'verified' ? 'Görünüm doğrulanmadı.' : '';
      if (unv) b.wrap(`${unv} Görseli datasheet ile kontrol edin.`, BODY, tw).forEach((ln, i) => b.text(tx, ty + i * lh(BODY), ln, BODY, { c: WARN }));
    };
  }
  if (!cont && (verified || !view)) {
    if (verified) {
      const face = mate!.face!;
      const xs = face.cavities.map((q) => q.x), ys = face.cavities.map((q) => q.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const sc = Math.min((faceSz - 10) / Math.max(maxX - minX, 1), 7);
      faceH = (maxY - minY) * sc + 16;
      drawFace = (b, x, y) => {
        const cx = x + faceSz / 2;
        b.rect(x, y, faceSz, faceH, { lw: 0.35 });
        b.poly([[cx - 2, y], [cx + 2, y], [cx, y + 2.5]], { fill: '#000000', closed: true });
        const r = Math.max(1.6, Math.min(2.6, sc * 0.4));
        for (const q of face.cavities) {
          const px = cx + (q.x - (minX + maxX) / 2) * sc, py = y + 6 + (q.y - minY) * sc;
          b.circle(px, py, r, { lw: 0.25, fill: used.has(q.cavity) ? '#000000' : undefined });
          b.text(px, py + r + 2.9, q.cavity, BODY, { anchor: 'middle' });
        }
        const tx = x + faceSz + 2;
        b.text(tx, y + 4, face.view === 'mating' ? 'Eşleşme yüzünden bakış' : 'Kablo giriş (arka) yüzünden bakış', BODY, { bold: true, maxW: w - faceSz - 4 });
        b.text(tx, y + 4 + lh(BODY), `${mate!.partNumber} rev ${mate!.revision}`, BODY, { c: GRAY, maxW: w - faceSz - 4 });
        b.text(tx, y + 4 + 2 * lh(BODY), 'Üçgen: anahtar konumu', BODY, { c: GRAY });
        b.text(tx, y + 4 + 3 * lh(BODY), 'Dolu daire: kullanılan pin yuvası', BODY, { c: GRAY });
      };
    } else {
      const cav = [...used].sort(natCmp);
      const pts = ringLayout(Math.min(cav.length, 61), 6.4);
      const rr = Math.max(9, ringRadius(pts) + 3 + 2.4);
      faceH = 2 * rr + 2;
      drawFace = (b, x, y) => {
        const cx = x + rr + 1, cy = y + rr + 1;
        b.circle(cx, cy, rr, { lw: 0.45 });
        b.circle(cx, cy, rr - 1.4, { lw: 0.2 });
        cav.slice(0, pts.length).forEach((cv, i) => {
          b.circle(cx + pts[i][0], cy + pts[i][1], 2.9, { lw: 0.25 });
          b.text(cx + pts[i][0], cy + pts[i][1] + 1.1, cv, BODY, { anchor: 'middle', maxW: 5.6 });
        });
        const tx = x + 2 * rr + 4, tw = w - 2 * rr - 6;
        const msg = b.wrap('ŞEMATİK DİZİLİM: gerçek pin yuvası konumu değil. Doğrulanmış parça yüzü yok; pin yuvası numarasına göre takın.', BODY, tw);
        msg.forEach((ln, i) => b.text(tx, y + 4 + i * lh(BODY), ln, BODY, { c: WARN, bold: i === 0 }));
        if (cav.length > pts.length) b.text(tx, y + 4 + msg.length * lh(BODY), `+${cav.length - pts.length} pin yuvası tabloda`, BODY, { c: GRAY });
      };
    }
  }
  const headH = 11;
  const h = headH + (viewH ? viewH + 3 : 0) + (faceH ? faceH + 3 : 0) + tH + 1;
  return {
    w, h, draw: (b, x, y) => {
      b.rect(x, y, w, 0.9, { fill: '#000000', lw: 0 });
      b.text(x + 1, y + 5, `${endTitle(e)} · ${c.idx.connectorPath(e.connectorId)}${cont ? ' (devam)' : ''}`, 9, { bold: true, ref: e.id, maxW: w - 8 });
      if (c.note.pins && !cont) b.flag(x + w - 5, y + 5, c.note.pins);
      b.text(x + 1, y + 5 + lh(BODY) + 0.6, `Kablaj side: ${mate ? `${mate.partNumber} rev ${mate.revision}` : 'MATING PART SEÇİLMEDİ'}`, BODY, { maxW: w - 2, c: mate ? GRAY : ERR, bold: !mate });
      let yy = y + headH;
      if (viewH) { drawView(b, x, yy); yy += viewH + 3; }
      if (faceH) { drawFace(b, x, yy); yy += faceH + 3; }
      table(b, x, yy, cols, data, 1e9);
    },
  };
}

// ================= Notlar, işlemler, BOM =================
function buildNotes(c: Ctx): { notes: { n: number; text: string }[]; procs: { text: string; flag?: number }[] } {
  const h = c.p.harnesses[c.hId];
  const notes: { n: number; text: string }[] = [];
  const add = (k: NoteKey | null, text: string) => { const n = notes.length + 1; notes.push({ n, text }); if (k) c.note[k] = n; };
  const ex = c.ends[0] ? endLabel(c.ends[0]) : 'P1';
  add('cut', `Wire'lar wire listesindeki (Sayfa ${TOK.WL}) cut length değerine göre kesilir. Boyu AÇIK olan wire üretimden önce girilir.`);
  add('pins', `Kontaklar, connector önden görünümündeki (Sayfa ${TOK.FV}) pin yuvası numarasına göre yerleştirilir.`);
  if (c.splices.length) add('splice', `Splice'lar detay görünümüne (Sayfa ${TOK.SD}) göre yapılır ve yalıtılır.`);
  add('label', `Her uç, connector'a yakın konumda uç etiketi (ör. ${ex}) ile işaretlenir. Etiket metni kablaj görünümündedir (Sayfa ${TOK.HV}).`);
  add('dims', 'Ölçüler mm’dir. Boylar branch kayıtlarındaki kaynaklı değerlerdir; kaynağı olmayan boy doğrulanmadı kabul edilir.');
  add('test', 'Süreklilik ve yalıtım testi Demet test procedure dokümanına göre yapılır.');
  for (const t of h.notes ?? []) if (t.trim()) add(null, t.trim());
  const procs: { text: string; flag?: number }[] = [
    { text: "Wire'ları kes, uçlarını soy ve wire numarasıyla işaretle.", flag: c.note.cut },
    { text: 'Kontakları sık (crimp).' },
    { text: "Kontakları connector'a yerleştir.", flag: c.note.pins },
    ...(c.splices.length ? [{ text: "Splice'ları yap ve yalıt.", flag: c.note.splice }] : []),
    { text: "Demeti oluştur, backshell'i tak, uç etiketlerini yerleştir.", flag: c.note.label },
    { text: 'Test et.', flag: c.note.test },
  ];
  return { notes, procs };
}

function drawNotes(c: Ctx, b: B, x: number, y: number, w: number, maxY: number, nt: ReturnType<typeof buildNotes>): { y: number; fit: boolean } {
  let yy = y + 4;
  const step = lh(BODY);
  b.text(x, yy, 'NOTLAR:', 10, { bold: true }); yy += step + 2;
  for (const n of nt.notes) {
    b.flag(x, yy, n.n);
    const ls = b.wrap(n.text, BODY, w - 7);
    ls.forEach((ln, i) => b.text(x + 6, yy + i * step, ln, BODY));
    yy += ls.length * step + 1.6;
  }
  yy += 3;
  b.text(x, yy, 'İŞLEMLER:', 10, { bold: true }); yy += step + 2;
  nt.procs.forEach((pr, i) => {
    const pre = `${i + 1}- `;
    b.text(x, yy, pre, BODY, { bold: true });
    const off = b.m(pre, BODY, true) + 0.5;
    const fw = pr.flag ? b.flag(x + off, yy, pr.flag) + 1 : 0;
    const ls = b.wrap(pr.text, BODY, w - off - fw - 1);
    ls.forEach((ln, k) => b.text(x + off + fw, yy + k * step, ln, BODY));
    yy += ls.length * step + 1.2;
  });
  b.text(x, yy + 0.6, 'İşlem referans dokümanları girilmedi.', BODY, { c: GRAY }); yy += step + 3;
  const items = openItems(c.p, c.hId);
  if (items.length) {
    b.text(x, yy, `AÇIK ÜRETİM MADDELERİ (${items.length}):`, BODY, { bold: true, c: WARN }); yy += step;
    let shown = 0;
    for (const it of items) {
      const ls = b.wrap('• ' + it.text, BODY, w - 2);
      if (yy + ls.length * step > maxY - step) break;
      ls.forEach((ln, k) => b.text(x + 1, yy + k * step, ln, BODY)); yy += ls.length * step; shown++;
    }
    if (shown < items.length) { b.text(x + 1, yy, `… ve ${items.length - shown} madde daha (önizlemede listelenir)`, BODY, { c: GRAY }); yy += step; }
  }
  return { y: yy, fit: yy <= maxY };
}

function bomCols(w: number): TableCol[] {
  const fixed = [15, 17, 9, 24];
  const flex = w - fixed.reduce((a, b) => a + b, 0);
  const k = [0.34, 0.26, 0.22, 0.18].map((f) => f * flex);
  return [
    { title: 'SIRA NO', en: 'ITEM', w: fixed[0], bold: true }, { title: 'MİKTAR', en: 'QTY', w: fixed[1] },
    { title: 'TANIM', en: 'DESCRIPTION', w: k[0] }, { title: 'PARÇA NO', en: 'PART NO', w: k[1], bold: true },
    { title: 'REV', en: 'REV', w: fixed[2] }, { title: 'KAYNAK', en: 'SOURCE', w: k[2] }, { title: 'REF', en: 'REF DES', w: k[3] },
    { title: 'NOT', en: 'NOTES', w: fixed[3], c: (v) => (v ? WARN : undefined) },
  ];
}
function bomData(c: Ctx): string[][] {
  return c.bom.map((r) => {
    const ends = r.refs.map((id) => c.p.harnessEnds[id]).filter(Boolean).map((e) => endLabel(e!));
    const sp = r.refs.map((id) => c.p.splices[id]).filter(Boolean).map((s) => s!.code);
    const nw = r.refs.filter((id) => c.p.wires[id]).length;
    const ref = [...new Set([...ends, ...sp])].join(', ') + (nw ? `${ends.length || sp.length ? ', ' : ''}${nw} hat` : '');
    const qty = r.qty === null ? 'AÇIK' : `${String(r.qty).replace('.', ',')} ${r.unit}`;
    return [String(r.item), qty, r.name, r.partNumber, r.revision, r.source, ref, r.note];
  });
}

// ================= Wire list =================
interface Col { key: string; title: string; min: number; flex: number }
function wireRows(c: Ctx) {
  const { p, idx } = c;
  return c.wires.map((w) => {
    const ba = idx.branchOf(c.hId, w.a), bb = idx.branchOf(c.hId, w.b);
    const net = p.nets[w.netId];
    return {
      wire: w,
      cells: {
        no: idx.wireCode(w), a: idx.endPath(w.a), da: ba ? endLabel(ba) : (w.a.kind === 'splice' ? 'SP' : '—'),
        b: idx.endPath(w.b), db: bb ? endLabel(bb) : (w.b.kind === 'splice' ? 'SP' : '—'),
        net: net?.label ?? '?', kind: KIND_LABEL[net?.kind ?? 'unknown'], type: w.wireType || 'AÇIK', gauge: w.gauge || 'AÇIK', color: w.color || 'AÇIK',
        len: formatLength(w.lengthMm ?? null) + (w.lengthSource ? ` (${w.lengthSource})` : ''),
      } as Record<string, string>,
    };
  });
}
function wireTable(b: B, rows: ReturnType<typeof wireRows>, x: number, y: number, w: number, maxY: number, start: number): number {
  const cols: Col[] = [
    { key: 'no', title: 'Wire No', min: 14, flex: 0 }, { key: 'a', title: 'A ucu', min: 22, flex: 1 }, { key: 'da', title: 'Uç', min: 8, flex: 0 },
    { key: 'b', title: 'B ucu', min: 22, flex: 1 }, { key: 'db', title: 'Uç', min: 8, flex: 0 }, { key: 'net', title: 'Net / sinyal', min: 20, flex: 2 },
    { key: 'kind', title: 'Tür', min: 14, flex: 0 }, { key: 'type', title: 'Wire type', min: 16, flex: 1 }, { key: 'gauge', title: 'Gauge', min: 10, flex: 0 },
    { key: 'color', title: 'Renk', min: 10, flex: 0 }, { key: 'len', title: 'Cut length', min: 14, flex: 1 },
  ];
  const need = cols.map((col) => Math.max(b.m(col.title, BODY, true), ...rows.slice(0, 200).map((r) => b.m(r.cells[col.key], BODY, col.key === 'no'))) + 2.6);
  const widths = need.map((n, i) => Math.max(cols[i].min, n));
  let sum = widths.reduce((s, v) => s + v, 0);
  if (sum > w) {
    const flexTotal = cols.reduce((s, col, i) => s + (col.flex ? widths[i] : 0), 0);
    const k = Math.max(0.2, (w - (sum - flexTotal)) / flexTotal);
    cols.forEach((col, i) => { if (col.flex) widths[i] = Math.max(col.min, widths[i] * k); });
    sum = widths.reduce((s, v) => s + v, 0);
  }
  if (sum < w) { const extra = (w - sum) / cols.filter((x) => x.flex).length; cols.forEach((col, i) => { if (col.flex) widths[i] += extra; }); }
  const tcols: TableCol[] = cols.map((col, i) => ({ title: col.title, w: widths[i], bold: col.key === 'no', ref: col.key === 'no' ? (r: number) => rows[r]?.wire.id : undefined }));
  return table(b, x, y, tcols, rows.map((r) => cols.map((col) => r.cells[col.key])), maxY, start).next;
}

// ================= Ana oluşturucu =================
export function buildHarnessSheet(p: Project, harnessId: Id, m: MeasureMm, opts: SheetOptions): SheetResult {
  const idx = indexOf(p);
  const h = p.harnesses[harnessId];
  const g = frameGeom(opts.paper);
  const status = effectiveStatus(p, harnessId).status;
  const c: Ctx = {
    p, hId: harnessId, idx, paper: opts.paper, g, m, opts, status,
    ends: idx.endsOf(harnessId), splices: idx.splicesOf(harnessId), wires: [...idx.wiresOfHarness(harnessId)].sort((a, b) => a.number - b.number),
    bom: buildBom(p, { harnessId }), note: {}, letters: { sec: new Map(), det: new Map() },
  };
  const { main, low } = contentRects(g);
  const seen = new Map<string, number>();
  for (const e of c.ends) if (e.harnessLabel) seen.set(e.harnessLabel, (seen.get(e.harnessLabel) ?? 0) + 1);
  dupLabels = new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
  const warnings: string[] = [];
  const pages: { b: B; kind: SheetKind; title: string }[] = [];
  const newPage = (kind: SheetKind, suffix = '') => {
    const b = new B(m);
    const title = TITLES[kind] + suffix;
    pages.push({ b, kind, title });
    b.text(g.L + 3, g.T + 6.5, `SAYFA ${pages.length} · ${title}`, 10, { bold: true });
    return b;
  };
  const nt = buildNotes(c);
  const branchIndex: SheetResult['branchIndex'] = {}, wireIndex: SheetResult['wireIndex'] = {};
  const markEnds = (b: B, page: number) => { for (const e of c.ends) if (b.refs[e.id] && !branchIndex[e.id]) branchIndex[e.id] = { page }; };
  const figTitle = (b: B, x: number, y: number, s: string) => b.text(x, y, s, 10, { bold: true, anchor: 'middle' });

  // ---- 1) Bağlantı şeması (+ notlar + BOM sığarsa)
  const notesW = opts.paper === 'A3' ? 122 : 96;
  const rightX = main.x + notesW + 6, rightW = main.x + main.w - rightX;
  const bCols = bomCols(rightW), bRows = bomData(c);
  const bomH = tableHeight(new B(m), bCols, bRows);
  const notesBottom = notesW <= low.w ? g.Bt - 2 : main.y + main.h;
  const trialNotes = new B(m);
  const notesFit = drawNotes(c, trialNotes, main.x, main.y, notesW, notesBottom, nt).fit;
  const schemTop = main.y + 6;
  const schemAvail = main.y + main.h - bomH - 8 - schemTop - 8;
  const combined = planSchematic(c, c.wires, rightW);
  let notesOnFirst = false;
  if (notesFit && combined.ok && combined.h <= schemAvail) {
    const b = newPage('schematic', ' · NOTLAR · BOM');
    merge(b, trialNotes);
    combined.draw(b, rightX, schemTop);
    figTitle(b, rightX + rightW / 2, schemTop + combined.h + 6, 'ŞEKİL 1');
    table(b, rightX, main.y + main.h, bCols, bRows, main.y, 0, { headerAtBottom: true });
    notesOnFirst = true;
  } else {
    // şema tek başına: sığmazsa wire'lar uç çiftlerine göre gruplanıp sayfalara bölünür
    const endIdx = (x: Wire['a']) => { if (x.kind === 'splice') return c.ends.length + c.splices.findIndex((s) => s.id === x.spliceId); const be = idx.branchOf(harnessId, x); return be ? c.ends.findIndex((e) => e.id === be.id) : 998; };
    const ordered = [...c.wires].sort((a, b) => { const ka = [endIdx(a.a), endIdx(a.b)].sort((x, y) => x - y), kb = [endIdx(b.a), endIdx(b.b)].sort((x, y) => x - y); return ka[0] - kb[0] || ka[1] - kb[1] || a.number - b.number; });
    const avail = main.h - 14;
    let start = 0, part = 0;
    while (start < ordered.length || (ordered.length === 0 && part === 0)) {
      let lo = 1, hi = ordered.length - start, best = 0;
      while (lo <= hi) { const mid = (lo + hi) >> 1; const pl = planSchematic(c, ordered.slice(start, start + mid), main.w); if (pl.ok && pl.h <= avail) { best = mid; lo = mid + 1; } else hi = mid - 1; }
      if (ordered.length && best === 0) { best = 1; warnings.push('Bağlantı şemasında bir hat sayfaya sığmadı.'); }
      const chunk = ordered.slice(start, start + best);
      const pl = planSchematic(c, chunk, main.w);
      const more = start + best < ordered.length || part > 0;
      const b = newPage('schematic', more ? ` (${part + 1})` : '');
      pl.draw(b, main.x, main.y + 4);
      figTitle(b, main.x + main.w / 2, main.y + 4 + pl.h + 7, more ? `ŞEKİL 1 (${part + 1}. kısım)` : 'ŞEKİL 1');
      if (more) b.text(main.x, main.y + main.h, 'Şema hat gruplarına bölündü. Aynı connector başka kısımda da görünebilir.', BODY, { c: GRAY });
      start += best; part++;
      if (!ordered.length) break;
    }
  }
  pages.forEach((pg, i) => markEnds(pg.b, i + 1));

  // ---- 2) Kablaj görünümü + kesitler/detaylar
  const hvB = newPage('harness');
  const hvPage = pages.length;
  const hv = drawHarnessView(hvB, c, { x: main.x, y: main.y + 4, w: main.w, h: main.h });
  hvB.text(main.x + main.w / 2, main.y + 4 + hv.h + 6, 'ŞEKİL 2 · ÖLÇEKSİZ', 10, { bold: true, anchor: 'middle' });
  const placed = hv.items.map((it) => (it.kind === 'section' ? sectionItem(c, it) : detailItem(c, it)));
  const bandTop = main.y + 4 + hv.h + 12;
  let rest = flow(hvB, [{ x: main.x, y: bandTop, w: main.w, h: main.y + main.h - bandTop }, low].filter((r) => r.h > 20), placed);
  let sdPage = rest.length < placed.length ? hvPage : 0;
  while (rest.length) {
    const b = newPage('sections');
    if (!sdPage) sdPage = pages.length;
    const before = rest.length;
    rest = flow(b, [main, low].filter((r) => r.h > 20), rest);
    if (rest.length === before) { warnings.push('Kesit/detay sayfaya sığmadı.'); break; }
  }
  if (!sdPage) sdPage = hvPage;

  // ---- 3) Connector önden görünümleri
  const ncol = 3;
  const cw = (main.w - (ncol - 1) * 6) / ncol;
  const cards: Placed[] = [];
  for (const e of c.ends) {
    const rows = endPins(c, e);
    // çok satırlı uç: tablo parçalara bölünür
    let s = 0, first = true;
    const rowH = lh(BODY) + 0.8;
    const firstCap = Math.max(4, Math.floor((main.h - 70 - (catalogView(mateOf(c, e)) ? 63 : 0)) / rowH)), nextCap = Math.max(4, Math.floor((main.h - 20) / rowH));
    do {
      const cap = first ? firstCap : nextCap;
      cards.push(faceCard(c, e, cw, rows.slice(s, s + cap), !first));
      s += cap; first = false;
    } while (s < rows.length);
  }
  let fvPage = 0;
  let pendingCards = cards;
  while (pendingCards.length) {
    const b = newPage('faces');
    if (!fvPage) fvPage = pages.length;
    // sütun akışı: kartlar sütun sütun dizilir
    const colX = Array.from({ length: ncol }, (_, i) => main.x + i * (cw + 6));
    const colY = colX.map(() => main.y + 4);
    const left: Placed[] = [];
    for (const card of pendingCards) {
      let k = colY.indexOf(Math.min(...colY));
      const bottomOf = (i: number) => (colX[i] + cw <= low.x + low.w ? g.Bt - 2 : main.y + main.h);
      if (colY[k] + card.h > bottomOf(k)) { const alt = colY.findIndex((yy, i) => yy + card.h <= bottomOf(i)); if (alt < 0) { left.push(card); continue; } k = alt; }
      card.draw(b, colX[k], colY[k]); colY[k] += card.h + 6;
    }
    pages.forEach((pg, i) => markEnds(pg.b, i + 1));
    if (left.length === pendingCards.length) { warnings.push('Connector görünümü sayfaya sığmadı.'); break; }
    pendingCards = left;
  }

  // ---- 4) Notlar ve BOM (ilk sayfaya sığmadıysa)
  if (!notesOnFirst) {
    const b = newPage('notes');
    drawNotes(c, b, main.x, main.y, notesW, notesBottom, nt);
    let next = table(b, rightX, main.y + main.h, bCols, bRows, main.y, 0, { headerAtBottom: true }).next;
    while (next < bRows.length) {
      const bb = newPage('notes', ' (BOM devam)');
      const before = next;
      next = table(bb, main.x, main.y + main.h, bomCols(main.w), bRows, main.y, next, { headerAtBottom: true }).next;
      if (next === before) { warnings.push('BOM satırı sayfaya sığmadı.'); break; }
    }
  }

  // ---- 5) Wire list
  const rows = wireRows(c);
  let next = 0, wlPage = 0;
  do {
    const b = newPage('wires', next ? ' (devam)' : '');
    if (!wlPage) wlPage = pages.length;
    const pn = pages.length;
    const start = next;
    next = wireTable(b, rows, main.x, main.y + 2, main.w, g.Bt - g.tbH - 3, next);
    for (let i = start; i < next; i++) wireIndex[rows[i].wire.id] = { page: pn };
    if (next === start && rows.length) { warnings.push('Wire tablosu satırı sayfaya sığmadı.'); break; }
  } while (next < rows.length);

  // ---- son: yer tutucular, çerçeveler
  const tok: Record<string, string> = { [TOK.WL]: String(wlPage), [TOK.FV]: String(fvPage || hvPage), [TOK.HV]: String(hvPage), [TOK.SD]: String(sdPage) };
  const total = pages.length;
  pages.forEach((pg, i) => {
    drawFrame(pg.b, g, { p, hId: harnessId, paper: opts.paper, status, generatedAt: opts.generatedAt, appVersion: opts.appVersion }, i + 1, total, pg.title);
    for (const pr of pg.b.prims) if (pr.t === 'text' && pr.s.includes('\u0001')) for (const [k, v] of Object.entries(tok)) pr.s = pr.s.split(k).join(v);
  });
  pages.forEach((pg, i) => markEnds(pg.b, i + 1));
  const fontMinPt = Math.min(...pages.map((pg) => pg.b.minPt));
  return {
    pages: pages.map((pg, i) => ({ wMm: g.W, hMm: g.H, prims: pg.b.prims, refs: pg.b.refs, title: `${h.code} sayfa ${i + 1} · ${pg.title}` })),
    wireIndex, branchIndex, status, warnings, fontMinPt, kinds: pages.map((pg) => pg.kind),
  };
}
