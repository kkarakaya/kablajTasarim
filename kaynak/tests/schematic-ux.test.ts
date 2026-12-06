import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addConnector, addUnit, BlockedError, connectPairs, createHarness, generatePins, rewireEnd, updatePins } from '../src/model/commands';
import { createProject } from '../src/model/project';
import { History } from '../src/model/tx';
import { Id, Project } from '../src/model/types';
import { adaptRoute, buildScene, moveSegment, routeKey, Scene } from '../src/route/schematic';
import { crossings, overlapReport, Pt, segmentHitsRect } from '../src/route/router';
import { freeOffset, overlaps, qualityScore, reduceCrossings, sceneQuality } from '../src/route/optimize';
import { connectorCompat } from '../src/rules/suggest';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { sampleAvionics } from '../src/sampleAvionics';
import { sampleBranched, sampleDense } from '../src/samples';

const ortho = (pts: Pt[]) => pts.every((q, i) => i === 0 || q.x === pts[i - 1].x || q.y === pts[i - 1].y);

/** A solda, B sağda; A/J1–B/J1 arasında iki wire, ayrıca C altta (A/J2–C/J1). */
function abc(pos: Record<'A' | 'B' | 'C', [number, number]> = { A: [80, 80], B: [640, 80], C: [640, 400] }): { p: Project; h: History } {
  const p = createProject('ux');
  const h = new History(p);
  h.run('kur', (w) => {
    for (const t of ['A', 'B', 'C'] as const) {
      const u = addUnit(w, { name: t, tag: t }, { x: pos[t][0], y: pos[t][1] });
      generatePins(w, addConnector(w, u.id, { label: 'J1' }).id, 4);
      if (t === 'A') generatePins(w, addConnector(w, u.id, { label: 'J2' }).id, 4);
    }
    const H = createHarness(w, { code: 'W1' });
    connectPairs(w, H.id, [{ a: pin(p, 'A', 'J1', '1'), b: pin(p, 'B', 'J1', '1') }, { a: pin(p, 'A', 'J1', '2'), b: pin(p, 'B', 'J1', '2') }, { a: pin(p, 'A', 'J2', '1'), b: pin(p, 'C', 'J1', '1') }]);
  });
  return { p, h };
}
function pin(p: Project, tag: string, con: string, cav: string): Id {
  return Object.values(p.pins).find((x) => { const c = p.connectors[x.connectorId]; return c.label === con && p.units[c.unitId].tag === tag && x.cavity === cav; })!.id;
}
const unitOf = (p: Project, tag: string) => Object.values(p.units).find((u) => u.tag === tag)!.id;
const connOf = (p: Project, tag: string, lbl: string) => Object.values(p.connectors).find((c) => c.label === lbl && p.units[c.unitId].tag === tag)!.id;
const edgeAC = (s: Scene, p: Project) => s.edges.find((e) => e.from.connectorId === connOf(p, 'A', 'J2') || e.to.connectorId === connOf(p, 'A', 'J2'))!;

test('moveSegment: ara segment kayar, hat dik açılı kalır, uçlar yerinde', () => {
  const pts = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 100 }, { x: 200, y: 100 }];
  const m = moveSegment(pts, 1, 80);
  assert.ok(ortho(m));
  assert.deepEqual(m[0], pts[0]); assert.deepEqual(m[m.length - 1], pts[3]);
  assert.ok(m.some((q) => q.x === 80), 'dikey segment x=80 oldu');
  // port'a değen yatay ilk segment: port çıkışında kısa yatay parça kalır
  const s2 = moveSegment([{ x: 0, y: 0 }, { x: 200, y: 0 }], 0, 48, 24);
  assert.ok(ortho(s2));
  assert.equal(s2[1].y, 0, 'port çıkışı yatay');
  assert.ok(s2.some((q) => q.y === 48));
  assert.deepEqual(s2[s2.length - 1], { x: 200, y: 0 });
});

