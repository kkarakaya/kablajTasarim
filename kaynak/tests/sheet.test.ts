import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHarnessSheet } from '../src/drawing/sheet';
import { fontMeasure } from '../src/export/fonts';
import { pagesToPdf } from '../src/export/pdf';
import { indexOf } from '../src/model/index';
import { sampleBranched, sampleTwoEnded } from '../src/samples';

const m = fontMeasure();

test('C: W2 iki uçlu A3 ve A4 tek sayfa, en küçük yazı 8 pt (title block alt başlıkları hariç)', () => {
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  for (const paper of ['A3', 'A4'] as const) {
    const r = buildHarnessSheet(p, h.id, m, { paper });
    assert.equal(r.pages.length, 1, `${paper} tek sayfa`);
    const texts = r.pages[0].prims.filter((x) => x.t === 'text') as any[];
    const small = texts.filter((t) => t.pt < 8);
    assert.ok(small.every((t) => t.pt >= 7 && t.c === '#555555'), 'yalnız gri title block alt başlıkları 7 pt');
    // her wire tabloda ve yüz/pin listesinde referanslı
    for (const w of indexOf(p).wiresOfHarness(h.id)) assert.ok(r.pages[0].refs[w.id], `${w.number} referansı`);
    assert.equal(r.status, 'TASLAK');
  }
});

test('C: W1 dallı A3 — ilk sayfada tüm branch’ler ve splice; W1-23 ile D4 izlenebilir', () => {
  const p = sampleBranched();
  const idx = indexOf(p);
  const h = idx.harnesses[0];
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const page1 = r.pages[0];
  for (const e of idx.endsOf(h.id)) assert.ok(page1.refs[e.id], `${e.branchCode} ilk sayfada`);
  for (const s of idx.splicesOf(h.id)) assert.ok(page1.refs[s.id], `${s.code} ilk sayfada`);
  const w23 = idx.wiresOfHarness(h.id).find((w) => w.number === 23)!;
  assert.ok(r.wireIndex[w23.id], 'W1-23 wire listnde');
  const d4 = idx.endsOf(h.id).find((e) => e.branchCode === 'D4')!;
  // D4 kutusu W1-23'ü listeler: aynı sayfada ref bölgeleri
  const t = page1.prims.filter((x) => x.t === 'text').map((x: any) => x.s).join('\n');
  assert.match(t, /W1-23/);
  assert.ok(r.branchIndex[d4.id]);
  // wire kapsamı: tüm wire’lar bir sayfada
  assert.equal(Object.keys(r.wireIndex).length, idx.wiresOfHarness(h.id).length);
});

test('C: PDF gerçek kâğıt boyu ve aranabilir metin', async () => {
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const pdf = await pagesToPdf(r.pages, { title: 'W2' });
  const s = Buffer.from(pdf).toString('latin1');
  assert.match(s, /\/MediaBox \[ 0 0 1190\.55\d* 841\.88\d* \]/);
  assert.match(s, /FontFile2/);
  assert.match(s, /ToUnicode/);
});
