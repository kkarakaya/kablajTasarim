import { CatalogPart } from '../model/types';

/**
 * Standart connector aileleri: ekleme düzeni (insert arrangement) tablolarından üretilen katalog kayıtları.
 * Aileler birçok üretici tarafından (Amphenol, Glenair, ITT Cannon, Souriau, TE…) MIL standardına göre üretilir.
 * Üreticiye özel parça numaraları üretilmez: MIL-DTL-38999 için standart PN yapısı, diğerleri için
 * aile tanımı (designation) kullanılır. Pin sayısı / kontak boyu / AWG aralığı genel kabul görmüş değerlerdir;
 * DLA detay föyü ve üretici çizimiyle karşılaştırılmadığı için tüm kayıtlar "doğrulanmadı" durumundadır.
 */

/** Kontak boyu → kabul edilen wire aralığı (AWG, tipik krimp kontak) */
export const CONTACT_AWG: Record<string, [number, number]> = { '22D': [22, 28], '22': [22, 26], '20': [20, 24], '16': [16, 20], '12': [12, 14], 'DSUB20': [20, 24], 'DSUB22': [22, 28], 'MICRO': [26, 30] };

const U = { partNumber: 'unverified', mating: 'unverified', contactLimit: 'unverified', face: 'none' } as const;
export const FAMILY_PKG = 'demet-standart-aileler-2026.12';

export interface FamilyInfo { key: string; name: string; std: string; note: string }
export const FAMILIES: FamilyInfo[] = [
  { key: 'D38999-III', name: 'MIL-DTL-38999 Series III', std: 'MIL-DTL-38999', note: 'Dairesel, üçlü kilit (tri-start), çevresel sızdırmaz; shell 9–25, 2–128 kontak' },
  { key: 'D26482-I', name: 'MIL-DTL-26482 Series I', std: 'MIL-DTL-26482', note: 'Dairesel, bayonet kilit; shell 8–24, 2–61 kontak' },
  { key: 'DSUB', name: 'D-Sub standart yoğunluk', std: 'MIL-DTL-24308 tipi', note: 'E/A/B/C/D shell, 9–50 kontak, #20' },
  { key: 'DSUB-HD', name: 'D-Sub yüksek yoğunluk', std: 'MIL-DTL-24308 tipi', note: 'E/A/B/C/D shell, 15–78 kontak, #22' },
  { key: 'MICRO-D', name: 'Micro-D', std: 'MIL-DTL-83513 tipi', note: '9–100 kontak, 0,050" aralık, fabrikada krimp' },
];

const SHELL_LETTER: Record<number, string> = { 9: 'A', 11: 'B', 13: 'C', 15: 'D', 17: 'E', 19: 'F', 21: 'G', 23: 'H', 25: 'J' };
/** 38999 Series III yaygın ekleme düzenleri: [insert, kontak sayısı, kontak boyu] */
const D38999_INSERTS: Record<number, [string, number, string][]> = {
  9: [['35', 6, '22D'], ['98', 3, '20']],
  11: [['35', 13, '22D'], ['98', 6, '20'], ['2', 2, '16']],
  13: [['35', 22, '22D'], ['98', 10, '20'], ['8', 8, '20'], ['4', 4, '16']],
  15: [['35', 37, '22D'], ['19', 19, '20'], ['5', 5, '16']],
  17: [['35', 55, '22D'], ['26', 26, '20'], ['8', 8, '16']],
  19: [['35', 66, '22D'], ['32', 32, '20'], ['11', 11, '16']],
  21: [['35', 79, '22D'], ['41', 41, '20'], ['16', 16, '16'], ['11', 11, '12']],
  23: [['35', 100, '22D'], ['53', 53, '20'], ['21', 21, '16']],
  25: [['35', 128, '22D'], ['61', 61, '20'], ['29', 29, '16'], ['19', 19, '12']],
};
const D38999_TYPES: [string, 'plug' | 'receptacle', string][] = [['26', 'plug', 'Straight plug'], ['20', 'receptacle', 'Wall mount receptacle'], ['24', 'receptacle', 'Jam nut receptacle']];
const D38999_CLASS: [string, string][] = [['W', 'olive drab cadmium'], ['F', 'electroless nickel']];

