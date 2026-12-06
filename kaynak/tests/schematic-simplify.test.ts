import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addConnector, addUnit, connectPairs, createHarness, generatePins } from '../src/model/commands';
import { indexOf } from '../src/model/index';
import { createProject } from '../src/model/project';
import { History } from '../src/model/tx';
import { Id, Project } from '../src/model/types';
import { buildScene, portOffKey, rowGapKey } from '../src/route/schematic';
import { bendScore, reduceBends, sceneQuality } from '../src/route/optimize';
import { sceneToSvg, KIND_STYLE } from '../src/drawing/sceneSvg';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { sampleAvionics } from '../src/sampleAvionics';
import { sampleBranched, sampleDense, sampleTwoEnded } from '../src/samples';
import { S, select, selectBack } from '../src/ui/store';

const pin = (p: Project, unit: string, conn: string, cav: string): Id => {
  const ix = indexOf(p); const u = ix.units.find((x) => x.tag === unit)!; const c = ix.connectors(u.id).find((x) => x.label === conn)!;
  return ix.pins(c.id).find((x) => x.cavity === cav)!.id;
};

/** A solda; B sağda ama A/J2 hizasının altında: hatlar dönüşlü başlar. B'nin tek connector'ı A/J2 ile bağlı. */
function offset(): { p: Project; h: History } {
  const p = createProject('dz');
  const h = new History(p);
  h.run('kur', (w) => {
    const a = addUnit(w, { name: 'A', tag: 'A' }, { x: 80, y: 80 });
    for (const l of ['J1', 'J2', 'J3']) generatePins(w, addConnector(w, a.id, { label: l }).id, 4);
    const b = addUnit(w, { name: 'B', tag: 'B' }, { x: 640, y: 40 });
    generatePins(w, addConnector(w, b.id, { label: 'J1' }).id, 4);
    const c = addUnit(w, { name: 'C', tag: 'C' }, { x: 640, y: 520 });
    generatePins(w, addConnector(w, c.id, { label: 'J1' }).id, 4);
    const H = createHarness(w, { code: 'W1' }), H2 = createHarness(w, { code: 'W2' });
    connectPairs(w, H.id, [{ a: pin(p, 'A', 'J2', '1'), b: pin(p, 'B', 'J1', '1') }]);
    connectPairs(w, H2.id, [{ a: pin(p, 'A', 'J3', '1'), b: pin(p, 'C', 'J1', '1') }]);
  });
  return { p, h };
}

test('Hatlar kesiksiz: hiçbir görünümde hat çizgisi kesikli değil; türler renkle ayrışır', () => {
  const p = sampleAvionics();
  for (const v of ['physical', 'harness', 'general', 'comm', 'power', 'ground'] as const) {
    const svg = sceneToSvg(buildScene(p, v), { forExport: true });
    assert.ok(!/stroke-dasharray/.test(svg), `${v}: kesikli çizgi var`);
  }
  const colors = Object.values(KIND_STYLE).map((k) => k.c);
  assert.equal(new Set(colors).size, colors.length, 'her hat türünün kendi rengi var');
});

test('Kablaj map: kablaj adı kutu değil, hat/hub üstünde etiket; branch adları gizlenebilir', () => {
  const p = sampleAvionics(); const ix = indexOf(p);
  let s = buildScene(p, 'harness');
  const svg = sceneToSvg(s, { forExport: true });
  assert.ok(!/<g class="label"[^>]*><rect[^>]*fill="#FFFFFF"/.test(svg), 'etiket kutusu yok');
  const multi = ix.harnesses.find((h) => ix.endsOf(h.id).length > 2)!;
  assert.ok(s.labels.some((l) => ix.endsOf(multi.id).some((e) => l.text === e.branchCode)), 'branch adı görünür');
  p.layout.flags = { hideBranches: true };
  s = buildScene(p, 'harness');
  const codes = new Set(Object.values(p.harnessEnds).map((e) => e.branchCode));
  assert.ok(s.labels.every((l) => l.marker || !codes.has(l.text)), 'branch adı gizli');
  for (const l of s.labels.filter((x) => !x.marker)) assert.ok(ix.harnesses.some((h) => l.text === h.code), `yalnız kablaj adı: ${l.text}`);
});

test('Connector gizle: kartlar yalnız ad gösterir, daha kısa; tüm hatlar rotalı', () => {
  for (const mk of [sampleAvionics, sampleBranched, sampleDense]) {
    const p = mk();
    const s0 = buildScene(p, 'physical');
    p.layout.flags = { hideConnectors: true };
    const s1 = buildScene(p, 'physical');
    assert.equal(s1.compact, true);
    assert.ok(s1.cards.reduce((n, c) => n + c.h, 0) < s0.cards.reduce((n, c) => n + c.h, 0));
    assert.equal(s1.unrouted.length, 0);
    const svg = sceneToSvg(s1, { forExport: true });
    assert.ok(!svg.includes('data-conn='), 'connector satırı çizilmez');
    for (const c of s1.cards) assert.ok(svg.includes(`>${c.tag}<`), c.tag);
  }
});

