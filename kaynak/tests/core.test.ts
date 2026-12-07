import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addBranch, addConnector, addPins, addUnit, BlockedError, connectPairs, createHarness, deleteUnit, generatePins, placeTemplate, unitToTemplate, diffTemplate, updateUnit } from '../src/model/commands';
import { indexOf } from '../src/model/index';
import { createProject, modelHash, parseDecimal } from '../src/model/project';
import { History } from '../src/model/tx';
import { checkPair, checkProject } from '../src/rules/check';
import { suggestMapping } from '../src/rules/suggest';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { sampleBranched, sampleLegacyJson, sampleTwoEnded, wireByCode, SAMPLE_PIN_TABLE } from '../src/samples';
import { buildBom } from '../src/export/bom';
import { buildTestPlan } from '../src/export/testplan';
import { guessMapping, parseDelimited, rowsToPins } from '../src/io/table';

const pin = (p: any, conId: string, cav: string) => Object.values<any>(p.pins).find((x) => x.connectorId === conId && x.cavity === cav).id;

function abc() {
  const p = createProject('Test');
  const h = new History(p);
  const ids = h.run('kur', (w) => {
    const A = addUnit(w, { name: 'A' }), B = addUnit(w, { name: 'B' }), C = addUnit(w, { name: 'C' });
    const aj1 = addConnector(w, A.id), aj2 = addConnector(w, A.id), bj1 = addConnector(w, B.id), cj1 = addConnector(w, C.id);
    for (const c of [aj1, aj2, bj1, cj1]) generatePins(w, c.id, 4);
    return { A, B, C, aj1, aj2, bj1, cj1 };
  });
  return { p, h, ...ids };
}

test('yeni proje sıfır kayıtla başlar, kimlik ve etiket önerilir', () => {
  const p = createProject('Boş');
  assert.equal(Object.keys(p.units).length + Object.keys(p.harnesses).length + Object.keys(p.pins).length, 0);
  const { A, B, aj1, aj2 } = abc();
  assert.equal(A.tag, 'A'); assert.equal(B.tag, 'B'); assert.equal(aj1.label, 'J1'); assert.equal(aj2.label, 'J2');
});

test('ondalık: Türkçe ve İngilizce biçim, eksik ≠ sıfır', () => {
  assert.equal(parseDecimal('1.234,5'), 1234.5);
  assert.equal(parseDecimal('1,234.5'), 1234.5);
  assert.equal(parseDecimal('2,5'), 2.5);
  assert.equal(parseDecimal('0'), 0);
  assert.equal(parseDecimal(''), null);
});

test('işlem atomik: hata yarıda kalırsa model değişmez', () => {
  const { p, h } = abc();
  const before = serialize(p);
  assert.throws(() => h.run('bozuk', (w) => { addUnit(w, { name: 'D' }); addUnit(w, { name: 'E', tag: 'A' }); }));
  assert.equal(serialize(p), before);
});

test('yeniden adlandırma bağlantıyı değiştirmez; geri al referansları birlikte geri getirir', () => {
  const { p, h, A, aj1, bj1 } = abc();
  const W = h.run('harness', (w) => createHarness(w));
  h.run('bağla', (w) => connectPairs(w, W.id, [{ a: pin(p, aj1.id, '1'), b: pin(p, bj1.id, '1') }]));
  const wire = Object.values(p.wires)[0];
  h.run('ad', (w) => updateUnit(w, A.id, { tag: 'GB' }));
  assert.equal(indexOf(p).endPath(wire.a), 'GB/J1/1');
  assert.equal((p.wires[wire.id].a as any).pinId, pin(p, aj1.id, '1'));
  h.run('sil', (w) => deleteUnit(w, A.id));
  assert.equal(Object.keys(p.wires).length, 0);
  h.undo();
  assert.equal(Object.keys(p.wires).length, 1);
  assert.equal(indexOf(p).endPath(p.wires[wire.id].a), 'GB/J1/1');
});

test('güç–haberleşme engellenir, açıklama iki tam ucu içerir', () => {
  const { p, h, aj1, cj1 } = abc();
  h.run('tür', (w) => { w.patch('pins', pin(p, aj1.id, '2'), { kind: 'comm' }); w.patch('pins', pin(p, cj1.id, '2'), { kind: 'power' }); });
  const r = checkPair(p, pin(p, aj1.id, '2'), pin(p, cj1.id, '2'));
  assert.equal(r.verdict, 'block');
  assert.match(r.findings.find((f) => f.ruleId === 'R-KIND')!.message, /A\/J1\/2 comm, C\/J1\/2 power\. Hat türleri uyuşmuyor\./);
  const W = h.run('k', (w) => createHarness(w));
  const res = h.run('bağla', (w) => connectPairs(w, W.id, [{ a: pin(p, aj1.id, '2'), b: pin(p, cj1.id, '2') }]));
  assert.equal(res.created.length, 0); assert.equal(res.skipped.length, 1);
});

