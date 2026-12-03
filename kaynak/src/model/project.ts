import { FORMAT, FORMAT_VERSION, Project, RulePack, Num, SignalKind, WireDefault } from './types';

let counter = 0;
/** Kararlı, çakışmasız kimlik. Rastgele kısım + sayaç; kullanıcıya görünmez. */
export function newId(prefix: string): string {
  counter = (counter + 1) % 1679616;
  const rnd = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36).padStart(4, '0')}${rnd}`;
}

export function defaultRulePack(): RulePack {
  return {
    id: 'demet-temel',
    version: 1,
    name: 'Demet temel bağlantı kuralları',
    references: [],
    maxTerminationsPerCavity: 1,
    ampacity: [],
    exceptions: [],
    wireDefaults: DEFAULT_WIRES,
  };
}

/** Başlangıç wire varsayılanları (kurum kural paketinde değiştirilebilir). Kaynak: kurum wire standardı yerine geçmez. */
export const DEFAULT_WIRES: Record<SignalKind, WireDefault> = {
  comm: { wireType: 'M27500-24SC2S23 (çift, ekranlı)', gauge: '24', color: 'BEYAZ', colorMinus: 'MAVİ' },
  power: { wireType: 'M22759/16-20', gauge: '20', color: 'KIRMIZI' },
  ground: { wireType: 'M22759/16-20', gauge: '20', color: 'SİYAH' },
  discrete: { wireType: 'M22759/16-22', gauge: '22', color: 'BEYAZ' },
  shield: { wireType: 'M22759/16-22', gauge: '22', color: 'YEŞİL/SARI' },
  analog: { wireType: 'M27500-24SC2S23 (çift, ekranlı)', gauge: '24', color: 'BEYAZ', colorMinus: 'TURUNCU' },
  unknown: { wireType: '', gauge: '', color: '' },
};

export function wireDefaultsFor(p: Project, kind: SignalKind, polarity?: string): { wireType?: string; gauge?: string; color?: string } {
  const d = p.rulePack.wireDefaults?.[kind] ?? DEFAULT_WIRES[kind];
  if (!d || !d.gauge) return {};
  return { wireType: d.wireType || undefined, gauge: d.gauge, color: (polarity === '-' && d.colorMinus) ? d.colorMinus : d.color };
}

export function createProject(name: string, now = new Date()): Project {
  const y = now.getFullYear();
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    id: newId('prj'),
    name: name.trim() || 'Adsız proje',
    number: `PRJ-${y}-${String(Math.floor(Math.random() * 900) + 100)}`,
    revision: 'A',
    createdAt: now.toISOString(),
    modelRev: 0,
    subsystems: {}, units: {}, connectors: {}, pins: {}, harnesses: {}, harnessEnds: {},
    splices: {}, nets: {}, wires: {}, catalog: {}, templates: {}, requirements: {}, files: {},
    rulePack: defaultRulePack(),
    layout: { units: {} },
    settings: { importMappings: {} },
  };
}

/** Türkçe (1.234,5) ve İngilizce (1,234.5) ondalık girişini çözer. Boş giriş null döner. */
export function parseDecimal(input: string | number | null | undefined): Num {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  let s = input.trim().replace(/\s/g, '');
  if (s === '' || s === '-' || s === '—') return null;
  const hasComma = s.includes(','), hasDot = s.includes('.');
  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (hasComma) {
    s = s.replace(',', '.');
  }
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/** Merkezi unit dönüşümü. İç saklama: uzunluk mm, akım A, gerilim V. */
const LEN: Record<string, number> = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 };
export function toMm(v: Num, unit: string): Num { return v === null ? null : v * (LEN[unit] ?? NaN); }
export function fromMm(v: Num, unit: string): Num { return v === null ? null : v / (LEN[unit] ?? NaN); }
export function formatNum(v: Num, digits = 1, locale = 'tr-TR'): string {
  if (v === null || v === undefined) return '—';
  return v.toLocaleString(locale, { maximumFractionDigits: digits });
}
export function formatLength(mm: Num, unit = 'mm'): string {
  if (mm === null || mm === undefined) return 'AÇIK';
  return `${formatNum(fromMm(mm, unit), unit === 'mm' ? 0 : 2)} ${unit}`;
}

/** Sonraki boş etiketi öner: A, B, ... Z, AA; J1, J2...; W1... */
export function suggestLetterTag(used: Iterable<string>): string {
  const set = new Set(used);
  for (let i = 0; i < 702; i++) {
    const t = i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
    if (!set.has(t)) return t;
  }
  return 'U' + Date.now();
}
export function suggestNumbered(prefix: string, used: Iterable<string>): string {
  const set = new Set(used);
  for (let i = 1; ; i++) if (!set.has(prefix + i)) return prefix + i;
}

/** Modelin içerik özeti (yayımlanan çıktıda kaynak model referansı olarak). Koordinatlar dahil değildir. */
export function modelHash(p: Project): string {
  const parts = [p.units, p.connectors, p.pins, p.harnesses, p.harnessEnds, p.splices, p.nets, p.wires, p.catalog, p.rulePack];
  const s = JSON.stringify(parts, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).toUpperCase();
}
