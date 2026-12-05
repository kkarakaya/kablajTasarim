import { indexOf } from '../model/index';
import { Id, Pin, Project } from '../model/types';
import { checkPair, Finding, Verdict } from './check';

export interface MappingRow {
  left: Id;
  right: Id | null;
  /** Uygun: açıklanabilir tek öneri; İncele: belirsiz veya eksik veri; Engel: bilinen uyumsuzluk */
  verdict: Verdict | 'none';
  reason: string;
  candidates: Id[];
  findings: Finding[];
  existing: boolean;
}

const normSig = (s: string) => s.toLocaleUpperCase('tr').replace(/[\s_\-./]/g, '');

/** TX↔RX gibi karşılıklı etiketler. */
function complement(sig: string): string | null {
  const s = normSig(sig);
  const pairs: [string, string][] = [['TX', 'RX'], ['TD', 'RD'], ['OUT', 'IN'], ['DO', 'DI']];
  for (const [x, y] of pairs) {
    if (s.startsWith(x)) return y + s.slice(x.length);
    if (s.startsWith(y)) return x + s.slice(y.length);
    if (s.includes(x)) return s.replace(x, y);
    if (s.includes(y)) return s.replace(y, x);
  }
  return null;
}

interface Score { score: number; reasons: string[] }

/**
 * Açıklanabilir eşleme puanı. Metin benzerliği veya pin sayısı tek başına öneri üretmez:
 * öneri için ya tam sinyal etiketi eşleşmesi ya da protokol+kanal+polarite(+yön) yapısal eşleşmesi gerekir.
 */
function score(a: Pin, b: Pin): Score | null {
  const reasons: string[] = [];
  let s = 0;
  let structural = false;
  if (a.signal && b.signal && normSig(a.signal) === normSig(b.signal)) { s += 4; reasons.push(`sinyal "${a.signal}"`); structural = true; }
  if (a.protocol && b.protocol && a.protocol === b.protocol) {
    s += 1; reasons.push(a.protocol);
    const chOk = a.pairGroup && b.pairGroup ? a.pairGroup === b.pairGroup : (a.channel ?? '') === (b.channel ?? '');
    const polOk = !!a.polarity && a.polarity === b.polarity;
    const dirCross = (a.direction === 'out' && b.direction === 'in') || (a.direction === 'in' && b.direction === 'out');
    const dirSame = a.direction === 'bidir' && b.direction === 'bidir';
    if (chOk && polOk && (dirCross || dirSame)) {
      s += 3; structural = true;
      reasons.push(a.pairGroup ? `bağ ${a.pairGroup}` : `kanal ${a.channel || '—'}`, `polarite ${a.polarity}`, dirCross ? 'TX→RX çapraz' : 'çift yönlü');
      if (dirCross && a.signal && b.signal && complement(a.signal) === normSig(b.signal)) { s += 1; reasons.push('TX↔RX'); }
    }
  }
  if (!structural) return null;
  if (a.kind === b.kind && a.kind !== 'unknown') { s += 1; reasons.push(kindTr(a.kind)); }
  return { score: s, reasons };
}
const kindTr = (k: string) => ({ comm: 'haberleşme', power: 'güç', ground: 'toprak', discrete: 'discrete', shield: 'ekran', analog: 'analog' } as any)[k] ?? k;

export function suggestMapping(p: Project, leftConn: Id, rightConn: Id): MappingRow[] {
  const idx = indexOf(p);
  const L = idx.pins(leftConn), R = idx.pins(rightConn);
  const rows: MappingRow[] = [];
  const taken = new Map<Id, number>();
  // Mevcut bağlantılar
  const existingRight = new Map<Id, Id>();
  for (const l of L) for (const w of idx.wiresOfPin(l.id)) {
    const o = w.a.kind === 'pin' && w.a.pinId === l.id ? w.b : w.a;
    if (o.kind === 'pin' && o.connectorId === rightConn) existingRight.set(l.id, o.pinId);
  }
  for (const l of L) {
    if (existingRight.has(l.id)) {
      rows.push({ left: l.id, right: existingRight.get(l.id)!, verdict: 'ok', reason: 'Bağlı', candidates: [], findings: [], existing: true });
      continue;
    }
    if (l.state === 'nc' || idx.wiresOfPin(l.id).length) {
      rows.push({ left: l.id, right: null, verdict: 'none', reason: l.state === 'nc' ? 'NC' : 'Başka bir uca bağlı', candidates: [], findings: [], existing: false });
      continue;
    }
    const scored: { id: Id; s: Score }[] = [];
    for (const r of R) {
      if (r.state === 'nc' || existingRight.size && [...existingRight.values()].includes(r.id)) continue;
      const s = score(l, r);
      if (s) scored.push({ id: r.id, s });
    }
    scored.sort((x, y) => y.s.score - x.s.score);
    const best = scored[0];
    const ties = best ? scored.filter((x) => x.s.score === best.s.score) : [];
    if (!best) { rows.push({ left: l.id, right: null, verdict: 'none', reason: 'Açıklanabilir öneri yok', candidates: [], findings: [], existing: false }); continue; }
    if (ties.length > 1) {
      rows.push({ left: l.id, right: null, verdict: 'review', reason: `${ties.length} eşit aday: ${ties.map((t) => idx.pinPath(t.id)).join(', ')}`, candidates: ties.map((t) => t.id), findings: [], existing: false });
      continue;
    }
    const chk = checkPair(p, l.id, best.id);
    rows.push({ left: l.id, right: best.id, verdict: chk.verdict, reason: best.s.reasons.join(' · '), candidates: scored.map((x) => x.id), findings: chk.findings, existing: false });
    taken.set(best.id, (taken.get(best.id) ?? 0) + 1);
  }
  // Aynı sağ pine birden fazla öneri: belirsiz → İncele
  for (const r of rows) if (!r.existing && r.right && (taken.get(r.right) ?? 0) > 1) {
    r.reason = `Hedef ${idx.pinPath(r.right)} birden fazla satıra öneriliyor`;
    r.candidates = [r.right];
    r.right = null; r.verdict = 'review';
  }
  return rows;
}

