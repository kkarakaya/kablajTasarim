import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { addMate, withViews, matesOf, partIndex, removeMate, setLibraryForTest, suggestMates } from '../src/catalog/library';
import { buildHarnessSheet, catalogView } from '../src/drawing/sheet';
import { pageToSvg } from '../src/drawing/display';
import { fontMeasure } from '../src/export/fonts';
import { pagesToPdf } from '../src/export/pdf';
import { indexOf } from '../src/model/index';
import { CatalogPart, CatalogView } from '../src/model/types';
import { sampleTwoEnded } from '../src/samples';

const m = fontMeasure();
// 1×1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const view = (side: CatalogView['side'], mime = 'image/png', data = PNG): CatalogView => ({ side, name: `${side}.${mime === 'application/pdf' ? 'pdf' : 'png'}`, mime, size: 70, data, addedAt: '2026-12-07T00:00:00Z', w: 100, h: 80 });
const part = (id: string, o: Partial<CatalogPart> = {}): CatalogPart => ({ id, partNumber: id.toUpperCase(), revision: 'A', name: id, kind: 'connector', verification: { partNumber: 'unverified', mating: 'none', contactLimit: 'unverified', face: 'none' }, source: { document: 'test' }, ...o });

test('eş: birden çok alternatif eklenir, ters yön görünür, kaldırılınca durum güncellenir', () => {
  const a = part('lib_a'), b = part('lib_b'), c = part('lib_c', { matingPartIds: ['lib_a'] });
  setLibraryForTest([a, b, c]);
  let ix = partIndex();
  let x = addMate(a, b.id);
  x = addMate(x, b.id); // tekrar eklenmez
  assert.deepEqual(x.matingPartIds, ['lib_b']);
  assert.equal(x.verification.mating, 'unverified', 'kullanıcı eşi doğrulanmadı');
  setLibraryForTest([x, b, c]); ix = partIndex();
  const ms = matesOf(x, ix);
  assert.deepEqual(ms.map((q) => [q.part.id, q.how]), [['lib_b', 'listed'], ['lib_c', 'reverse']]);
  // B tarafından bakınca A ters yönden eş görünür
  assert.deepEqual(matesOf(b, ix).map((q) => q.part.id), ['lib_a']);
  const y = removeMate(x, 'lib_b', ix);
  assert.deepEqual(y.matingPartIds, []);
  assert.equal(y.verification.mating, 'none');
  setLibraryForTest([]);
});

test('kütüphaneye kopyalanan standart parça: eski kimlik yeni kayda çözülür, eşler korunur', () => {
  setLibraryForTest([]);
  const std = partIndex().get('cat_D3899926WB35SN')!;
  assert.ok(std?.matingPartIds?.length, 'standart parçanın eşi var');
  const copy = { ...std, id: 'lib_D38999_26WB35SN', views: [view('front')] };
  setLibraryForTest([copy]);
  const ix = partIndex();
  assert.equal(ix.get('cat_D3899926WB35SN')?.id, copy.id);
  // ters yön: eş parça kopyayı (eski kimlikle) listeliyor
  const mate = ix.get(std.matingPartIds![0])!;
  assert.ok(matesOf(mate, ix).some((q) => q.part.id === copy.id));
  assert.ok(matesOf(copy, ix).length >= 1);
  setLibraryForTest([]);
});

test('eş önerisi: aile/shell/insert aynı, cinsiyet ve gövde zıt', () => {
  setLibraryForTest([]);
  const ix = partIndex();
  const p = ix.list.find((c) => c.family === 'MIL-DTL-38999' && c.gender === 'pin' && c.shellType === 'receptacle')!;
  const bare = { ...p, id: 'lib_x', partNumber: 'X-TEST', matingPartIds: [] };
  const s = suggestMates(bare, ix, 20);
  assert.ok(s.length > 0);
  for (const c of s) { assert.equal(c.insert, p.insert); assert.notEqual(c.gender, 'pin'); assert.equal(c.shellType, 'plug'); }
});