/** 26482 Series I: [shell, insert, kontak sayısı, kontak boyu] */
const D26482: [number, string, number, string][] = [
  [8, '8-2', 2, '20'], [8, '8-3', 3, '20'], [8, '8-4', 4, '20'], [10, '10-6', 6, '20'], [12, '12-3', 3, '16'], [12, '12-8', 8, '20'], [12, '12-10', 10, '20'],
  [14, '14-5', 5, '16'], [14, '14-12', 12, '20'], [14, '14-19', 19, '20'], [16, '16-8', 8, '16'], [16, '16-26', 26, '20'], [18, '18-11', 11, '16'], [18, '18-32', 32, '20'],
  [20, '20-16', 16, '16'], [20, '20-41', 41, '20'], [22, '22-21', 21, '16'], [22, '22-55', 55, '20'], [24, '24-61', 61, '20'],
];
const DSUB: [string, number][] = [['DE', 9], ['DA', 15], ['DB', 25], ['DC', 37], ['DD', 50]];
const DSUB_HD: [string, number][] = [['DE', 15], ['DA', 26], ['DB', 44], ['DC', 62], ['DD', 78]];
const MICRO: [string, number][] = [['A', 9], ['B', 15], ['C', 21], ['D', 25], ['E', 31], ['F', 37], ['G', 51], ['H', 100]];

const id = (s: string) => 'std_' + s.replace(/[^A-Za-z0-9]/g, '_');
const src = (doc: string) => ({ document: doc, revision: 'kurumca girilecek', approval: '' });

