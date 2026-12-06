import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleAvionics } from '../src/sampleAvionics';
import { indexOf } from '../src/model/index';
import { History } from '../src/model/tx';
import { deleteHarness, deleteSplice } from '../src/model/commands';
import { modelHash } from '../src/model/project';
import { mateCompat } from '../src/rules/mating';
import { checkProject } from '../src/rules/check';
import { standardParts, familyOf } from '../src/catalog/families';
import { buildScene } from '../src/route/schematic';
import { autoLayoutPositions, routeQuality } from '../src/route/autolayout';
import { parseProjectText, serialize } from '../src/io/projectFile';

test('harness ve splice silinir, tek adımda geri alınır', () => {
  const p = sampleAvionics(); const h = new History(p); const ix = indexOf(p);
  const before = modelHash(p);
  const w = ix.harnesses.find((x) => ix.splicesOf(x.id).length)!;
  const n = Object.keys(p.wires).length;
  h.run('sil', (wr) => deleteHarness(wr, w.id));
  assert.ok(!p.harnesses[w.id]); assert.ok(Object.keys(p.wires).length < n);
  assert.ok(Object.values(p.harnessEnds).every((e) => e.harnessId !== w.id));
  h.undo();
  assert.equal(modelHash(p), before);
  const sp = Object.values(p.splices)[0];
  h.run('splice sil', (wr) => deleteSplice(wr, sp.id));
  assert.ok(!p.splices[sp.id]); h.undo(); assert.equal(modelHash(p), before);
});

test('mating uyumu: boş = sarı (empty), uyumsuz = kırmızı (bad), eş = ok', () => {
  const parts = standardParts();
  const dev = parts.find((c) => c.partNumber === 'D38999/20WB35PN')!;
  const okMate = parts.find((c) => c.partNumber === 'D38999/26WB35SN')!;
  const wrongInsert = parts.find((c) => c.partNumber === 'D38999/26WB98SN')!;
  const sameGender = parts.find((c) => c.partNumber === 'D38999/26WB35PN')!;
  assert.equal(mateCompat(dev, undefined).state, 'empty');
  assert.equal(mateCompat(dev, okMate).state, 'ok');
  assert.equal(mateCompat(dev, wrongInsert).state, 'bad');
  assert.equal(mateCompat(dev, sameGender).state, 'bad');
  // projede uyumsuz eş → R-MATE engel
  const p = sampleAvionics(); const h = new History(p);
  const e = Object.values(p.harnessEnds)[0];
  h.run('yanlış eş', (w) => { w.put('catalog', wrongInsert); w.patch('harnessEnds', e.id, { matingPartId: wrongInsert.id }); });
  assert.ok(checkProject(p).some((f) => f.ruleId === 'R-MATE' && f.verdict === 'block'));
});

test('katalog: standart aileler, pin aralığı, AWG ve eş eşlemesi', () => {
  const parts = standardParts();
  const fams = new Set(parts.map(familyOf));
  for (const f of ['D38999-III', 'D26482-I', 'DSUB', 'DSUB-HD', 'MICRO-D']) assert.ok(fams.has(f), f);
  const pins = parts.map((c) => c.pinCount ?? 0);
  assert.equal(Math.min(...pins), 2); assert.equal(Math.max(...pins), 128);
  assert.ok(parts.every((c) => c.awgMin && c.awgMax && c.awgMin <= c.awgMax && c.gender && c.shellType));
  assert.ok(parts.every((c) => c.verification.partNumber === 'unverified'));
  const ids = new Set(parts.map((c) => c.id));
  assert.ok(parts.every((c) => (c.matingPartIds ?? []).every((m) => ids.has(m))), 'tüm eşler katalogda');
  console.log(`  standart kayıt: ${parts.length}`);
});

test('dosya eki ve düğüm konumu proje dosyasıyla taşınır', () => {
  const p = sampleAvionics(); const h = new History(p);
  const u = indexOf(p).units[0];
  // hub yalnız çok uçlu kablajda var
  const mh = indexOf(p).harnesses.find((x) => indexOf(p).endsOf(x.id).length > 2)!;
  h.run('ek', (w) => { w.put('files', { id: 'f1', name: 'ds.pdf', mime: 'application/pdf', size: 4, data: btoa('%PDF'), addedAt: '2026-12-01' }); w.patch('units', u.id, { attachments: ['f1'] }); w.node('hub:' + mh.id, { x: 400, y: 400 }); }, 'semantic');
  const q = parseProjectText(serialize(p), 'x').project;
  assert.equal(q.files.f1.name, 'ds.pdf');
  assert.deepEqual(q.units[u.id].attachments, ['f1']);
  const s = buildScene(q, 'harness');
  const hub = s.splices.find((x) => x.spliceId === 'hub:' + mh.id)!;
  assert.deepEqual([hub.x, hub.y], [400, 400]);
});

test('kablaj map: iki uçlu kablaj tek düz hat, çok uçlu kablajda her uç bir dal; tümü rotalı, örtüşme 0; otomatik düzen dönüşü azaltır', () => {
  const p = sampleAvionics(); const ix = indexOf(p); p.layout.flags = { ...p.layout.flags, ortho: true }; // 2.2 dik açılı rotalama davranışı
  const s = buildScene(p, 'harness');
  const two = ix.harnesses.filter((h) => ix.endsOf(h.id).length === 2), multi = ix.harnesses.filter((h) => ix.endsOf(h.id).length > 2);
  assert.ok(two.length > 0 && multi.length > 0);
  assert.equal(s.edges.length, two.length + multi.reduce((n, h) => n + ix.endsOf(h.id).length, 0));
  assert.equal(s.splices.filter((x) => x.kind === 'hub').length, multi.length);
  // kablaj adı etiket olarak hattın üstünde (iki uçlu) ya da hub'ın üstünde (çok uçlu)
  for (const h of two) assert.ok(s.labels.some((l) => l.text.startsWith(h.code)), h.code);
  assert.equal(s.unrouted.length, 0); assert.equal(s.overlapPx, 0);
  const q0 = routeQuality(p, 'harness');
  for (const [id, v] of Object.entries(autoLayoutPositions(p))) p.layout.units[id] = { ...p.layout.units[id], ...v };
  const q1 = routeQuality(p, 'harness');
  assert.equal(q1.unrouted, 0); assert.equal(q1.overlapPx, 0);
  // otomatik düzen düz hat içindir: dönüş azalır, kesişim belirgin artmaz
  assert.ok(q1.bends <= q0.bends, `dönüş ${q0.bends} → ${q1.bends}`);
  assert.ok(q1.crossings <= Math.ceil(q0.crossings * 1.1), `kesişim ${q0.crossings} → ${q1.crossings}`);
  console.log(`  harness map: dönüş ${q0.avgBends} → ${q1.avgBends}, kesişim ${q0.crossings} → ${q1.crossings}`);
});