test('görünüm: ön yüz tercih edilir; teknik resim önden görünümde görsel kullanılır', async () => {
  assert.equal(catalogView(part('a', { views: [view('rear'), view('front')] }))?.side, 'front');
  assert.equal(catalogView(part('a', { views: [view('rear')] }))?.side, 'rear');
  assert.equal(catalogView(part('a', { views: [{ ...view('front'), mime: 'image/svg+xml' }] })), undefined, 'SVG gömülmez');
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  const before = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const ydx = p.catalog['cat_YDX9S'];
  p.catalog['cat_YDX9S'] = { ...ydx, views: [view('front')] };
  const rv = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const fv = rv.pages.filter((_, i) => rv.kinds[i] === 'faces').flatMap((pg) => pg.prims.filter((x) => x.t === 'text').map((x: any) => x.s)).join(' ');
  assert.match(fv, /Eşleşme yüzünden bakış/, 'doğrulanmış yüz çizimi görselle birlikte kalır');
  assert.doesNotMatch(fv, /Parça doğrulanmadı/);
  p.catalog['cat_YDX9S'] = { ...ydx, views: [view('front')], verification: { ...ydx.verification, partNumber: 'unverified' } };
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const faces = r.pages.filter((_, i) => r.kinds[i] === 'faces');
  const imgs = faces.flatMap((pg) => pg.prims.filter((x) => x.t === 'image'));
  assert.ok(imgs.length >= 1, 'önden görünümde katalog görseli');
  const txt = faces.flatMap((pg) => pg.prims.filter((x) => x.t === 'text').map((x: any) => x.s)).join('\n');
  assert.match(txt, /Ön yüz görünümü/);
  assert.match(txt.replace(/\n/g, ' '), /Parça doğrulanmadı/);
  assert.doesNotMatch(txt, /ŞEMATİK DİZİLİM/, 'görsel varken şematik dizilim çizilmez');
  assert.equal(before.pages.flatMap((pg) => pg.prims).filter((x) => x.t === 'image').length, 0);
  const pdf = await pagesToPdf(r.pages, { title: 't' });
  assert.ok(pdf.length > 1000);
});

test('görünüm: PDF dosyası PDF çıktısına gömülür, SVG önizlemede yer tutucu çizilir', async () => {
  const src = await PDFDocument.create(); const pg = src.addPage([200, 150]); pg.drawCircle({ x: 100, y: 75, size: 40 });
  const b64 = Buffer.from(await src.save()).toString('base64');
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  p.catalog['cat_YDX9S'] = { ...p.catalog['cat_YDX9S'], views: [view('rear', 'application/pdf', b64)] };
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const fi = r.kinds.indexOf('faces');
  assert.ok(r.pages[fi].prims.some((x) => x.t === 'pdf'));
  assert.match(pageToSvg(r.pages[fi]), /PDF görünüm: rear\.pdf/);
  const out = await PDFDocument.load(await pagesToPdf(r.pages, { title: 't' }));
  assert.equal(out.getPageCount(), r.pages.length);
});

test('yüz doğrulaması: görünüm eklenince “yok” kalmaz, onay korunur, görünüm kalkınca “yok” olur', () => {
  const a = part('a');
  assert.equal(a.verification.face, 'none');
  const b = withViews(a, [view('front')]);
  assert.equal(b.verification.face, 'unverified');
  const c = withViews({ ...b, verification: { ...b.verification, face: 'verified' } }, [view('front'), view('rear')]);
  assert.equal(c.verification.face, 'verified', 'kurum onayı korunur');
  const d = withViews(c, []);
  assert.equal(d.verification.face, 'none'); assert.equal(d.views, undefined);
  const e = withViews({ ...a, face: { view: 'mating', cavities: [{ cavity: '1', x: 0, y: 0 }] } }, []);
  assert.equal(e.verification.face, 'unverified', 'cavity yüz verisi varsa yok olmaz');
});

test('teknik resim: parça doğrulanmış ama görünüm doğrulanmamışsa uyarı yazılır', () => {
  const p = sampleTwoEnded();
  const h = indexOf(p).harnesses.find((x) => x.code === 'W2')!;
  const ydx = p.catalog['cat_YDX9S'];
  p.catalog['cat_YDX9S'] = { ...ydx, views: [view('front')], verification: { ...ydx.verification, partNumber: 'verified', face: 'unverified' } };
  const r = buildHarnessSheet(p, h.id, m, { paper: 'A3' });
  const txt = r.pages.filter((_, i) => r.kinds[i] === 'faces').flatMap((pg) => pg.prims.filter((x) => x.t === 'text').map((x: any) => x.s)).join(' ');
  assert.match(txt, /Görünüm doğrulanmadı/);
});