let cache: CatalogPart[] | null = null;
export function standardParts(): CatalogPart[] {
  if (cache) return cache;
  const out: CatalogPart[] = [];
  // 38999 Series III
  for (const [shellStr, inserts] of Object.entries(D38999_INSERTS)) {
    const shell = Number(shellStr), L = SHELL_LETTER[shell];
    for (const [ins, n, cs] of inserts) for (const [type, st, tname] of D38999_TYPES) for (const [cls, fin] of D38999_CLASS) for (const g of ['P', 'S'] as const) {
      const pn = `D38999/${type}${cls}${L}${ins}${g}N`;
      const [mn, mx] = CONTACT_AWG[cs];
      const mates = (st === 'plug' ? D38999_TYPES.filter((t) => t[1] === 'receptacle') : D38999_TYPES.filter((t) => t[1] === 'plug')).map((t) => id(`D38999/${t[0]}${cls}${L}${ins}${g === 'P' ? 'S' : 'P'}N`));
      out.push({ id: id(pn), partNumber: pn, revision: '—', name: `${tname}, shell ${shell}, ${n}× #${cs} ${g === 'P' ? 'pin' : 'socket'}, N key, ${fin}`, family: 'MIL-DTL-38999', series: 'III',
        shell: String(shell), insert: `${shell}-${ins}`, contactSize: cs, pinCount: n, keying: 'N', termination: 'crimp', gender: g === 'P' ? 'pin' : 'socket', shellType: st, mount: type === '26' ? 'free' : type === '20' ? 'wall' : 'jam-nut',
        awgMin: mn, awgMax: mx, kind: 'connector', contactsIncluded: true, matingPartIds: mates, manufacturer: 'MIL-spec (çok üreticili)', verification: { ...U }, source: src(`MIL-DTL-38999/${type} (DLA detay föyü), insert ${shell}-${ins} (MIL-STD-1560)`), catalogPackage: FAMILY_PKG });
    }
  }
  // 26482 Series I
  for (const [shell, ins, n, cs] of D26482) for (const st of ['plug', 'receptacle'] as const) for (const g of ['P', 'S'] as const) {
    const pn = `MIL-DTL-26482-I ${st === 'plug' ? 'PLUG' : 'RCPT'} ${ins}${g}`;
    const [mn, mx] = CONTACT_AWG[cs];
    out.push({ id: id(pn), partNumber: pn, revision: '—', name: `26482 Series I ${st === 'plug' ? 'plug' : 'receptacle'}, shell ${shell}, ${n}× #${cs} ${g === 'P' ? 'pin' : 'socket'} (üretici PN kurumca girilecek)`, family: 'MIL-DTL-26482', series: 'I',
      shell: String(shell), insert: ins, contactSize: cs, pinCount: n, termination: 'crimp', gender: g === 'P' ? 'pin' : 'socket', shellType: st, awgMin: mn, awgMax: mx, kind: 'connector', contactsIncluded: true,
      matingPartIds: [id(`MIL-DTL-26482-I ${st === 'plug' ? 'RCPT' : 'PLUG'} ${ins}${g === 'P' ? 'S' : 'P'}`)], manufacturer: 'MIL-spec (çok üreticili)', verification: { ...U }, source: src('MIL-DTL-26482 Series I (DLA detay föyü)'), catalogPackage: FAMILY_PKG });
  }
  // D-Sub
  for (const [list, hd] of [[DSUB, false], [DSUB_HD, true]] as const) for (const [sh, n] of list) for (const g of ['P', 'S'] as const) for (const term of ['crimp', 'solder'] as const) {
    const pn = `${sh}${hd ? 'HD' : ''}-${n}${g}${term === 'crimp' ? '-C' : '-S'}`;
    const cs = hd ? 'DSUB22' : 'DSUB20'; const [mn, mx] = CONTACT_AWG[cs];
    out.push({ id: id(pn), partNumber: pn, revision: '—', name: `D-Sub ${hd ? 'high density ' : ''}${sh}-${n}${g}, ${g === 'P' ? 'male (pin)' : 'female (socket)'}, ${term} (designation; üretici PN kurumca girilecek)`, family: hd ? 'D-Sub HD' : 'D-Sub',
      shell: sh, insert: `${sh}${n}${hd ? 'HD' : ''}`, contactSize: hd ? '22' : '20', pinCount: n, termination: term, gender: g === 'P' ? 'pin' : 'socket', shellType: g === 'P' ? 'plug' : 'receptacle',
      awgMin: mn, awgMax: mx, kind: 'connector', contactsIncluded: term === 'solder', matingPartIds: [id(`${sh}${hd ? 'HD' : ''}-${n}${g === 'P' ? 'S' : 'P'}-C`), id(`${sh}${hd ? 'HD' : ''}-${n}${g === 'P' ? 'S' : 'P'}-S`)],
      manufacturer: 'Çok üreticili', verification: { ...U }, source: src('MIL-DTL-24308 tipi D-Sub, kurum seçimi'), catalogPackage: FAMILY_PKG });
  }
  // Micro-D
  for (const [sh, n] of MICRO) for (const g of ['P', 'S'] as const) {
    const pn = `MICRO-D-${n}${g}`;
    const [mn, mx] = CONTACT_AWG.MICRO;
    out.push({ id: id(pn), partNumber: pn, revision: '—', name: `Micro-D ${n} ${g === 'P' ? 'plug (pin)' : 'receptacle (socket)'}, shell ${sh}, pre-wired (M83513 tipi; dash no kurumca)`, family: 'MIL-DTL-83513',
      shell: sh, insert: String(n), contactSize: 'micro', pinCount: n, termination: 'pre-wired', gender: g === 'P' ? 'pin' : 'socket', shellType: g === 'P' ? 'plug' : 'receptacle',
      awgMin: mn, awgMax: mx, kind: 'connector', contactsIncluded: true, matingPartIds: [id(`MICRO-D-${n}${g === 'P' ? 'S' : 'P'}`)], manufacturer: 'MIL-spec (çok üreticili)', verification: { ...U }, source: src('MIL-DTL-83513 (DLA detay föyü)'), catalogPackage: FAMILY_PKG });
  }
  cache = out;
  return out;
}

export function familyOf(c: CatalogPart): string {
  if (c.family === 'MIL-DTL-38999') return 'D38999-III';
  if (c.family === 'MIL-DTL-26482') return 'D26482-I';
  if (c.family === 'D-Sub') return 'DSUB';
  if (c.family === 'D-Sub HD') return 'DSUB-HD';
  if (c.family === 'MIL-DTL-83513') return 'MICRO-D';
  return 'other';
}
