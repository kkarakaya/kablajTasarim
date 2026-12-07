import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addConnector, addUnit, connectPairs, createHarness, generatePins } from '../src/model/commands';
import { createProject, modelHash } from '../src/model/project';
import { History } from '../src/model/tx';
import { checkPair, checkProject } from '../src/rules/check';
import { builtinRules, packRules, ruleCode, validateRules } from '../src/rules/pack';
import { parseProjectText, serialize } from '../src/io/projectFile';
import { RuleDef } from '../src/model/types';

const pin = (p: any, conId: string, cav: string) => Object.values<any>(p.pins).find((x) => x.connectorId === conId && x.cavity === cav).id;

function ab() {
  const p = createProject('Kural');
  const h = new History(p);
  const ids = h.run('kur', (w) => {
    const A = addUnit(w, { name: 'A' }), B = addUnit(w, { name: 'B' });
    const aj1 = addConnector(w, A.id), bj1 = addConnector(w, B.id);
    for (const c of [aj1, bj1]) generatePins(w, c.id, 4);
    return { aj1, bj1 };
  });
  const setRules = (rules: RuleDef[]) => h.run('kural', (w) => w.meta('rulePack', { ...p.rulePack, rules, version: p.rulePack.version + 1 }));
  return { p, h, setRules, ...ids };
}

test('kural paketi: liste yoksa yerleşik kuralların tümü geçerli', () => {
  const { p } = ab();
  assert.equal(p.rulePack.rules, undefined);
  assert.deepEqual(packRules(p).map((r) => r.id), builtinRules().map((r) => r.id));
  assert.equal(ruleCode(p, 'R-KIND'), 'R-KIND');
});

test('kural paketi: yerleşik kuralın kodu değişir, bulgu yeni kodu taşır; iç kimlik sabit', () => {
  const { p, aj1, bj1, setRules } = ab();
  const a = pin(p, aj1.id, '1'), b = pin(p, bj1.id, '1');
  p.pins[a].kind = 'comm'; p.pins[b].kind = 'power';
  setRules(builtinRules().map((r) => (r.id === 'R-KIND' ? { ...r, code: 'K-01', name: 'Tür', description: 'Kurum: tür uyumu' } : r)));
  const f = checkPair(p, a, b).findings.find((x) => x.ruleId === 'R-KIND')!;
  assert.equal(f.code, 'K-01');
  assert.equal(f.verdict, 'block');
});

test('kural paketi: silinen yerleşik kural denetlenmez; Ctrl+Z geri getirir', () => {
  const { p, h, aj1, bj1, setRules } = ab();
  const a = pin(p, aj1.id, '1'), b = pin(p, bj1.id, '1');
  p.pins[a].kind = 'comm'; p.pins[b].kind = 'power';
  assert.equal(checkPair(p, a, b).verdict, 'block');
  const before = modelHash(p);
  setRules(builtinRules().filter((r) => r.id !== 'R-KIND'));
  const r = checkPair(p, a, b);
  assert.ok(!r.findings.some((x) => x.ruleId === 'R-KIND'));
  assert.equal(r.verdict, 'ok');
  // proje denetimi de uygular
  const W = h.run('k', (w) => createHarness(w));
  h.run('b', (w) => connectPairs(w, W.id, [{ a, b }]));
  assert.ok(!checkProject(p).some((x) => x.ruleId === 'R-KIND'));
  h.undo(); h.undo(); h.undo();
  assert.equal(modelHash(p), before);
  assert.equal(checkPair(p, a, b).verdict, 'block');
});

test('kural paketi: kullanıcı kuralı koşulu sağlayan bağlantıda bulgu verir; istisna uygulanır', () => {
  const { p, aj1, bj1, setRules } = ab();
  const a = pin(p, aj1.id, '1'), b = pin(p, bj1.id, '1');
  p.pins[a].kind = 'discrete'; p.pins[b].kind = 'discrete';
  assert.equal(checkPair(p, a, b).verdict, 'ok');
  const custom: RuleDef = { id: 'rule_x', code: 'K-DSC', name: 'Discrete onayı', description: 'Discrete bağlantı sistem onayı ister', when: { aKind: 'discrete', bKind: 'any' }, verdict: 'block' };
  setRules([...builtinRules(), custom]);
  const r = checkPair(p, a, b);
  assert.equal(r.verdict, 'block');
  const f = r.findings.find((x) => x.ruleId === 'rule_x')!;
  assert.equal(f.code, 'K-DSC');
  assert.match(f.message, /A\/J1\/1 .*B\/J1\/1.*Discrete bağlantı sistem onayı ister/);
  // koşulu sağlamayan bağlantı
  p.pins[a].kind = 'power'; p.pins[b].kind = 'power';
  assert.ok(!checkPair(p, a, b).findings.some((x) => x.ruleId === 'rule_x'));
  // koşulsuz kural denetlenmez
  p.pins[a].kind = 'discrete'; p.pins[b].kind = 'discrete';
  setRules([...builtinRules(), { ...custom, when: { aKind: 'any', bKind: 'any' } }]);
  assert.equal(checkPair(p, a, b).verdict, 'ok');
  // istisna kullanıcı kuralına da uygulanır
  setRules([...builtinRules(), custom]);
  p.rulePack.exceptions.push({ id: 'e1', ruleId: 'rule_x', scope: [], reason: 'Onaylandı' });
  assert.equal(checkPair(p, a, b).verdict, 'review');
});

