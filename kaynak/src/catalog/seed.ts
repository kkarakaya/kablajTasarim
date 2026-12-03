import { CatalogPart } from '../model/types';

/**
 * Başlangıç katalog kayıtları.
 * MIL-DTL-38999 / MIL-DTL-83513 kayıtları parça numarası yapısına göre girilmiştir; ilgili DLA detay föyü
 * (slash sheet) ve üretici çizimiyle bu oturumda sayfa sayfa karşılaştırılmadığı için tüm doğrulama alanları
 * "unverified" olarak tutulur. Yüz görünümü verisi eklenmemiştir (face: none). Kurum doğrulaması
 * `verification` alanlarını ve `source.page/approval` bilgisini günceller.
 *
 * YDX-ÖRNEK kayıtları gerçek parça değildir; yüz görünümü çiziminin nasıl çalıştığını göstermek için vardır.
 */
const U = { partNumber: 'unverified', mating: 'unverified', contactLimit: 'unverified', face: 'none' } as const;
const PKG = 'demet-baslangic-2026.1';

const d38999 = (pn: string, name: string, shell: string, size: string, gender: 'pin' | 'socket', count: number, mates: string[], contact: string, slash: string): CatalogPart => ({
  id: 'cat_' + pn.replace(/[^A-Za-z0-9]/g, ''), partNumber: pn, revision: '—', name, family: 'MIL-DTL-38999', series: 'III',
  shell, contactSize: size, pinCount: count, keying: 'N', termination: 'crimp', gender, kind: 'connector',
  shellType: pn.includes('/26') ? 'plug' : 'receptacle', awgMin: 22, awgMax: 28, insert: `${shell}-35`,
  contactsIncluded: true, contactPartId: 'cat_' + contact.replace(/[^A-Za-z0-9]/g, ''), matingPartIds: mates.map((m) => 'cat_' + m.replace(/[^A-Za-z0-9]/g, '')),
  verification: { ...U }, source: { document: `MIL-DTL-38999 ${slash} (DLA detay föyü)`, revision: 'kurumca girilecek', section: 'insert 35, MIL-STD-1560', approval: '' }, catalogPackage: PKG,
});

