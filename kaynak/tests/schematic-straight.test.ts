import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../src/model/tx';
import { Id, Project } from '../src/model/types';
import { buildScene, CARD_MIN_W, crossingsAny, ViewKind } from '../src/route/schematic';
import { sceneQuality } from '../src/route/optimize';
import { levelCount, straightenLines, StraightResult } from '../src/route/straighten';
import { sceneToSvg } from '../src/drawing/sceneSvg';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { sampleAvionics } from '../src/sampleAvionics';
import { sampleBranched, sampleDense, sampleTwoEnded } from '../src/samples';

/** Öneriyi projeye tek işlemle uygula (arayüzdeki “Hatları düzle” ile aynı) */
function apply(p: Project, r: StraightResult) {
  const h = new History(p);
  h.run('Hatları düzle', (w) => {
    for (const [u, q] of Object.entries(r.positions)) w.layout(u, { ...(p.layout.units[u] ?? { x: 0, y: 0 }), ...q });
    for (const [k, q] of Object.entries(r.rowGap)) w.view('rowGap', k, q);
    for (const [k, q] of Object.entries(r.portOff)) w.view('portOff', k, q);
    for (const [id, q] of Object.entries(r.nodes)) w.node(id, q);
  }, 'layout');
  return h;
}

test('Düz çizim varsayılan: her hat tek çizgi (dönüş 0), splice/hub tek nokta; ortho bayrağı dik açılı rotalamaya döner', () => {
  for (const mk of [sampleAvionics, sampleBranched]) for (const v of ['harness', 'physical', 'general', 'comm'] as ViewKind[]) {
    const p = mk();
    const s = buildScene(p, v);
    assert.ok(s.straight);
    assert.equal(sceneQuality(s).bends, 0, v);
    assert.ok(s.edges.every((e) => e.ok && e.points.length === 2), `${v}: hepsi iki noktalı`);
    for (const sp of s.splices) {
      assert.equal(sp.span, 0, 'düğüm tek nokta');
      // düğüme bağlı her dal tam noktada biter
      for (const e of s.edges.filter((x) => x.from.spliceId === sp.spliceId || x.to.spliceId === sp.spliceId)) assert.ok(e.points.some((q) => q.x === sp.x && q.y === sp.y), `${e.id} düğümde biter`);
    }
    p.layout.flags = { ...p.layout.flags, ortho: true };
    const o = buildScene(p, v);
    assert.ok(!o.straight);
    assert.ok(o.edges.some((e) => e.points.length > 2), `${v}: dik açılı rotada dönüş var`);
  }
  // SVG: düz çizimde splice çubuğu çizilmez, yalnız nokta
  const svg = sceneToSvg(buildScene(sampleBranched(), 'physical'), { forExport: true });
  const sp = svg.match(/<g class="splice"[^]*?<\/g>/g)!;
  assert.ok(sp.length > 0 && sp.every((g) => !g.includes('<rect')), 'splice yalnız nokta');
});

test('crossingsAny: eğik segment kesişimi; uçta değme ve aynı doğrultu sayılmaz', () => {
  const r = (id: string, a: [number, number], b: [number, number]) => ({ id, points: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }] });
  assert.equal(crossingsAny([r('a', [0, 0], [100, 100]), r('b', [0, 100], [100, 0])]).length, 1);
  assert.equal(crossingsAny([r('a', [0, 0], [100, 100]), r('b', [100, 100], [200, 0])]).length, 0, 'uçta değme');
  assert.equal(crossingsAny([r('a', [0, 50], [100, 50]), r('b', [50, 0], [50, 100])]).length, 1, 'yatay-dikey');
  assert.equal(crossingsAny([r('a', [0, 50], [100, 50]), r('b', [20, 50], [80, 50])]).length, 0, 'aynı doğrultu');
});