export function evaluateRow(p: Project, left: Id, right: Id | null): Pick<MappingRow, 'verdict' | 'findings'> {
  if (!right) return { verdict: 'none', findings: [] };
  const r = checkPair(p, left, right);
  return { verdict: r.verdict, findings: r.findings };
}

export interface ConnectorCompat { verdict: Verdict | 'none'; text: string; suggested: number }

/**
 * Connector'dan connector'a sürüklerken hedef önizlemesi.
 *  ok     : en az bir açıklanabilir ve kuralca uygun pin önerisi var
 *  review : öneriler belirsiz ya da incele düzeyinde
 *  none   : otomatik öneri yok ama elle eşleme mümkün
 *  block  : hiçbir pin çifti kurulamaz (aynı connector, boş pin yok, tüm hat türleri uyuşmuyor)
 */
export function connectorCompat(p: Project, fromConn: Id, toConn: Id): ConnectorCompat {
  const idx = indexOf(p);
  if (fromConn === toConn) return { verdict: 'block', text: 'Aynı connector kendisine bağlanamaz.', suggested: 0 };
  const freeOf = (c: Id) => idx.pins(c).filter((x) => x.state !== 'nc' && idx.wiresOfPin(x.id).length < p.rulePack.maxTerminationsPerCavity);
  const L = freeOf(fromConn), R = freeOf(toConn);
  if (!L.length) return { verdict: 'block', text: `${idx.connectorPath(fromConn)} üzerinde boş pin yok.`, suggested: 0 };
  if (!R.length) return { verdict: 'block', text: `${idx.connectorPath(toConn)} üzerinde boş pin yok.`, suggested: 0 };
  const rows = suggestMapping(p, fromConn, toConn).filter((r) => !r.existing);
  const ok = rows.filter((r) => r.right && r.verdict === 'ok').length;
  const rev = rows.filter((r) => r.verdict === 'review');
  const sameUnit = p.connectors[fromConn]?.unitId === p.connectors[toConn]?.unitId;
  if (ok) return { verdict: sameUnit ? 'review' : 'ok', text: `${ok} pin için uygun öneri${rev.length ? `, ${rev.length} satır incelenecek` : ''}.${sameUnit ? ' Aynı unit içinde bağlantı.' : ''}`, suggested: ok };
  if (rev.length) return { verdict: 'review', text: rev[0].reason || 'Öneriler belirsiz; eşlemede incele.', suggested: 0 };
  // Öneri yoksa: tür başına bir temsilci çiftle en az bir kurulabilir çift var mı?
  const byKind = (xs: Pin[]) => { const m = new Map<string, Pin>(); for (const x of xs) if (!m.has(x.kind)) m.set(x.kind, x); return [...m.values()]; };
  let firstBlock = '';
  for (const a of byKind(L)) for (const b of byKind(R)) {
    const r = checkPair(p, a.id, b.id);
    if (r.verdict !== 'block') return { verdict: 'none', text: 'Otomatik öneri yok; pin eşlemesini elle yapabilirsiniz.', suggested: 0 };
    if (!firstBlock) firstBlock = r.findings.find((f) => f.verdict === 'block')?.message ?? '';
  }
  return { verdict: 'block', text: firstBlock || 'Bu iki connector arasında kurulabilir pin çifti yok.', suggested: 0 };
}