export const SEED_CATALOG: CatalogPart[] = [
  d38999('D38999/26WB35SN', 'Düz fiş, kabuk 11, 13× #22D soket, N anahtar', '11', '22D', 'socket', 13, ['D38999/20WB35PN', 'D38999/24WB35PN'], 'M39029/56-348', '/26'),
  d38999('D38999/20WB35PN', 'Duvar tipi priz, kabuk 11, 13× #22D pin, N anahtar', '11', '22D', 'pin', 13, ['D38999/26WB35SN'], 'M39029/58-360', '/20'),
  d38999('D38999/24WB35PN', 'Somunlu priz, kabuk 11, 13× #22D pin, N anahtar', '11', '22D', 'pin', 13, ['D38999/26WB35SN'], 'M39029/58-360', '/24'),
  d38999('D38999/26WD35SN', 'Düz fiş, kabuk 15, 37× #22D soket, N anahtar', '15', '22D', 'socket', 37, ['D38999/20WD35PN'], 'M39029/56-348', '/26'),
  d38999('D38999/20WD35PN', 'Duvar tipi priz, kabuk 15, 37× #22D pin, N anahtar', '15', '22D', 'pin', 37, ['D38999/26WD35SN'], 'M39029/58-360', '/20'),
  {
    id: 'cat_M3902956348', partNumber: 'M39029/56-348', revision: '—', name: 'Kıvrık soket kontak #22D', family: 'MIL-DTL-39029', contactSize: '22D', kind: 'contact', gender: 'socket',
    verification: { ...U, mating: 'none' }, source: { document: 'MIL-DTL-39029/56 (DLA detay föyü)', revision: 'kurumca girilecek' }, catalogPackage: PKG,
  },
  {
    id: 'cat_M3902958360', partNumber: 'M39029/58-360', revision: '—', name: 'Kıvrık pin kontak #22D', family: 'MIL-DTL-39029', contactSize: '22D', kind: 'contact', gender: 'pin',
    verification: { ...U, mating: 'none' }, source: { document: 'MIL-DTL-39029/58 (DLA detay föyü)', revision: 'kurumca girilecek' }, catalogPackage: PKG,
  },
  // MIL-DTL-83513: yalnız detay föyü düzeyinde kayıt. Tam parça numarası (dash no) föyden kurumca seçilir;
  // tahmini dash kombinasyonu eklenmemiştir.
  {
    id: 'cat_M83513_01', partNumber: 'M83513/01-*', revision: '—', name: 'Micro-D fiş, pin kontak — dash no föyden seçilecek', family: 'MIL-DTL-83513', pinCount: null, gender: 'pin', kind: 'connector',
    contactsIncluded: true, matingPartIds: ['cat_M83513_02'], verification: { ...U }, source: { document: 'MIL-DTL-83513/01 (DLA detay föyü)', revision: 'kurumca girilecek', approval: '' }, catalogPackage: PKG,
  },
  {
    id: 'cat_M83513_02', partNumber: 'M83513/02-*', revision: '—', name: 'Micro-D priz, soket kontak — dash no föyden seçilecek', family: 'MIL-DTL-83513', pinCount: null, gender: 'socket', kind: 'connector',
    contactsIncluded: true, matingPartIds: ['cat_M83513_01'], verification: { ...U }, source: { document: 'MIL-DTL-83513/02 (DLA detay föyü)', revision: 'kurumca girilecek', approval: '' }, catalogPackage: PKG,
  },
  // --- Örnek (gerçek olmayan) parçalar: yüz görünümü gösterimi
  {
    id: 'cat_YDX9S', partNumber: 'YDX-ÖRNEK-9S', revision: 'A', name: 'ÖRNEK harness fişi, 9 soket — gerçek parça değil', family: 'Demet örnek', insert: '9', pinCount: 9, gender: 'socket', kind: 'connector',
    contactsIncluded: false, contactPartId: 'cat_YDXC', matingPartIds: ['cat_YDX9P'],
    face: { view: 'mating', cavities: [1, 2, 3, 4, 5].map((n, i) => ({ cavity: String(n), x: i * 2, y: 0 })).concat([6, 7, 8, 9].map((n, i) => ({ cavity: String(n), x: 1 + i * 2, y: 2 }))) },
    verification: { partNumber: 'verified', mating: 'verified', contactLimit: 'verified', face: 'verified' },
    source: { document: 'Demet örnek katalog (gerçek parça değildir)', revision: 'A', page: '1', approval: 'Örnek veri' }, catalogPackage: 'demet-ornek',
  },
  {
    id: 'cat_YDX9P', partNumber: 'YDX-ÖRNEK-9P', revision: 'A', name: 'ÖRNEK cihaz prizi, 9 pin — gerçek parça değil', family: 'Demet örnek', insert: '9', pinCount: 9, gender: 'pin', kind: 'connector',
    contactsIncluded: true, matingPartIds: ['cat_YDX9S'],
    verification: { partNumber: 'verified', mating: 'verified', contactLimit: 'verified', face: 'none' },
    source: { document: 'Demet örnek katalog (gerçek parça değildir)', revision: 'A', page: '1', approval: 'Örnek veri' }, catalogPackage: 'demet-ornek',
  },
  {
    id: 'cat_YDXC', partNumber: 'YDX-ÖRNEK-C22', revision: 'A', name: 'ÖRNEK soket kontak #22 — gerçek parça değil', family: 'Demet örnek', kind: 'contact', gender: 'socket',
    verification: { partNumber: 'verified', mating: 'none', contactLimit: 'verified', face: 'none' }, source: { document: 'Demet örnek katalog (gerçek parça değildir)', revision: 'A' }, catalogPackage: 'demet-ornek',
  },
];

export function searchCatalog(parts: CatalogPart[], q: string): CatalogPart[] {
  const n = q.toLocaleLowerCase('tr').replace(/\s+/g, '');
  if (!n) return parts;
  return parts.filter((p) => [p.partNumber, p.name, p.family, p.series, p.shell && 'kabuk' + p.shell, p.insert, p.contactSize, p.pinCount && p.pinCount + 'pin', p.keying, p.termination, p.gender]
    .filter(Boolean).join(' ').toLocaleLowerCase('tr').replace(/\s+/g, '').includes(n));
}