test('elle güzergâh: kaydedilir, sahnede aynen kullanılır, undo/redo ve dosya gidiş-dönüşü korunur', () => {
  const { p, h } = abc(); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
  const s0 = buildScene(p, 'physical');
  const e = edgeAC(s0, p);
  const i = e.points.findIndex((q, k) => k < e.points.length - 1 && q.y !== e.points[k + 1].y && q.x === e.points[k + 1].x);
  const seg = i >= 0 ? i : 0;
  const v = (e.points[seg].y === e.points[seg + 1].y ? e.points[seg].y : e.points[seg].x) - 64;
  const pts = moveSegment(e.points, seg, v, 24);
  h.run('Hat güzergâhı', (w) => w.view('routes', routeKey('physical', e.id), pts), 'layout');
  const s1 = buildScene(p, 'physical');
  const e1 = s1.edges.find((x) => x.id === e.id)!;
  assert.equal(e1.manual, true);
  assert.deepEqual(e1.points, pts);
  assert.equal(overlapReport(s1.edges.filter((x) => x.ok).map((x) => ({ id: x.id, points: x.points }))).total, 0, 'diğer hatlar elle güzergâhla çakışmaz');
  const q = parseProjectText(serialize(p)).project;
  assert.deepEqual(buildScene(q, 'physical').edges.find((x) => x.id === e.id)!.points, pts, 'kaydet/aç sonrası aynı');
  h.undo();
  assert.equal(p.layout.routes?.[routeKey('physical', e.id)], undefined, 'geri alındı');
  assert.ok(!buildScene(p, 'physical').edges.find((x) => x.id === e.id)!.manual);
  h.redo();
  assert.deepEqual(p.layout.routes?.[routeKey('physical', e.id)], pts);
});

test('elle güzergâh: kart taşınınca uçlar yeni porta uyar; kart içinden geçerse otomatiğe döner', () => {
  const { p, h } = abc(); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
  const e = edgeAC(buildScene(p, 'physical'), p);
  const pts = moveSegment(e.points, Math.floor(e.points.length / 2) - 1, 400, 24);
  h.run('g', (w) => w.view('routes', routeKey('physical', e.id), pts), 'layout');
  // C kartını 32 px aşağı taşı: ara dikey parça yerinde kalır, uçlar yeni port yüksekliğine kayar
  const C = unitOf(p, 'C');
  h.run('taşı', (w) => w.layout(C, { x: 640, y: 432 }), 'layout');
  const s = buildScene(p, 'physical');
  const e2 = s.edges.find((x) => x.id === e.id)!;
  assert.equal(e2.manual, true);
  assert.ok(ortho(e2.points));
  const port = s.cards.flatMap((c) => c.rows.flatMap((r) => r.ports)).filter((q) => q.edgeId === e.id);
  for (const q of port) assert.ok(e2.points.some((pt) => pt.x === q.x && pt.y === q.y), 'uç port üzerinde');
  // B kartını hattın ara parçasının üzerine koy: elle güzergâh geçersizleşir, hat yine rotalanır
  const mid = pts[Math.floor(pts.length / 2)];
  h.run('engel', (w) => w.layout(unitOf(p, 'B'), { x: mid.x - 120, y: mid.y - 40 }), 'layout');
  const s3 = buildScene(p, 'physical');
  const e3 = s3.edges.find((x) => x.id === e.id)!;
  assert.ok(s3.manualDropped.includes(e.id));
  assert.ok(!e3.manual);
  assert.ok(e3.ok, 'otomatik rotalandı');
});

test('adaptRoute: port yönü bozulursa null', () => {
  const r = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 100 }, { x: 200, y: 100 }];
  assert.ok(adaptRoute(r, { x: 0, y: 8 }, 1, { x: 200, y: 96 }, -1));
  assert.equal(adaptRoute(r, { x: 60, y: 0 }, 1, { x: 200, y: 100 }, -1), null);
});

test('Snap: kartlar, portlar ve otomatik hatların köşeleri 16 px ızgarada', () => {
  for (const mk of [sampleBranched, sampleDense, () => abc().p]) {
    const p = mk();
    p.layout.flags = { snap: true };
    const s = buildScene(p, 'physical');
    assert.equal(s.grid, 16);
    for (const c of s.cards) { assert.equal(c.x % 16, 0); assert.equal(c.y % 16, 0); for (const r of c.rows) for (const q of r.ports) assert.equal(q.y % 16, 0); }
    for (const e of s.edges.filter((x) => x.ok)) for (const q of e.points.slice(1, -1)) assert.ok(q.x % 16 === 0 && q.y % 16 === 0, `${e.id} köşe ${q.x},${q.y} ızgarada değil`);
    assert.equal(s.unrouted.length, 0);
    assert.equal(s.overlapPx, 0);
  }
});

