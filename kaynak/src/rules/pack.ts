import { indexOf } from '../model/index';
import { Id, KIND_LABEL, Project, RuleDef } from '../model/types';
import type { Finding } from './check';

/** Yerleşik kuralların açıklaması. Görünen kod, ad ve açıklama kural paketinde değiştirilebilir. */
export const RULE_TEXT: Record<string, string> = {
  'R-KIND': 'Hat türleri uyumlu olmalı',
  'R-PROTO': 'Protokoller aynı olmalı',
  'R-POL': 'Belgelendirilmiş polarite eşleşmeli',
  'R-TERM': 'Bir cavity için izin verilen sonlandırma sayısı',
  'R-STATE': 'NC/Ayrılmış pinler bağlanmaz',
  'R-MATE': 'Kablaj mating part’ı katalogdaki doğrulanmış eşleşmeyle uyumlu olmalı',
  'R-DIR': 'İki çıkış birbirine bağlanmamalı',
  'R-UNKNOWN': 'Tür bilgisi eksik; bağlantı taslak olarak taşınır',
  'R-CURRENT': 'Akım yeterliliği kaynaklı veriyle değerlendirilir',
  'R-SAME': 'Aynı pin kendisine bağlanamaz',
  'R-AWG': 'Wire gauge mating part kontağının AWG aralığında olmalı',
  'R-RS422': 'RS-422: TX karşı uçta RX\'e çaprazlanır; hatta tek sürücü, en az bir alıcı; çiftin iki bacağı birlikte',
};

/** Yerleşik kuralların kısa adı. */
export const RULE_NAME: Record<string, string> = {
  'R-KIND': 'Hat türü uyumu',
  'R-PROTO': 'Protokol uyumu',
  'R-POL': 'Polarite',
  'R-TERM': 'Sonlandırma sayısı',
  'R-STATE': 'Pin durumu',
  'R-MATE': 'Mating part',
  'R-DIR': 'Yön',
  'R-UNKNOWN': 'Eksik tür',
  'R-CURRENT': 'Akım yeterliliği',
  'R-SAME': 'Aynı pin',
  'R-AWG': 'Kontak AWG aralığı',
  'R-RS422': 'RS-422',
};

export const builtinRules = (): RuleDef[] => Object.keys(RULE_TEXT).map((id) => ({ id, code: id, name: RULE_NAME[id] ?? id, description: RULE_TEXT[id] }));

/** Paketteki etkin kurallar (liste yoksa yerleşiklerin tümü). */
export const packRules = (p: Project): RuleDef[] => p.rulePack.rules ?? builtinRules();

/** Kuralın görünen kodu; tanımsızsa iç kimlik. */
export function ruleCode(p: Project, ruleId: string): string {
  return packRules(p).find((r) => r.id === ruleId)?.code ?? ruleId;
}

/** Kural listesi doğrulaması: kod ve ad zorunlu, kod benzersiz. Hata yoksa null. */
export function validateRules(rules: RuleDef[]): string | null {
  const seen = new Set<string>();
  for (const r of rules) {
    const c = r.code.trim();
    if (!c) return 'Kural kodu boş olamaz.';
    if (!r.name.trim()) return `${c}: kural adı boş olamaz.`;
    const k = c.toLocaleUpperCase('tr');
    if (seen.has(k)) return `${c} kodu birden fazla kuralda var. Kod benzersiz olmalı.`;
    seen.add(k);
  }
  return null;
}

/** Kullanıcı kuralı denetlenir mi: en az bir koşul gerekir. */
export const hasCondition = (r: RuleDef) => !!r.custom && (r.custom.aKind !== 'any' || r.custom.bKind !== 'any' || !!r.custom.protocol?.trim());

const normP = (s: string) => s.toLocaleLowerCase('tr').replace(/[\s\-_]/g, '');

/** Kullanıcı kurallarını iki pin için uygular (uç sırası önemsiz). */
export function customPairFindings(p: Project, aId: Id, bId: Id): Finding[] {
  const a = p.pins[aId], b = p.pins[bId];
  if (!a || !b) return [];
  const out: Finding[] = [];
  const idx = indexOf(p);
  const A = idx.pinPath(aId), B = idx.pinPath(bId);
  for (const r of packRules(p)) {
    if (!r.custom || !hasCondition(r)) continue;
    const { aKind, bKind, protocol, verdict } = r.custom;
    const k = (x: typeof a, want: string) => want === 'any' || x.kind === want;
    const kindOk = (k(a, aKind) && k(b, bKind)) || (k(b, aKind) && k(a, bKind));
    const protoOk = !protocol?.trim() || [a, b].some((x) => x.protocol && normP(x.protocol) === normP(protocol));
    if (kindOk && protoOk) out.push({ ruleId: r.id, verdict, a: A, b: B, message: `${A} (${KIND_LABEL[a.kind]}) ile ${B} (${KIND_LABEL[b.kind]}): ${r.description || r.name}`, inputs: { [A]: KIND_LABEL[a.kind], [B]: KIND_LABEL[b.kind] } });
  }
  return out;
}

/** Silinmiş yerleşik kuralların bulgularını çıkarır, görünen kodu ekler. */
export function applyPack<T extends Finding>(p: Project, f: T[]): T[] {
  const rules = packRules(p);
  const byId = new Map(rules.map((r) => [r.id, r]));
  const out: T[] = [];
  for (const x of f) {
    const r = byId.get(x.ruleId);
    if (!r && x.ruleId in RULE_TEXT) continue;
    x.code = r?.code ?? x.ruleId;
    out.push(x);
  }
  return out;
}
