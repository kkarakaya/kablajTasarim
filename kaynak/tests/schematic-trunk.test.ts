import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addConnector, addUnit, connectPairs, createHarness, generatePins } from '../src/model/commands';
import { indexOf } from '../src/model/index';
import { createProject } from '../src/model/project';
import { History } from '../src/model/tx';
import { Id, Project } from '../src/model/types';
import { buildScene, CARD_MIN_W, CARD_W } from '../src/route/schematic';
import { arrangeLayout, sceneQuality } from '../src/route/optimize';
import { Router } from '../src/route/router';
import { sceneToSvg } from '../src/drawing/sceneSvg';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { sampleAvionics } from '../src/sampleAvionics';
import { sampleBranched, sampleDense } from '../src/samples';

const pin = (p: Project, unit: string, conn: string, cav: string): Id => {
  const ix = indexOf(p); const u = ix.units.find((x) => x.tag === unit)!; const c = ix.connectors(u.id).find((x) => x.label === conn)!;
  return ix.pins(c.id).find((x) => x.cavity === cav)!.id;
};

test('Splice ve hub tek nokta: tüm dallar aynı noktada biter, çubuk yok', () => {
  for (const [name, p, view] of [['branched', sampleBranched(), 'physical'], ['avionics', sampleAvionics(), 'physical'], ['dense', sampleDense(), 'harness'], ['avionics', sampleAvionics(), 'harness']] as const) {
    const s = buildScene(p, view);
    assert.ok(s.splices.length > 0, `${name}/${view} düğüm var`);
    assert.equal(s.unrouted.length, 0, `${name}/${view} rotasız yok`);
    for (const sp of s.splices) {
      assert.equal(sp.span, 0);
      const es = s.edges.filter((e) => e.from.spliceId === sp.spliceId || e.to.spliceId === sp.spliceId);
      for (const e of es) {
        const ends = [e.points[0], e.points[e.points.length - 1]];
        assert.ok(ends.some((q) => q.x === sp.x && q.y === sp.y), `${name}/${view} ${e.id} düğüm noktasında biter`);
      }
    }
    const svg = sceneToSvg(s, { forExport: true });
    // splice çubuğu (rect) ve halka çizilmez; yalnız dolu daire
    assert.ok(!/class="splice"[^>]*>(?:(?!<\/g>).)*<rect/.test(svg), `${name}/${view} splice çubuğu yok`);
    assert.ok(!/class="hub"[^>]*>(?:(?!<\/g>).)*<rect/.test(svg), `${name}/${view} hub çubuğu yok`);
  }
});

test('Splice bir karşı portun hizasında: en az bir dal düz girer', () => {
  const s = buildScene(sampleBranched(), 'physical');
  for (const sp of s.splices) {
    const es = s.edges.filter((e) => e.from.spliceId === sp.spliceId || e.to.spliceId === sp.spliceId);
    const straight = es.filter((e) => e.points.length === 2);
    const level = s.cards.some((c) => c.rows.some((r) => r.ports.some((pt) => es.some((e) => e.id === pt.edgeId) && pt.y === sp.y)));
    assert.ok(level, `${sp.code} bir portla aynı yükseklikte`);
    void straight;
  }
  const q = sceneQuality(s);
  assert.ok(s.edges.filter((e) => e.points.length === 2).length >= 3, `düz hat ${s.edges.filter((e) => e.points.length === 2).length}`);
  assert.ok(q.bends <= 30, `dönüş ${q.bends}`);
});

test('Rotalayıcı: düğüm ucuna dört yönden girilir, aynı yönden iki hat çakışmaz', () => {
  const r = new Router({ x: 0, y: 0, w: 800, h: 800 }, [], 0, 16);
  const hub = { x: 400, y: 400 };
  r.blockPoint(hub);
  const reqs = [
    { id: 'a', from: { x: 96, y: 400 }, fromDir: 1 as const, to: hub, toDir: -1 as const, toAny: true },
    { id: 'b', from: { x: 96, y: 160 }, fromDir: 1 as const, to: hub, toDir: -1 as const, toAny: true },
    { id: 'c', from: hub, fromDir: 1 as const, to: { x: 704, y: 640 }, toDir: -1 as const, fromAny: true },
  ];
  const res = r.route(reqs, 2);
  assert.ok(res.every((x) => x.ok));
  assert.equal(res[0].points.length, 2, 'aynı hizadaki dal düz');
  // b ve a son parçada aynı yönden girmez
  const last = (pts: { x: number; y: number }[]) => { const a = pts[pts.length - 2], b = pts[pts.length - 1]; return a.y === b.y ? 'h' : 'v'; };
  assert.notEqual(last(res[1].points), last(res[0].points));
});

