import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addConnector, addUnit, connectPairs, createHarness, generatePins } from '../src/model/commands';
import { createProject } from '../src/model/project';
import { History } from '../src/model/tx';
import { Project } from '../src/model/types';
import { buildScene, Scene } from '../src/route/schematic';
import { overlapReport, segmentHitsRect } from '../src/route/router';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { sampleBranched, sampleDense } from '../src/samples';

/** Üç birimli vaka: A(J1,J2) solda; B üstte, C altta sağda. Saf rotalamada iki hat ortak dikey koridoru paylaşır. */
function threeUnit(order: 'abc' | 'cba' = 'abc', layout: { a: [number, number]; b: [number, number]; c: [number, number] } = { a: [80, 200], b: [640, 80], c: [640, 360] }): Project {
  const p = createProject('Üç unit');
  const h = new History(p);
  h.run('kur', (w) => {
    const mk = (t: 'A' | 'B' | 'C') => {
      const u = addUnit(w, { name: t, tag: t }, { x: layout[t.toLowerCase() as 'a'][0], y: layout[t.toLowerCase() as 'a'][1] });
      if (t === 'A') { generatePins(w, addConnector(w, u.id, { label: 'J1' }).id, 2); generatePins(w, addConnector(w, u.id, { label: 'J2' }).id, 2); }
      else generatePins(w, addConnector(w, u.id, { label: 'J1' }).id, 2);
    };
    (order === 'abc' ? ['A', 'B', 'C'] : ['C', 'B', 'A']).forEach((t) => mk(t as any));
    const H = createHarness(w, { code: 'W1' });
    const pin = (tag: string, con: string, cav: string) => Object.values(p.pins).find((x) => { const c = p.connectors[x.connectorId]; return c.label === con && p.units[c.unitId].tag === tag && x.cavity === cav; })!.id;
    const pairs = [{ a: pin('A', 'J1', '1'), b: pin('B', 'J1', '1') }, { a: pin('A', 'J2', '1'), b: pin('C', 'J1', '1') }];
    connectPairs(w, H.id, order === 'abc' ? pairs : pairs.reverse());
  });
  return p;
}

function assertClean(s: Scene, expectEdges: number) {
  assert.equal(s.edges.length, expectEdges, 'her beklenen fiziksel kenar sahnede');
  const ok = s.edges.filter((e) => e.ok);
  assert.equal(ok.length + s.unrouted.length, expectEdges, 'rotalanan + açık uyarılı = beklenen (sessiz kayıp 0)');
  assert.equal(overlapReport(ok.map((e) => ({ id: e.id, points: e.points }))).total, 0, 'pozitif uzunlukta çakışma 0 px');
  // rotalar kartların içinden geçmez (port çıkışı hariç ilk/son segment)
  for (const e of ok) for (let i = 2; i < e.points.length - 1; i++) for (const c of s.cards) assert.ok(!segmentHitsRect(e.points[i - 1], e.points[i], { x: c.x + 1, y: c.y + 1, w: c.w - 2, h: c.h - 2 }), `${e.id} kart ${c.tag} içinden geçiyor`);
  // port başına tek kenar (aynı porttan iki hat çıkmaz)
  const ports = s.cards.flatMap((c) => c.rows.flatMap((r) => r.ports.map((p) => `${p.x},${p.y}`)));
  assert.equal(new Set(ports).size, ports.length, 'portlar ayrı');
}

test('B: üç birimli vaka — 0 px örtüşme, iki ayrı port, iki rota', () => {
  const s = buildScene(threeUnit(), 'physical');
  assertClean(s, 2);
  assert.equal(s.unrouted.length, 0);
  const portsA = s.cards.find((c) => c.tag === 'A')!.rows.flatMap((r) => r.ports);
  assert.equal(portsA.length, 2);
  assert.notEqual(portsA[0].y, portsA[1].y);
  assert.ok(s.edges.every((e) => e.ok));
  console.log('  üç birimli örtüşme:', s.overlapPx, 'px; rotalar:', s.edges.map((e) => e.points.length - 1 + ' segment').join(', '));
});

test('B: giriş sırası ve kimlik değişince sonuç geometrisi aynı', () => {
  const s1 = buildScene(threeUnit('abc'), 'physical');
  const s2 = buildScene(threeUnit('cba'), 'physical');
  const norm = (s: Scene) => s.edges.map((e) => JSON.stringify(e.points)).sort();
  assert.deepEqual(norm(s1), norm(s2));
  assertClean(s2, 2);
});

test('B: kaydet ve yeniden aç sonrası aynı rota', () => {
  const p = threeUnit();
  const s1 = buildScene(p, 'physical');
  const q = parseProjectText(serialize(p)).project;
  const s2 = buildScene(q, 'physical');
  assert.deepEqual(s1.edges.map((e) => e.points), s2.edges.map((e) => e.points));
});

test('B: engelli çıkış — C kartı A portunun hemen önünde', () => {
  const s = buildScene(threeUnit('abc', { a: [80, 200], b: [700, 60], c: [344, 200] }), 'physical');
  assertClean(s, 2);
});

test('B: çakışan kilitli kartlar — kenar kaybolmaz', () => {
  const s = buildScene(threeUnit('abc', { a: [80, 200], b: [200, 220], c: [640, 360] }), 'physical');
  assertClean(s, 2);
  console.log('  çakışan kart: rotalanan', s.edges.filter((e) => e.ok).length, 'açık uyarı', s.unrouted.length);
});

test('B: yoğun fan-out — 8 kenar, çakışma 0', () => {
  const s = buildScene(sampleDense(), 'physical');
  assertClean(s, 8);
  console.log('  fan-out: rotalanan', s.edges.filter((e) => e.ok).length, '/ 8, kesişim', s.crossings.length, 'işaretçi', s.markers.length);
});

test('B: gerçek splice — fiziksel görünümde splice düğümü ve tüm kenarlar', () => {
  const p = sampleBranched();
  const s = buildScene(p, 'physical');
  assert.equal(s.splices.length, 4);
  // her wire bir kenarda temsil edilir
  const covered = new Set(s.edges.flatMap((e) => e.wireIds));
  assert.equal(covered.size, Object.keys(p.wires).length);
  assertClean(s, s.edges.length);
  console.log('  dallı: kenar', s.edges.length, 'rotalanan', s.edges.filter((e) => e.ok).length, 'açık', s.unrouted.length);
});

test('architecture görünümler: haberleşme, güç, toprak ayrışır', () => {
  const p = sampleBranched(); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
  const comm = buildScene(p, 'comm'), pw = buildScene(p, 'power'), gr = buildScene(p, 'ground');
  assert.ok(comm.edges.every((e) => e.kind === 'comm'));
  assert.ok(pw.edges.every((e) => e.kind === 'power'));
  assert.ok(gr.edges.every((e) => e.kind === 'ground' || e.kind === 'shield'));
  assert.ok(pw.edges.some((e) => e.arrow === 'forward'));
  for (const s of [comm, pw, gr]) assertClean(s, s.edges.length);
});
