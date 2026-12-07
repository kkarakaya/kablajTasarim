import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/model/project';
import { History } from '../src/model/tx';
import { ProjectFinding } from '../src/rules/check';
import { findingKey, splitResolved } from '../src/rules/resolved';
import { parseProjectText, serialize } from '../src/io/projectFile';

const f = (ruleId: string, ref: string, message: string, verdict: 'block' | 'review' = 'block'): ProjectFinding =>
  ({ ruleId, refs: [ref], message, verdict } as ProjectFinding);

test('Denetim: çözüldü işareti bulguyu sayılardan çıkarır, geri alınır ve dosyada saklanır', () => {
  const p = createProject('chk');
  const h = new History(p);
  const a = f('R-KIND', 'w1', 'Hat türleri uyuşmuyor.'), b = f('R-TERM', 'w2', 'Sonlandırma eksik.', 'review');
  assert.equal(splitResolved(p, [a, b]).open.length, 2);
  const rev = p.modelRev;
  h.run('Bulgu çözüldü', (w) => w.view('resolved', findingKey(a), '2026-12-07'), 'layout');
  assert.equal(p.modelRev, rev, 'çözüldü işareti model revizyonunu değiştirmez');
  const s1 = splitResolved(p, [a, b]);
  assert.deepEqual(s1.open.map((x) => x.ruleId), ['R-TERM']);
  assert.deepEqual(s1.resolved.map((x) => x.ruleId), ['R-KIND']);
  // Dosyaya yazılıp açılınca işaret korunur
  const q = parseProjectText(serialize(p), 'chk.demet.json').project;
  assert.equal(splitResolved(q, [a, b]).resolved.length, 1);
  // Gerekçe değişirse bulgu yeniden açık sayılır
  assert.equal(splitResolved(p, [f('R-KIND', 'w1', 'Başka gerekçe.')]).open.length, 1);
  h.undo();
  assert.equal(splitResolved(p, [a, b]).open.length, 2);
});