test('Port tarafı: connector sola alınınca tüm portları kartın sol kenarında', () => {
  const { p, h } = abc();
  const b1 = connOf(p, 'B', 'J1');
  h.run('sol', (w) => w.view('sides', b1, -1), 'layout');
  let s = buildScene(p, 'physical');
  const card = s.cards.find((c) => c.unitId === unitOf(p, 'B'))!;
  const row = card.rows.find((r) => r.connectorId === b1)!;
  assert.ok(row.ports.length > 0 && row.ports.every((q) => q.x === card.x && q.side === -1));
  h.run('sağ', (w) => w.view('sides', b1, 1), 'layout');
  s = buildScene(p, 'physical');
  const card2 = s.cards.find((c) => c.unitId === unitOf(p, 'B'))!;
  assert.ok(card2.rows.find((r) => r.connectorId === b1)!.ports.every((q) => q.x === card2.x + card2.w));
  assert.ok(s.edges.every((e) => e.ok));
});

test('Etiket kayması saklanır ve uygulanır', () => {
  const { p, h } = abc();
  const s0 = buildScene(p, 'physical');
  const l0 = s0.labels[0];
  h.run('etiket', (w) => w.view('labels', routeKey('physical', l0.edgeId), { dx: 32, dy: -16 }), 'layout');
  const l1 = buildScene(p, 'physical').labels.find((l) => l.edgeId === l0.edgeId)!;
  assert.equal(l1.x, l0.x + 32); assert.equal(l1.y, l0.y - 16); assert.ok(l1.moved);
});

test('Port sıralama ve sök-yeniden-çiz: örneklerde kesişim azalır, çakışma ve rotasız artmaz', () => {
  let a = 0, b = 0;
  for (const mk of [sampleAvionics, sampleBranched, sampleDense]) for (const v of ['physical', 'harness', 'general'] as const) {
    const p = mk(); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
    const s0 = buildScene(p, v, {}, undefined, { improve: false });
    const s1 = buildScene(p, v);
    a += s0.crossings.length; b += s1.crossings.length;
    assert.equal(s1.overlapPx, 0);
    assert.ok(s1.unrouted.length <= s0.unrouted.length);
  }
  assert.ok(b <= a, `iyileştirme sonrası kesişim ${b} > ${a}`);
  console.log('  kesişim: iyileştirmesiz', a, '→ iyileştirmeli', b);
});

test('Rotalama deterministik: aynı girdi iki kez aynı geometri', () => {
  const p = sampleAvionics();
  const g = (s: Scene) => JSON.stringify(s.edges.map((e) => e.points));
  assert.equal(g(buildScene(p, 'physical')), g(buildScene(p, 'physical')));
});

test('Demetleme: aynı harness paralel hatları ortak koridorda 16 px aralıkla yan yana', () => {
  const { p } = abc({ A: [80, 80], B: [800, 400], C: [800, 800] }); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
  // A/J1→B/J1 tek kenar (iki wire); A/J2→C/J1 aynı harness: dikey koridorda yan yana gitmeli
  const s = buildScene(p, 'physical');
  const vs = s.edges.flatMap((e) => e.points.slice(1).map((q, i) => ({ id: e.id, a: e.points[i], b: q })).filter((x) => x.a.x === x.b.x && Math.abs(x.a.y - x.b.y) > 100));
  const xs = [...new Set(vs.map((x) => x.a.x))].sort((m, n) => m - n);
  assert.ok(xs.length >= 2);
  assert.ok(xs.some((x, i) => i > 0 && x - xs[i - 1] === 16), `dikey koridorlar: ${xs.join(',')}`);
});

test('rewireEnd: uç taşınır, harness ucu güncellenir; engelde model değişmez', () => {
  const { p, h } = abc();
  const w = Object.values(p.wires).find((x) => x.a.kind === 'pin' && p.connectors[x.a.connectorId].label === 'J2')!;
  const target = pin(p, 'A', 'J1', '4');
  h.run('uç', (wr) => rewireEnd(wr, w.id, 'a', target));
  assert.equal((p.wires[w.id].a as any).pinId, target);
  assert.ok(!Object.values(p.harnessEnds).some((e) => e.connectorId === connOf(p, 'A', 'J2')), 'artık kullanılmayan A/J2 ucu kaldırıldı');
  h.undo();
  assert.equal((p.wires[w.id].a as any).connectorId, connOf(p, 'A', 'J2'));
  // tür uyuşmazlığı: hedef pin güç, karşı uç haberleşme → engel
  h.run('tür', (wr) => { updatePins(wr, [pin(p, 'C', 'J1', '1')], { kind: 'comm' }); updatePins(wr, [pin(p, 'A', 'J1', '3')], { kind: 'power' }); });
  const before = serialize(p);
  assert.throws(() => h.run('uç2', (wr) => rewireEnd(wr, w.id, 'a', pin(p, 'A', 'J1', '3'))), BlockedError);
  assert.equal(serialize(p), before, 'model yarım kalmadı');
  // aynı pine iki uç: engel
  assert.throws(() => h.run('uç3', (wr) => rewireEnd(wr, w.id, 'a', (w.b as any).pinId)), BlockedError);
});

