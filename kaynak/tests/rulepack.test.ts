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
  const custom: RuleDef = { id: 'rule_x', code: 'K-DSC', name: 'Discrete onayı', description: 'Discrete bağlantı sistem onayı ister', custom: { aKind: 'discrete', bKind: 'any', verdict: 'block' } };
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
  setRules([...builtinRules(), { ...custom, custom: { aKind: 'any', bKind: 'any', verdict: 'block' } }]);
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
  setRules([...rules.slice(1), { id: 'rule_y', code: 'K-9', name: 'Yeni', description: 'd', custom: { aKind: 'comm', bKind: 'power', verdict: 'review' } }]);
  const q = parseProjectText(serialize(p));
  assert.deepEqual(q.project.rulePack.rules, p.rulePack.rules);
});