test('eksik tür taslak (İncele) olarak bağlanabilir; ikinci sonlandırma engel', () => {
  const { p, h, aj1, bj1, cj1 } = abc();
  const W = h.run('k', (w) => createHarness(w));
  assert.equal(checkPair(p, pin(p, aj1.id, '1'), pin(p, bj1.id, '1')).verdict, 'review');
  h.run('b', (w) => connectPairs(w, W.id, [{ a: pin(p, aj1.id, '1'), b: pin(p, bj1.id, '1') }]));
  const r = checkPair(p, pin(p, aj1.id, '1'), pin(p, cj1.id, '1'));
  assert.equal(r.verdict, 'block');
  assert.ok(r.findings.some((f) => f.ruleId === 'R-TERM'));
});

test('eşleme önerisi açıklanabilir; belirsiz satır açık kalır; toplu bağlanır', () => {
  const p = sampleTwoEnded();
  const idx = indexOf(p);
  const aj1 = Object.values(p.connectors).find((c) => idx.connectorPath(c.id) === 'A/J1')!;
  const bj1 = Object.values(p.connectors).find((c) => idx.connectorPath(c.id) === 'B/J1')!;
  // Mevcut bağlantılar görünür
  const rows = suggestMapping(p, aj1.id, bj1.id);
  assert.ok(rows.filter((r) => r.existing).length >= 6);
  // Belirsizlik: iki eşit aday
  const q = createProject('belirsiz'); const h = new History(q);
  const { a, b } = h.run('x', (w) => {
    const A = addUnit(w, { name: 'A' }), B = addUnit(w, { name: 'B' });
    const a = addConnector(w, A.id), b = addConnector(w, B.id);
    addPins(w, a.id, [{ cavity: '1', signal: 'DISC', kind: 'discrete' }, { cavity: '2', signal: 'TX+', kind: 'comm', protocol: 'RS-422', channel: '1', polarity: '+', direction: 'out' }]);
    addPins(w, b.id, [{ cavity: '1', signal: 'DISC', kind: 'discrete' }, { cavity: '2', signal: 'DISC', kind: 'discrete' }, { cavity: '3', signal: 'RX+', kind: 'comm', protocol: 'RS-422', channel: '1', polarity: '+', direction: 'in' }, { cavity: '4', signal: 'TX+X', kind: 'comm' }]);
    return { a, b };
  });
  const r2 = suggestMapping(q, a.id, b.id);
  const disc = r2.find((r) => q.pins[r.left].cavity === '1')!;
  assert.equal(disc.right, null); assert.equal(disc.verdict, 'review');
  const tx = r2.find((r) => q.pins[r.left].cavity === '2')!;
  assert.equal(q.pins[tx.right!].cavity, '3'); assert.equal(tx.verdict, 'ok');
  assert.match(tx.reason, /RS-422/);
});

test('branch ekle: net korunur, segmentler ayrı; geri al / yinele', () => {
  const { p, h, aj1, bj1, cj1 } = abc();
  const W = h.run('k', (w) => createHarness(w));
  h.run('b', (w) => connectPairs(w, W.id, [{ a: pin(p, aj1.id, '3'), b: pin(p, bj1.id, '3') }]));
  const w1 = Object.values(p.wires)[0];
  const snap = serialize(p);
  h.run('branch', (w) => addBranch(w, w1.id, pin(p, cj1.id, '3')));
  const ws = Object.values(p.wires);
  assert.equal(ws.length, 3);
  assert.ok(ws.every((x) => x.netId === w1.netId));
  assert.equal(Object.keys(p.splices).length, 1);
  assert.deepEqual(indexOf(p).traceNet(w1.netId).pins.length, 3);
  h.undo();
  assert.equal(serialize(p).replace(/"modelRev": \d+/, ''), snap.replace(/"modelRev": \d+/, ''));
  h.redo();
  assert.equal(Object.values(p.wires).length, 3);
});

test('branch engeli: uyumsuz türe branch eklenemez', () => {
  const { p, h, aj1, bj1, cj1 } = abc();
  h.run('t', (w) => { for (const c of [aj1, bj1]) w.patch('pins', pin(p, c.id, '1'), { kind: 'comm' }); w.patch('pins', pin(p, cj1.id, '1'), { kind: 'power' }); });
  const W = h.run('k', (w) => createHarness(w));
  h.run('b', (w) => connectPairs(w, W.id, [{ a: pin(p, aj1.id, '1'), b: pin(p, bj1.id, '1') }]));
  const before = serialize(p);
  assert.throws(() => h.run('branch', (w) => addBranch(w, Object.values(p.wires)[0].id, pin(p, cj1.id, '1'))), BlockedError);
  assert.equal(serialize(p), before);
});