test('kural paketi: kod zorunlu ve benzersiz; kayıtta korunur', () => {
  const rules = builtinRules();
  assert.equal(validateRules(rules), null);
  assert.match(validateRules([...rules, { ...rules[0], id: 'x' }])!, /benzersiz/);
  assert.match(validateRules([{ ...rules[0], code: ' ' }])!, /boş/);
  const { p, setRules } = ab();
  setRules([...rules.slice(1), { id: 'rule_y', code: 'K-9', name: 'Yeni', description: 'd', when: { aKind: 'comm', bKind: 'power' }, verdict: 'review' }]);
  const q = parseProjectText(serialize(p));
  assert.deepEqual(q.project.rulePack.rules, p.rulePack.rules);
});

test('kural paketi: her kuralda düzey seçilir; yerleşik kuralda uç koşulu kapsamdır', () => {
  const { p, aj1, bj1, setRules } = ab();
  const a = pin(p, aj1.id, '1'), b = pin(p, bj1.id, '1');
  p.pins[a].kind = 'comm'; p.pins[b].kind = 'power';
  // düzey: R-KIND engel → incele
  setRules(builtinRules().map((r) => (r.id === 'R-KIND' ? { ...r, verdict: 'review' as const } : r)));
  assert.equal(checkPair(p, a, b).verdict, 'review');
  // düzey: R-UNKNOWN incele → engel
  p.pins[a].kind = 'unknown';
  setRules(builtinRules().map((r) => (r.id === 'R-UNKNOWN' ? { ...r, verdict: 'block' as const } : r)));
  assert.equal(checkPair(p, a, b).verdict, 'block');
  // kapsam: R-KIND yalnız comm–ground bağlantısında; comm–power bulgu vermez
  p.pins[a].kind = 'comm';
  setRules(builtinRules().map((r) => (r.id === 'R-KIND' ? { ...r, when: { aKind: 'comm' as const, bKind: 'ground' as const } } : r)));
  assert.ok(!checkPair(p, a, b).findings.some((x) => x.ruleId === 'R-KIND'));
  p.pins[b].kind = 'ground';
  assert.ok(checkPair(p, a, b).findings.some((x) => x.ruleId === 'R-KIND'));
  // istisnalı bulguda düzey ayarı istisnayı ezmez
  setRules(builtinRules().map((r) => (r.id === 'R-KIND' ? { ...r, verdict: 'block' as const } : r)));
  p.rulePack.exceptions.push({ id: 'e2', ruleId: 'R-KIND', scope: [], reason: 'Onaylı' });
  assert.equal(checkPair(p, a, b).verdict, 'review');
});

test('ampasite: uzunluk sınırı aşılırsa engel, uzunluk yoksa incele', () => {
  const { p, h, aj1, bj1 } = ab();
  const a = pin(p, aj1.id, '1'), b = pin(p, bj1.id, '1');
  h.run('tür', (w) => { w.patch('pins', a, { kind: 'power', direction: 'out' }); w.patch('pins', b, { kind: 'power', direction: 'in', currentA: 2 }); });
  const W = h.run('k', (w) => createHarness(w));
  h.run('b', (w) => connectPairs(w, W.id, [{ a, b }]));
  const wire = Object.values(p.wires)[0];
  h.run('g', (w) => w.patch('wires', wire.id, { gauge: '20', lengthMm: null }));
  p.rulePack.ampacity = [{ gauge: '20', maxA: 5, source: 'Kurum tablosu', maxLengthM: 3 }];
  const cur = () => checkProject(p).filter((x) => x.ruleId === 'R-CURRENT');
  assert.ok(cur().some((x) => x.verdict === 'review' && /uzunluğu girilmemiş/.test(x.message)));
  h.run('l', (w) => w.patch('wires', wire.id, { lengthMm: 4500 }));
  assert.ok(cur().some((x) => x.verdict === 'block' && /3 m/.test(x.message)));
  h.run('l', (w) => w.patch('wires', wire.id, { lengthMm: 2000 }));
  assert.equal(cur().length, 0);
});