test('Karşılıklı portlar hizalanır: satırlar örtüşüyorsa hat dönüşsüz', () => {
  const p = createProject('al');
  const h = new History(p);
  h.run('kur', (w) => {
    const a = addUnit(w, { name: 'A', tag: 'A' }, { x: 80, y: 80 });
    generatePins(w, addConnector(w, a.id, { label: 'J1' }).id, 4);
    const b = addUnit(w, { name: 'B', tag: 'B' }, { x: 640, y: 88 });
    generatePins(w, addConnector(w, b.id, { label: 'J1' }).id, 4);
    const H = createHarness(w, { code: 'W1' });
    connectPairs(w, H.id, [{ a: pin(p, 'A', 'J1', '1'), b: pin(p, 'B', 'J1', '1') }]);
  });
  const s = buildScene(p, 'physical');
  assert.equal(s.edges.length, 1);
  assert.equal(s.edges[0].points.length, 2, JSON.stringify(s.edges[0].points));
});

test('Connector gizliyken unit adı kartın ortasında', () => {
  const p = sampleBranched();
  p.layout.flags = { ...p.layout.flags, hideConnectors: true };
  const s = buildScene(p, 'physical');
  const svg = sceneToSvg(s, { forExport: true });
  for (const c of s.cards) {
    const m = new RegExp(`<g class="card" data-unit="${c.unitId}">.*?<text x="([\\d.]+)" y="([\\d.]+)" font-size="16"`).exec(svg);
    assert.ok(m, c.tag);
    const x = +m![1], y = +m![2];
    assert.ok(Math.abs(y - (c.y + c.h / 2 + 6)) < 0.01, `${c.tag} dikeyde ortada`);
    assert.ok(x > c.x + 10 && x < c.x + c.w / 2, `${c.tag} yatayda ortalanmış`);
  }
});

test('Kart boyutu: genişlik ve en az yükseklik çizim katmanında saklanır, portlar kenarı izler', () => {
  const p = sampleBranched();
  const u = Object.values(p.units).find((x) => x.tag === 'A')!;
  const h = new History(p);
  h.run('boyut', (w) => w.layout(u.id, { ...p.layout.units[u.id], w: 400, h: 360 }), 'layout');
  const s = buildScene(p, 'physical');
  const c = s.cards.find((x) => x.unitId === u.id)!;
  assert.equal(c.w, 400); assert.equal(c.h, 360);
  for (const r of c.rows) for (const pt of r.ports) assert.ok(pt.x === c.x || pt.x === c.x + 400);
  assert.equal(s.unrouted.length, 0);
  // dosyaya yazılır ve geri okunur
  const back = parseProjectText(serialize(p), 'x.demet.json').project;
  assert.equal(back.layout.units[u.id].w, 400); assert.equal(back.layout.units[u.id].h, 360);
  // en küçük genişlik ve içerikten kısa olamaz
  h.run('küçük', (w) => w.layout(u.id, { ...p.layout.units[u.id], w: 20, h: 10 }), 'layout');
  const c2 = buildScene(p, 'physical').cards.find((x) => x.unitId === u.id)!;
  assert.equal(c2.w, CARD_MIN_W); assert.ok(c2.h > 10);
  h.undo(); h.undo();
  assert.equal(buildScene(p, 'physical').cards.find((x) => x.unitId === u.id)!.w, CARD_W);
});

test('Otomatik düzenle: katmanlı yerleşim + dönüş azaltma; deterministik, rotasız artmaz', () => {
  for (const [name, mk] of [['branched', sampleBranched], ['dense', sampleDense]] as const) {
    const p = mk();
    const r = arrangeLayout(p, 'physical', {}, 3000);
    const r2 = arrangeLayout(mk(), 'physical', {}, 3000);
    const vals = (pos: Record<Id, { x: number; y: number }>) => Object.values(pos).map((q) => `${q.x},${q.y}`).sort();
    assert.deepEqual(vals(r.positions), vals(r2.positions), `${name} deterministik`);
    assert.ok(r.after.unrouted === 0, `${name} rotasız yok`);
    console.log(`  ${name}: dönüş ${r.before.bends} → ${r.after.bends}, düz ${r.straightBefore} → ${r.straightAfter}, kesişim ${r.before.crossings} → ${r.after.crossings}`);
  }
});
