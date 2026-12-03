import { indexOf } from '../model/index';
import { CatalogPart, Id, Project } from '../model/types';

export type MateState = 'ok' | 'empty' | 'bad' | 'unknown';
export interface MateResult { state: MateState; text: string }

const isPlug = (c: CatalogPart) => c.shellType ? c.shellType === 'plug' : /plug|fiş/i.test(c.name);

/**
 * Device connector ile harness tarafı mating part uyumu.
 * Katalogda açık eşleşme listesi varsa o esas alınır; yoksa aile + shell + insert aynı, cinsiyet (pin/socket) ve
 * gövde (plug/receptacle) zıt olmalıdır. Bilgi yetersizse "unknown".
 */
export function mateCompat(dev?: CatalogPart, mate?: CatalogPart): MateResult {
  if (!mate) return { state: 'empty', text: 'Mating part seçilmemiş' };
  if (!dev) return { state: 'unknown', text: 'Device part seçilmemiş; uyum doğrulanamıyor' };
  if (dev.matingPartIds?.length || mate.matingPartIds?.length) {
    const ok = !!dev.matingPartIds?.includes(mate.id) || !!mate.matingPartIds?.includes(dev.id);
    if (ok) return { state: 'ok', text: `${mate.partNumber} katalogda ${dev.partNumber} eşi` };
  }
  if (dev.family && mate.family && dev.insert && mate.insert) {
    const why: string[] = [];
    if (dev.family !== mate.family) why.push(`aile ${dev.family} ≠ ${mate.family}`);
    if ((dev.shell ?? '') !== (mate.shell ?? '')) why.push(`shell ${dev.shell} ≠ ${mate.shell}`);
    if (dev.insert !== mate.insert) why.push(`insert ${dev.insert} ≠ ${mate.insert}`);
    if (dev.gender && mate.gender && dev.gender === mate.gender) why.push(`ikisi de ${dev.gender}`);
    if (isPlug(dev) === isPlug(mate)) why.push(`ikisi de ${isPlug(dev) ? 'plug' : 'receptacle'}`);
    if (dev.keying && mate.keying && dev.keying !== mate.keying) why.push(`keying ${dev.keying} ≠ ${mate.keying}`);
    return why.length ? { state: 'bad', text: `${mate.partNumber} ↔ ${dev.partNumber} uyumsuz: ${why.join(', ')}` } : { state: 'ok', text: `${mate.partNumber} ↔ ${dev.partNumber} uyumlu (aile/shell/insert)` };
  }
  if (dev.matingPartIds?.length) return { state: 'bad', text: `${mate.partNumber}, ${dev.partNumber} için katalogdaki eşler arasında yok` };
  return { state: 'unknown', text: 'Uyum için katalog verisi yetersiz' };
}

/** Bir connector için harness uçlarının mating durumu (en kötüsü). */
export function connectorMate(p: Project, connectorId: Id): MateResult | null {
  const idx = indexOf(p);
  const c = p.connectors[connectorId];
  const ends = idx.endsByConnector.get(connectorId) ?? [];
  if (!c || !ends.length) return null;
  const dev = c.catalogPartId ? p.catalog[c.catalogPartId] : undefined;
  const rank: Record<MateState, number> = { ok: 0, unknown: 1, empty: 2, bad: 3 };
  let worst: MateResult = { state: 'ok', text: '' };
  for (const e of ends) {
    const mateId = e.matingPartId ?? c.matingPartId;
    const r = mateCompat(dev, mateId ? p.catalog[mateId] : undefined);
    if (rank[r.state] > rank[worst.state] || !worst.text) worst = { ...r, text: `${p.harnesses[e.harnessId]?.code}/${e.branchCode}: ${r.text}` };
  }
  return worst;
}
