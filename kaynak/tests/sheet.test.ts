import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHarnessSheet } from '../src/drawing/sheet';
import { fontMeasure } from '../src/export/fonts';
import { pagesToPdf } from '../src/export/pdf';
import { indexOf } from '../src/model/index';
import { sampleBranched, sampleDense, sampleTwoEnded } from '../src/samples';
import { buildBom } from '../src/export/bom';
import { pageToSvg } from '../src/drawing/display';

const m = fontMeasure();

test('C: W2 iki uçlu A3 ve A4 — çok sayfalı set, en küçük yazı 8 pt (gri alt başlıklar hariç)', () => {
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  for (const paper of ['A3', 'A4'] as const) {
    const r = buildHarnessSheet(p, h.id, m, { paper });
    for (const k of ['schematic', 'harness', 'faces', 'wires'] as const) assert.ok(r.kinds.includes(k), `${paper} ${k} sayfası`);
    assert.equal(r.kinds[0], 'schematic');
    for (const pg of r.pages) {
      const small = (pg.prims.filter((x) => x.t === 'text') as any[]).filter((t) => t.pt < 8);
      assert.ok(small.every((t) => t.pt >= 7 && t.c === '#555555'), 'yalnız gri alt başlıklar 7 pt');
    }
    // her wire bağlantı şemasında (sayfa 1) referanslı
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

const texts = (pg: { prims: any[] }) => pg.prims.filter((x) => x.t === 'text') as { s: string; rot?: number; pt: number }[];

test('Teknik resim: standart çerçeve her sayfada (bölge ızgarası, title block, revizyon ve sayfa durumu, DWG NO)', () => {
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  r.pages.forEach((pg, i) => {
    const t = texts(pg);
    const all = t.map((x) => x.s);
    assert.ok(all.includes('REVİZYON GEÇMİŞİ / REVISION HISTORY'));
    assert.ok(all.includes('SAYFA REV DURUMU / REV STATUS OF SHEETS'));
    assert.ok(all.includes(`${i + 1}/${r.pages.length}`), 'title block sayfa n/N');
    for (const z of ['1', '8', 'A', 'D']) assert.ok(all.includes(z), `bölge etiketi ${z}`);
    assert.ok(t.some((x) => x.rot === 90 && x.s === 'DWG NO'), 'döndürülmüş DWG NO');
    assert.ok(all.includes('LOGO'), 'logo yer tutucusu');
    assert.ok(!all.some((s) => s.includes('\u0001')), 'sayfa yer tutucusu kalmadı');
  });
});

test('Teknik resim: sayfa 1 notlar + BOM; not bayrakları ve balonlar BOM kalemlerine bağlı', () => {
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const t1 = texts(r.pages[0]).map((x) => x.s);
  assert.ok(t1.includes('NOTLAR:') && t1.includes('İŞLEMLER:'));
  assert.ok(t1.includes('SIRA NO') && t1.includes('PARÇA NO'), 'BOM başlığı');
  const wl = r.kinds.indexOf('wires') + 1, fv = r.kinds.indexOf('faces') + 1;
  assert.ok(t1.some((s) => s.includes(`(Sayfa ${wl})`)), 'not wire list sayfasına bağlı');
  assert.ok(t1.some((s) => s.includes(`(Sayfa ${fv})`)), 'not önden görünüm sayfasına bağlı');
  // kablaj görünümü: mating part balonu BOM kalemi
  const bom = buildBom(p, { harnessId: h.id });
  const mate = bom.find((x) => x.partNumber === 'YDX-ÖRNEK-9S')!;
  const hv = r.pages[r.kinds.indexOf('harness')];
  assert.ok(texts(hv).some((x) => x.s === String(mate.item)), 'mating part balonu');
  assert.ok(texts(hv).some((x) => /KESİT A-A/.test(x.s)) || texts(r.pages[r.kinds.indexOf('sections')] ?? hv).some((x) => /KESİT A-A/.test(x.s)));
  assert.ok(texts(hv).some((x) => x.s === '1200'), 'boy ölçüsü');
});

test('Teknik resim: dallı W1 — kesitler, splice detayları, uç detayı', () => {
  const p = sampleBranched();
  const idx = indexOf(p);
  const h = idx.harnesses[0];
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const all = r.pages.flatMap((pg) => texts(pg).map((x) => x.s));
  const secs = all.filter((s) => /^KESİT [A-Z]+-[A-Z]+$/.test(s));
  assert.equal(secs.length, idx.endsOf(h.id).length + 1, 'her uç + ana güzergâh kesiti');
  const dets = all.filter((s) => / DETAYI$/.test(s));
  assert.equal(dets.length, idx.splicesOf(h.id).length + 1, 'her splice + bir uç detayı');
  const hv = r.pages[r.kinds.indexOf('harness')];
  for (const e of idx.endsOf(h.id)) assert.ok(hv.refs[e.id], `${e.branchCode} kablaj görünümünde`);
});

test('Teknik resim: yoğun kablaj A4 — şema ve önden görünüm birden çok sayfaya bölünür, hiçbir hat/uç kaybolmaz', () => {
  const p = sampleDense();
  const idx = indexOf(p);
  const h = idx.harnesses[0];
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A4' });
  assert.ok(r.kinds.filter((k) => k === 'schematic').length > 1, 'şema bölündü');
  assert.deepEqual(r.warnings, []);
  const sch = r.pages.filter((_, i) => r.kinds[i] === 'schematic');
  for (const w of idx.wiresOfHarness(h.id)) assert.ok(sch.some((pg) => pg.refs[w.id]), `${w.number} şemada`);
  const fv = r.pages.filter((_, i) => r.kinds[i] === 'faces');
  for (const e of idx.endsOf(h.id)) assert.ok(fv.some((pg) => pg.refs[e.id]), `${e.branchCode} önden görünümde`);
  // sayfa türleri sırası: şema → kablaj → (kesit) → önden → notlar → wire list
  const order = ['schematic', 'harness', 'sections', 'faces', 'notes', 'wires'];
  const seq = r.kinds.map((k) => order.indexOf(k));
  assert.deepEqual(seq, [...seq].sort((a, b) => a - b));
});

test('Teknik resim: döndürülmüş metin PDF ve SVG çıktısında', async () => {
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A4' });
  assert.match(pageToSvg(r.pages[0]), /transform="rotate\(-90 /);
  const pdf = await pagesToPdf(r.pages, { title: 'W2' });
  assert.ok(pdf.length > 1000);
});