test('kaydet / yeniden aç: eşleme, segment, splice, katalog kaynakları aynı', () => {
  const p = sampleBranched();
  const text = serialize(p);
  const r = parseProjectText(text, 'x.demet.json');
  assert.deepEqual(r.errors, []);
  assert.equal(modelHash(r.project), modelHash(p));
  assert.equal(serialize(r.project), text);
});

test('eski sürüm dönüştürücü: aktarılamayan alanlar ve referans hataları raporlanır', () => {
  const src = sampleLegacyJson();
  const r = parseProjectText(src, 'eski.ulgen.json');
  assert.equal(r.source, 'legacy');
  assert.equal(Object.keys(r.project.units).length, 2);
  assert.equal(Object.keys(r.project.wires).length, 4);
  assert.ok(r.warnings.some((w) => w.includes('notlar')));
  assert.ok(r.warnings.some((w) => w.includes('tanimsiz')));
  assert.ok(r.errors.some((e) => e.includes('A/J1/9')));
  assert.ok(r.errors.some((e) => e.includes('#5')));
  assert.equal(src, sampleLegacyJson()); // özgün metin değişmez
  // kaydet → aç tutarlı
  const again = parseProjectText(serialize(r.project), 'x');
  assert.equal(modelHash(again.project), modelHash(r.project));
});

test('Excel yapıştırma: başlık eşleme, Türkçe ondalık, tür çözümü', () => {
  const rows = parseDelimited(SAMPLE_PIN_TABLE);
  const map = guessMapping(rows[0]);
  assert.deepEqual(map.slice(0, 4), ['cavity', 'signal', 'kind', 'direction']);
  const { pins, errors } = rowsToPins(rows.slice(1), map);
  assert.equal(errors.length, 0);
  assert.equal(pins.length, 6);
  assert.equal(pins[4].currentA, 2.5);
  assert.equal(pins[0].kind, 'comm'); assert.equal(pins[0].direction, 'out');
});

test('şablon: yeni kimlik üretir, fark raporu etkilenen wire’lari gösterir', () => {
  const p = sampleTwoEnded();
  const idx = indexOf(p);
  const A = idx.units.find((u) => u.tag === 'A')!;
  const t = unitToTemplate(p, A.id, 'GB');
  const q = createProject('yeni'); const h = new History(q);
  const u = h.run('yerleştir', (w) => placeTemplate(w, t));
  assert.notEqual(u.id, A.id);
  assert.equal(Object.keys(q.connectors).length, 2);
  assert.equal(Object.keys(q.pins).length, 22);
  // şablonda pin 1 sinyali değişirse A'daki wire etkilenir
  const t2 = { ...t, rev: 2, connectors: t.connectors.map((c) => c.label === 'J1' ? { ...c, pins: c.pins.map((x) => x.cavity === '1' ? { ...x, signal: 'YENI' } : x) } : c) };
  const d = diffTemplate(p, A.id, t2);
  assert.equal(d.changed.length, 1);
  assert.equal(d.affectedWires.length, 1);
});

test('BOM: dahil kontak iki kez sayılmaz, eksik boy sıfır yazılmaz', () => {
  const p = sampleTwoEnded();
  const idx = indexOf(p);
  const w2 = idx.harnesses.find((h) => h.code === 'W2')!;
  const bom = buildBom(p, { harnessId: w2.id });
  const contact = bom.find((r) => r.partNumber === 'YDX-ÖRNEK-C22');
  assert.ok(contact); assert.equal(contact!.qty, 14); // iki uçta 7'şer kullanılan pin yuvası
  const w3 = idx.harnesses.find((h) => h.code === 'W3')!;
  const bom3 = buildBom(p, { harnessId: w3.id });
  assert.ok(bom3.every((r) => r.partNumber !== 'M39029/56-348')); // 38999 kontakları dahil
  const wire = bom3.find((r) => r.unit === 'm')!;
  assert.equal(wire.qty, null);
});

test('test procedure: süreklilik adayları, branch kapsaması, eksik pinler önce', () => {
  const p = sampleBranched();
  const h = indexOf(p).harnesses[0];
  const tp = buildTestPlan(p, h.id);
  assert.ok(tp.steps.length >= 15);
  assert.equal(tp.coverage[0].used, false);
  assert.ok(tp.branchCoverage.every((b) => b.tested));
  assert.ok(tp.steps.every((s) => s.limit.startsWith('AÇIK')));
});

test('W1: W1-23 D4 branch’ina gider; kural denetimi çalışır', () => {
  const p = sampleBranched();
  const idx = indexOf(p);
  const w = wireByCode(p, 'W1-23')!;
  assert.ok(w);
  const h = idx.harnesses[0];
  const ends = [w.a, w.b].map((e) => idx.branchOf(h.id, e)?.branchCode).filter(Boolean);
  assert.deepEqual(ends, ['D4']);
  const f = checkProject(p, h.id);
  assert.ok(!f.some((x) => x.verdict === 'block'), JSON.stringify(f.filter((x) => x.verdict === 'block')));
});