test('Hatları düzle: yatay hat artar, kart içinden geçen artmaz; uygulanınca aynı ölçü; deterministik; tek adımda geri alınır', () => {
  const cases: [string, () => Project, ViewKind][] = [['two', sampleTwoEnded, 'physical'], ['two', sampleTwoEnded, 'harness'], ['branched', sampleBranched, 'physical'], ['branched', sampleBranched, 'comm'], ['avionics', sampleAvionics, 'comm'], ['avionics', sampleAvionics, 'harness'], ['avionics', sampleAvionics, 'general']];
  for (const [name, mk, v] of cases) {
    const p = mk();
    const norm = (l: Project['layout']) => JSON.stringify(Object.fromEntries(Object.entries(l).filter(([, v]) => !(v && typeof v === 'object' && !Object.keys(v).length))));
    const before = norm(p.layout);
    const r = straightenLines(p, v);
    assert.ok(r.improved, `${name}/${v} iyileşti`);
    assert.ok(r.levelAfter > r.levelBefore, `${name}/${v}: yatay ${r.levelBefore} → ${r.levelAfter}`);
    assert.ok(r.after.through <= r.before.through + Math.ceil(r.total / 4), `${name}/${v}: kart içinden ${r.before.through} → ${r.after.through}`);
    const h = apply(p, r);
    const s = buildScene(p, v);
    assert.equal(levelCount(s), r.levelAfter, `${name}/${v}: uygulanınca aynı`);
    assert.deepEqual(sceneQuality(s), r.after);
    // kartlar üst üste binmez
    for (const a of s.cards) for (const b of s.cards) if (a !== b) assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), `${a.tag}/${b.tag} çakışıyor`);
    // deterministik
    const again = straightenLines(mk(), v);
    assert.equal(again.levelAfter, r.levelAfter);
    // geri al
    h.undo();
    assert.equal(norm(p.layout), before);
    console.log(`  ${name}/${v}: yatay ${r.levelBefore} → ${r.levelAfter} / ${r.total}, kart içinden ${r.before.through} → ${r.after.through}, kesişim ${r.before.crossings} → ${r.after.crossings}`);
  }
  // iki uçlu örnek: tüm hatlar yatay
  const p = sampleTwoEnded();
  for (const v of ['physical', 'harness', 'general'] as ViewKind[]) { const r = straightenLines(p, v); assert.equal(r.levelAfter, r.total, v); }
});

test('Hatları düzle: sabitlenen kart yerinde kalır; dosya gidiş-dönüşünde aynı çizim', () => {
  const p = sampleDense(); // tüm uç birimler sabit
  const pinned = Object.entries(p.layout.units).filter(([, l]) => l.pinned).map(([u, l]) => [u, l.x, l.y] as const);
  assert.ok(pinned.length > 0);
  const r = straightenLines(p, 'physical');
  apply(p, r);
  for (const [u, x, y] of pinned) assert.deepEqual([p.layout.units[u].x, p.layout.units[u].y], [x, y]);
  const q = parseProjectText(serialize(p), 'x').project;
  assert.equal(JSON.stringify(buildScene(q, 'physical').edges.map((e) => e.points)), JSON.stringify(buildScene(p, 'physical').edges.map((e) => e.points)));
});

test('Kart boyutu: kenardan verilen genişlik ve yükseklik; portlar yeni kenarda; içerikten kısa olamaz; dosyayla taşınır', () => {
  const p = sampleTwoEnded();
  const s0 = buildScene(p, 'physical');
  const c0 = s0.cards[0];
  const u: Id = c0.unitId;
  p.layout.units[u] = { ...p.layout.units[u], w: 400, h: c0.h + 160 };
  const s1 = buildScene(p, 'physical');
  const c1 = s1.cards.find((c) => c.unitId === u)!;
  assert.equal(c1.w, 400); assert.equal(c1.h, c0.h + 160);
  for (const r of c1.rows) for (const pt of r.ports) assert.ok(pt.x === c1.x || pt.x === c1.x + 400, 'port kart kenarında');
  // içerikten kısa ve en küçük genişlikten dar olamaz
  p.layout.units[u] = { ...p.layout.units[u], w: 20, h: 10 };
  const c2 = buildScene(p, 'physical').cards.find((c) => c.unitId === u)!;
  assert.equal(c2.w, CARD_MIN_W); assert.equal(c2.h, c0.h);
  p.layout.units[u] = { ...p.layout.units[u], w: 320, h: c0.h + 64 };
  const q = parseProjectText(serialize(p), 'x').project;
  assert.deepEqual([q.layout.units[u].w, q.layout.units[u].h], [320, c0.h + 64]);
});

test('Connector gizliyken unit adı kartın ortasında', () => {
  const p = sampleTwoEnded();
  p.layout.flags = { hideConnectors: true };
  const s = buildScene(p, 'physical');
  const svg = sceneToSvg(s, { forExport: true });
  for (const c of s.cards) {
    const m = new RegExp(`<g class="card" data-unit="${c.unitId}">[^]*?<text x="([\\d.]+)" y="([\\d.]+)"[^>]*>${c.tag}<`).exec(svg)!;
    assert.ok(m, c.tag);
    const x = +m[1], y = +m[2];
    assert.ok(Math.abs(y - (c.y + c.h / 2 + 6)) < 1, `${c.tag} dikey ortada`);
    assert.ok(x > c.x + 10 && x < c.x + c.w / 2, `${c.tag} yatayda ortalanmış metnin başı`);
  }
});
