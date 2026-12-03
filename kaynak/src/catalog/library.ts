import { toCsv } from '../export/bom';
import { CatalogPart } from '../model/types';
import { standardParts } from './families';
import { SEED_CATALOG } from './seed';

/**
 * Kurum kütüphanesi: kullanıcının eklediği / düzenlediği parçalar (tarayıcıda, projeler arası).
 * Projede kullanılan her parçanın anlık görüntüsü proje dosyasına da yazılır; kütüphane değişince projeler kendiliğinden değişmez.
 */
const KEY = 'demet.catalogLib';
export function libraryParts(): CatalogPart[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } }
function store(list: CatalogPart[]) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* depolama kapalı */ } }
export function upsertLibraryPart(p: CatalogPart) { const l = libraryParts().filter((x) => x.id !== p.id); l.push({ ...p, catalogPackage: p.catalogPackage ?? 'kurum-kutuphanesi' }); store(l); }
export function removeLibraryPart(id: string) { store(libraryParts().filter((x) => x.id !== id)); }
export function importLibraryParts(parts: CatalogPart[]) { const m = new Map(libraryParts().map((x) => [x.id, x])); for (const p of parts) m.set(p.id, p); store([...m.values()]); }

/** Tüm kaynaklar: proje anlık görüntüleri > kurum kütüphanesi > başlangıç kayıtları > standart aileler (aynı PN ilk kaynaktan). */
export function allParts(project: Record<string, CatalogPart> = {}): CatalogPart[] {
  const seen = new Set<string>(); const out: CatalogPart[] = [];
  for (const list of [Object.values(project), libraryParts(), SEED_CATALOG, standardParts()]) for (const c of list) {
    const k = c.partNumber + '|' + c.revision;
    if (seen.has(k) || seen.has(c.id)) continue;
    seen.add(k); seen.add(c.id); out.push(c);
  }
  return out;
}

export const PART_CSV_HEADERS = ['id', 'Part number', 'Rev', 'Name', 'Family', 'Series', 'Shell', 'Insert', 'Pin count', 'Contact size', 'AWG min', 'AWG max', 'Gender', 'Shell type', 'Termination', 'Keying', 'Manufacturer', 'Mating ids', 'Kind', 'Source'];
export function partsToCsv(parts: CatalogPart[]): string {
  return toCsv([PART_CSV_HEADERS, ...parts.map((c) => [c.id, c.partNumber, c.revision, c.name, c.family ?? '', c.series ?? '', c.shell ?? '', c.insert ?? '', c.pinCount ?? null, c.contactSize ?? '', c.awgMin ?? null, c.awgMax ?? null, c.gender ?? '', c.shellType ?? '', c.termination ?? '', c.keying ?? '', c.manufacturer ?? '', (c.matingPartIds ?? []).join(' '), c.kind, c.source.document])]);
}
export function partsToJson(parts: CatalogPart[]): string { return JSON.stringify({ format: 'demet.catalog', version: 1, exportedAt: new Date().toISOString(), parts }, null, 1); }
export function partsFromJson(text: string): CatalogPart[] {
  const raw = JSON.parse(text);
  const list = Array.isArray(raw) ? raw : raw.parts;
  if (!Array.isArray(list)) throw new Error('Katalog JSON dosyasında parça listesi yok.');
  return list.filter((x: any) => x && typeof x.partNumber === 'string').map((x: any) => ({ verification: { partNumber: 'unverified', mating: 'none', contactLimit: 'unverified', face: 'none' }, source: { document: 'içe aktarılan katalog' }, kind: 'connector', revision: '—', name: x.partNumber, ...x, id: x.id || 'lib_' + x.partNumber.replace(/[^A-Za-z0-9]/g, '_') }));
}