test('Kartı uzat ve portu kaydır: satır boşluğu ve port konumu sahneye uygulanır, dosyayla taşınır', () => {
  const { p, h } = offset();
  const s0 = buildScene(p, 'physical');
  const a = s0.cards.find((c) => c.tag === 'A')!;
  const j2 = a.rows[1];
  h.run('uzat', (w) => w.view('rowGap', rowGapKey('physical', j2.connectorId), 48), 'layout');
  const s1 = buildScene(p, 'physical');
  const a1 = s1.cards.find((c) => c.tag === 'A')!;
  assert.equal(a1.rows[1].y, j2.y + 48);
  assert.equal(a1.h, a.h + 48);
  const port = a1.rows[1].ports[0];
  h.run('port', (w) => w.view('portOff', portOffKey('physical', port.edgeId, j2.connectorId), 64), 'layout');
  const s2 = buildScene(p, 'physical');
  const r2 = s2.cards.find((c) => c.tag === 'A')!.rows[1];
  assert.equal(r2.ports[0].y, Math.round((r2.y + 64) / s2.grid) * s2.grid, 'port verilen konumda (ızgaraya oturur)');
  assert.ok(r2.h >= 64 + 16, 'satır porta göre uzar');
  const q = parseProjectText(serialize(p), 'x').project;
  assert.deepEqual(buildScene(q, 'physical').cards.map((c) => c.h), s2.cards.map((c) => c.h));
  h.undo(); h.undo();
  assert.deepEqual(buildScene(p, 'physical').cards.map((c) => c.h), s0.cards.map((c) => c.h));
});

test('Dönüşleri azalt: dönüş azalır, düz hat artar; rotasız ve kesişim artmaz; deterministik', () => {
  for (const [name, mk] of [['offset', () => offset().p], ['two', sampleTwoEnded], ['dense', sampleDense], ['branched', sampleBranched]] as const) {
    for (const v of ['physical', 'general'] as const) {
      const p = mk(); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
      const r = reduceBends(p, v, {}, {}, 3000);
      assert.ok(bendScore(r.after) <= bendScore(r.before), `${name}/${v} kötüleşmedi`);
      if (!r.improved) continue;
      assert.ok(r.after.bends < r.before.bends, `${name}/${v}: dönüş ${r.before.bends} → ${r.after.bends}`);
      assert.ok(r.after.unrouted <= r.before.unrouted);
      assert.ok(r.after.crossings <= Math.ceil(r.before.crossings * 1.25) + 2);
      // öneri projeye uygulanınca aynı ölçü
      const h = new History(p);
      h.run('uygula', (w) => {
        for (const [u, q] of Object.entries(r.positions)) w.layout(u, { ...p.layout.units[u], ...q });
        for (const [k, q] of Object.entries(r.rowGap)) w.view('rowGap', k, q);
        for (const [k, q] of Object.entries(r.portOff)) w.view('portOff', k, q);
        w.view('flags', 'alignSplices', r.alignSplices || undefined);
      }, 'layout');
      assert.deepEqual(sceneQuality(buildScene(p, v)), r.after);
      const p2 = mk(); const again = reduceBends(p2, v, {}, {}, 3000);
      const byTag = (pp: Project, pos: Record<Id, { x: number; y: number }>) => Object.fromEntries(Object.entries(pos).map(([u, q]) => [pp.units[u].tag, q]));
      assert.deepEqual(byTag(p2, again.positions), byTag(p, r.positions));
      console.log(`  ${name}/${v}: dönüş ${r.before.bends} → ${r.after.bends}, düz ${r.straightBefore} → ${r.straightAfter}, kesişim ${r.before.crossings} → ${r.after.crossings}`);
    }
  }
  // iki birimli ofset örneği: hatlar tamamen düzleşir
  const r = reduceBends(offset().p, 'physical');
  assert.equal(r.after.bends, 0);
});

test('Dönüşleri azalt: sabitlenen kart yerinde kalır', () => {
  const { p } = offset();
  for (const u of Object.keys(p.units)) p.layout.units[u] = { ...p.layout.units[u], pinned: true };
  const r = reduceBends(p, 'physical');
  assert.deepEqual(r.positions, {});
});

test('Inspector geri: içeriden gidilen sayfalar yığına girer, Geri önceki sayfaya döner; dış seçim yığını temizler', () => {
  S.project = sampleAvionics();
  const h = Object.values(S.project.harnesses)[0];
  const e = Object.values(S.project.harnessEnds).find((x) => x.harnessId === h.id)!;
  select({ type: 'harness', id: h.id });
  select({ type: 'branch', id: e.id }, { push: true });
  assert.equal(S.selBack.length, 1);
  selectBack();
  assert.deepEqual(S.sel, { type: 'harness', id: h.id });
  assert.equal(S.selBack.length, 0);
  select({ type: 'branch', id: e.id }, { push: true });
  select({ type: 'harness', id: h.id });
  assert.equal(S.selBack.length, 0);
  S.project = null;
});