test('connectorCompat: aynı connector, boş pin yok ve tür uyuşmazlığı engel; uygun eşleme yeşil', () => {
  const { p, h } = abc();
  const a1 = connOf(p, 'A', 'J1'), b1 = connOf(p, 'B', 'J1'), c1 = connOf(p, 'C', 'J1');
  assert.equal(connectorCompat(p, a1, a1).verdict, 'block');
  h.run('sinyal', (w) => {
    updatePins(w, [pin(p, 'A', 'J1', '3')], { signal: 'CAN_H', kind: 'comm' });
    updatePins(w, [pin(p, 'C', 'J1', '3')], { signal: 'CAN_H', kind: 'comm' });
  });
  assert.equal(connectorCompat(p, a1, c1).verdict, 'ok');
  h.run('tür', (w) => {
    updatePins(w, Object.values(p.pins).filter((x) => x.connectorId === b1).map((x) => x.id), { kind: 'power' });
    updatePins(w, Object.values(p.pins).filter((x) => x.connectorId === a1).map((x) => x.id), { kind: 'comm' });
  });
  const r = connectorCompat(p, a1, b1);
  assert.equal(r.verdict, 'block');
  assert.match(r.text, /uyuşmuyor/);
  h.run('nc', (w) => updatePins(w, Object.values(p.pins).filter((x) => x.connectorId === c1).map((x) => x.id), { state: 'nc' }));
  assert.equal(connectorCompat(p, a1, c1).verdict, 'block');
});

test('Çakışma koruması: freeOffset kartı en yakın boş yere kaydırır', () => {
  const others = [{ x: 0, y: 0, w: 240, h: 200 }, { x: 400, y: 0, w: 240, h: 200 }];
  const m = [{ x: 100, y: 50, w: 240, h: 120 }];
  const off = freeOffset(m, others, 16, 16);
  assert.ok(off.x !== 0 || off.y !== 0);
  assert.ok(!others.some((o) => overlaps({ ...m[0], x: m[0].x + off.x, y: m[0].y + off.y }, o, 16)));
  assert.deepEqual(freeOffset([{ x: 0, y: 400, w: 100, h: 100 }], others), { x: 0, y: 0 });
});

test('Kesişimleri azalt: sonuç hiçbir zaman kötüleşmez; çapraz yerleşimde kesişim azalır, sabit kart yerinde kalır', () => {
  // A/J1→C, A/J2→B: B üstte C altta olunca çaprazlanır
  const { p } = abc({ A: [80, 80], B: [640, 400], C: [640, 80] });
  const pinnedId = unitOf(p, 'A');
  p.layout.units[pinnedId] = { ...p.layout.units[pinnedId], pinned: true };
  const r = reduceCrossings(p, 'physical', {}, {}, 800);
  assert.ok(qualityScore(r.after) <= qualityScore(r.before));
  assert.ok(!(pinnedId in r.positions), 'sabitlenen kart taşınmadı');
  const big = sampleAvionics();
  const r2 = reduceCrossings(big, 'harness', {}, {}, 600);
  assert.ok(r2.after.crossings <= r2.before.crossings);
  console.log('  harness map:', r2.before.crossings, '→', r2.after.crossings, 'kesişim');
});

test('sceneQuality tutarlı: kesişim sayısı crossings() ile aynı', () => {
  const s = buildScene(sampleBranched(), 'physical', {}, undefined, { style: 'ortho' });
  assert.equal(sceneQuality(s).crossings, crossings(s.edges.filter((e) => e.ok).map((e) => ({ id: e.id, points: e.points }))).length);
  for (const e of s.edges.filter((x) => x.ok)) for (let i = 2; i < e.points.length - 1; i++) for (const c of s.cards) assert.ok(!segmentHitsRect(e.points[i - 1], e.points[i], { x: c.x + 1, y: c.y + 1, w: c.w - 2, h: c.h - 2 }));
});
